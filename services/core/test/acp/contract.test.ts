/**
 * The protocol contract, checked offline. An engine update that changes the protocol must fail here, not in a
 * person's thread.
 *
 *  1. The ACP SDK is pinned to one exact version, and the method names and protocol version Ancile relies on
 *     are the ones in that SDK.
 *  2. Recorded traffic (fixtures/acp-turn.json) is replayed against the client: every message the client
 *     sends must be exactly what was recorded, and every message the engine sent is fed back in order.
 *     The recording was made against the fake agent (test/acp/fake-agent.mjs). A recording of the real
 *     DeepSeek Harness (and each engine) at its pin is made by hand on a maintainer's machine, since the test suite
 *     never runs a real engine (TODO(phase-5): EH1 record each engine at its pin).
 *
 * Re-record after a deliberate protocol change with: RECORD_ACP=1 pnpm vitest run test/acp/contract.test.ts
 */
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { AGENT_METHODS, CLIENT_METHODS, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';
import { DEEPSEEK } from '../../src/acp/catalog';
import { AcpClient, type AcpToolHost, type EngineProcess, spawnEngine } from '../../src/acp/client';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const FIXTURE = here('./fixtures/acp-turn.json');
const FAKE = here('./fake-agent.mjs');
const SDK_PACKAGE = here('../../node_modules/@agentclientprotocol/sdk/package.json');
const CORE_PACKAGE = here('../../package.json');

const refuse = async (): Promise<never> => {
  throw new Error('not in this recording');
};
const host: AcpToolHost = {
  permission: async () => ({ outcome: 'cancelled' }),
  readTextFile: refuse,
  writeTextFile: refuse,
  createTerminal: refuse,
  terminalOutput: refuse,
  waitForTerminalExit: refuse,
  killTerminal: refuse,
  releaseTerminal: refuse,
};

type Traffic = { dir: 'in' | 'out'; msg: Record<string, unknown> }[];

/** One turn against the fake agent, recorded. */
async function record(): Promise<Traffic> {
  const client = await AcpClient.start(
    { cmd: process.execPath, args: [FAKE, 'chat'], cwd: process.cwd() },
    host,
    DEEPSEEK.capabilities,
    'fake',
    { spawn: spawnEngine, recordTraffic: true },
  );
  const sid = await client.newSession('/work');
  await client.prompt(sid, 'Say hello');
  await new Promise((r) => setTimeout(r, 30));
  const t = client.traffic as Traffic;
  client.close();
  return t;
}

describe('the pinned SDK', () => {
  it('is pinned to one exact version, and node_modules holds that version', () => {
    const core = JSON.parse(readFileSync(CORE_PACKAGE, 'utf8')) as { dependencies: Record<string, string> };
    const want = core.dependencies['@agentclientprotocol/sdk'];
    expect(want).toMatch(/^\d+\.\d+\.\d+$/);
    expect((JSON.parse(readFileSync(SDK_PACKAGE, 'utf8')) as { version: string }).version).toBe(want);
  });

  it('speaks protocol version 1 with the methods Ancile uses', () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(AGENT_METHODS).toMatchObject({
      initialize: 'initialize',
      authenticate: 'authenticate',
      session_new: 'session/new',
      session_prompt: 'session/prompt',
      session_cancel: 'session/cancel',
    });
    expect(CLIENT_METHODS).toMatchObject({
      session_request_permission: 'session/request_permission',
      session_update: 'session/update',
      fs_read_text_file: 'fs/read_text_file',
      fs_write_text_file: 'fs/write_text_file',
      terminal_create: 'terminal/create',
      terminal_output: 'terminal/output',
      terminal_wait_for_exit: 'terminal/wait_for_exit',
      terminal_kill: 'terminal/kill',
      terminal_release: 'terminal/release',
    });
  });
});

describe('recorded traffic', () => {
  if (process.env.RECORD_ACP === '1' || !existsSync(FIXTURE))
    it('records the fixture', async () => {
      writeFileSync(FIXTURE, `${JSON.stringify(await record(), null, 2)}\n`);
    });

  it('has the shape the client depends on', () => {
    const t = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Traffic;
    const methods = t.filter((m) => m.dir === 'out').map((m) => m.msg.method);
    expect(methods).toEqual(['initialize', 'session/new', 'session/prompt']);
    const init = t[0]?.msg as { params: Record<string, unknown> };
    expect(init.params).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
    });
    expect(t.some((m) => m.dir === 'in' && m.msg.method === 'session/update')).toBe(true);
  });

  it('replays: the client sends exactly what was recorded, and reads the engine messages in order', async () => {
    const t = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Traffic;
    const toClient = new PassThrough();
    const fromClient = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin: fromClient,
      stdout: toClient,
      pid: 1,
      kill: () => true,
    });
    const proc = { child, stderr: () => '' } as unknown as EngineProcess;

    // The replaying engine: when the client sends the next recorded message, answer with what followed it.
    const outs = t.filter((m) => m.dir === 'out');
    let seen = 0;
    const sentByClient: unknown[] = [];
    let buf = '';
    fromClient.setEncoding('utf8');
    fromClient.on('data', (chunk: string) => {
      buf += chunk;
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        nl = buf.indexOf('\n');
        const msg = JSON.parse(line) as Record<string, unknown>;
        sentByClient.push(msg);
        const recorded = outs[seen++];
        // Everything the engine said after that message, up to the client's next message.
        const start = t.indexOf(recorded as Traffic[number]);
        for (let i = start + 1; i < t.length && (t[i] as Traffic[number]).dir === 'in'; i++)
          toClient.write(`${JSON.stringify((t[i] as Traffic[number]).msg)}\n`);
      }
    });

    const updates: unknown[] = [];
    const client = await AcpClient.start(
      { cmd: 'x', args: [], cwd: '/' },
      host,
      DEEPSEEK.capabilities,
      'replay',
      {
        spawn: () => proc,
      },
    );
    client.onUpdate((n) => updates.push(n.update));
    const sid = await client.newSession('/work');
    const stop = await client.prompt(sid, 'Say hello');
    await new Promise((r) => setTimeout(r, 20));

    expect(stop).toBe('end_turn');
    expect(sentByClient).toEqual(outs.map((o) => o.msg));
    expect(updates.map((u) => (u as { sessionUpdate: string }).sessionUpdate)).toEqual([
      'agent_thought_chunk',
      'agent_message_chunk',
      'agent_message_chunk',
    ]);
    client.close();
  });
});
