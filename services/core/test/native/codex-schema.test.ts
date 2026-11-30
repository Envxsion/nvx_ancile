/**
 * EH1d: the pinned contract. Codex's app-server publishes a JSON Schema generated from its Rust types; the stable part
 * NVX Ancile speaks is cut from 0.167.0's files (codex-schema/, with each source file's sha256 in pin.json) and every
 * message is checked against it offline: every request NVX Ancile sends and every answer it gives to Codex's asks,
 * and every notification and ask the recordings (fake-codex.mjs) send, so neither side can drift from the protocol
 * without a test failing. On a pin bump, fetch the new tag's files, run codex-schema/trim.mjs and run this again.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ErrorObject } from 'ajv';
import { describe, expect, it } from 'vitest';
import { CODEX } from '../../src/acp/catalog';
import type { AcpToolHost } from '../../src/acp/client';
import { denyHost } from '../../src/acp/signin';
import { CodexClient } from '../../src/native/codex';
import subset from './codex-schema/app-server.v2.subset.json';
import pin from './codex-schema/pin.json';
import { FAKE_CODEX } from './harness';

const require = createRequire(import.meta.url);
const Ajv = require('ajv') as typeof import('ajv').default;

type Kind = 'client' | 'notifications' | 'server' | 'answers';
const methods = subset.methods as Record<Kind, Record<string, string>>;
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema({ $id: 'codex', definitions: subset.definitions });
const check = (def: string, value: unknown): ErrorObject[] => {
  const v = ajv.getSchema(`codex#/definitions/${def.replace(/\//g, '~1')}`);
  if (!v) throw new Error(`no definition ${def}`);
  return v(value) ? [] : (v.errors ?? []);
};

/** A host that says yes to everything, so a recording runs to its end. */
const yesHost: AcpToolHost = {
  ...denyHost,
  permission: async () => ({ outcome: 'selected', optionId: 'allow' }),
  checkUnasked: async () => true,
};

async function record(scenario: string, dir: string, target: string, text = 'go') {
  const c = await CodexClient.start(
    { cmd: process.execPath, args: [FAKE_CODEX, scenario, target, join(dir, 'home')] },
    yesHost,
    CODEX.capabilities,
    'Codex',
    { pin: '0.167.0', recordTraffic: true, extras: true },
  );
  try {
    const thread = await c.newSession(dir);
    await c.readRateLimits().catch(() => undefined);
    await c.prompt(thread, text).catch(() => undefined);
    await c.readGuards(dir);
    await c.readModels();
    await c.mcpStatus(thread);
    await c.startLogin('device_code').catch(() => undefined);
    await new Promise((r) => setTimeout(r, 200));
    return c.traffic as { dir: 'in' | 'out'; msg: Record<string, unknown> }[];
  } finally {
    c.close();
  }
}

describe('the pinned app-server schema', () => {
  it('is Codex 0.167.0’s, from OpenAI’s own repository, with the source files’ hashes', () => {
    expect(pin).toMatchObject({ tag: 'rust-v0.167.0', licence: 'Apache-2.0' });
    expect(CODEX.pin).toBe('0.167.0');
    expect(Object.keys(pin.sha256)).toContain('codex_app_server_protocol.v2.schemas.json');
    // Experimental fields are not in the stable schema: NVX Ancile opts into none.
    expect(JSON.stringify(subset.definitions.ThreadStartParams)).not.toContain('dynamicTools');
  });

  it('checks for real: a turn with no thread, an unknown answer and a command ask with no item fail', () => {
    expect(check(methods.client['turn/start'] as string, { input: [] }).length).toBeGreaterThan(0);
    expect(
      check(methods.answers['item/commandExecution/requestApproval'] as string, { decision: 'yesForever' })
        .length,
    ).toBeGreaterThan(0);
    expect(
      check(methods.server['item/commandExecution/requestApproval'] as string, { threadId: 't', turnId: 'u' })
        .length,
    ).toBeGreaterThan(0);
    // And an answer NVX Ancile gives does pass.
    expect(
      check(methods.answers['item/commandExecution/requestApproval'] as string, { decision: 'accept' }),
    ).toEqual([]);
  });

  it('every message both ways in the recordings matches it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-codex-schema-'));
    const inside = join(dir, 'notes.txt');
    await writeFile(inside, 'ours\n');
    try {
      const faults: string[] = [];
      const seen = new Set<string>();
      for (const scenario of [
        'chat',
        'approve',
        'network',
        'mcp',
        'review',
        'sandbox',
        'reads',
        'retry',
        'explore',
      ]) {
        const traffic = await record(
          scenario,
          dir,
          scenario === 'review' || scenario === 'reads' ? inside : dir,
        );
        const asked = new Map<string | number, string>();
        for (const { dir: way, msg } of traffic) {
          const method = typeof msg.method === 'string' ? msg.method : null;
          let kind: Kind | null = null;
          let value: unknown;
          let name = method ?? '';
          if (way === 'out' && method && 'id' in msg) [kind, value] = ['client', msg.params ?? null];
          else if (way === 'in' && method && 'id' in msg) {
            asked.set(msg.id as string, method);
            [kind, value] = ['server', msg.params];
          } else if (way === 'in' && method) [kind, value] = ['notifications', msg.params];
          else if (way === 'out' && !method && asked.has(msg.id as string)) {
            name = asked.get(msg.id as string) as string;
            [kind, value] = ['answers', msg.result];
          }
          if (!kind) continue;
          const def = methods[kind][name];
          if (!def) {
            // Only what NVX Ancile speaks is pinned: anything it sends must be in the cut.
            if (kind === 'client' || kind === 'answers')
              faults.push(`${scenario}: ${kind} ${name} is not pinned`);
            continue;
          }
          seen.add(`${kind}:${name}`);
          for (const e of check(def, value))
            faults.push(`${scenario}: ${kind} ${name} ${e.instancePath} ${e.message}`);
        }
      }
      expect(faults).toEqual([]);
      // The recordings cover the protocol NVX Ancile relies on.
      for (const must of [
        'client:thread/start',
        'client:turn/start',
        'client:account/read',
        'client:model/list',
        'client:hooks/list',
        'client:account/usage/read',
        'client:account/login/start',
        'client:mcpServerStatus/list',
        'server:item/commandExecution/requestApproval',
        'server:item/fileChange/requestApproval',
        'server:mcpServer/elicitation/request',
        'answers:item/commandExecution/requestApproval',
        'answers:mcpServer/elicitation/request',
        'notifications:item/autoApprovalReview/completed',
        'notifications:error',
        'notifications:turn/completed',
      ])
        expect(seen.has(must), must).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  }, 60_000);

  it('NVX Ancile never asks for the login that would hand it tokens, or for anything experimental', () => {
    const login = JSON.stringify(subset.definitions.LoginAccountParams);
    // The schema has it; the adapter only ever sends chatgpt or chatgptDeviceCode (checked in codex-eh1d.test.ts).
    expect(login).toContain('chatgptDeviceCode');
    expect(Object.keys(methods.client)).not.toContain('account/chatgptAuthTokens/refresh');
  });
});
