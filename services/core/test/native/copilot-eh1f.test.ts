/**
 * EH1f: Copilot's runtime is fetched inside NVX Ancile (until it is, Copilot runs over ACP and the card says so),
 * the pool's proxy is offered to Copilot's SDK session and to ACP engines that take http servers (and the card says
 * where an engine does not), and the card's list of servers left on follows the thread's session. A fake of the SDK's
 * client and the fake ACP agent: no Copilot runs, nothing is downloaded.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COPILOT } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { McpOfferService } from '../../src/mcp/offer';
import type {
  CopilotSdkFactory,
  CopilotSessionLike,
  CopilotSessionSettings,
} from '../../src/native/copilot-sdk';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { configureChildEnvPass } from '../../src/permissions/childEnv';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import recorded from './fixtures/copilot-sdk.json';

const FAKE_AGENT = fileURLToPath(new URL('../acp/fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';
const SECRET = 'c'.repeat(43);

let dir: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let registry: EngineRegistry;
let live: AcpLive;
let offers: McpOfferService;
let started: { env: Record<string, string>; settings: CopilotSessionSettings[] }[];
let forgotten: string[];

/** A fake of the SDK's client that answers one short turn and records how it was started and what a session got. */
const sdkFactory: CopilotSdkFactory = async ({ env }) => {
  const rec = { env, settings: [] as CopilotSessionSettings[] };
  started.push(rec);
  const session = (config: CopilotSessionSettings): CopilotSessionLike => {
    rec.settings.push(config);
    const handlers = new Set<(e: { type: string; data?: unknown }) => void>();
    return {
      sessionId: 'cop_sess_1',
      on: (h) => {
        handlers.add(h);
        return () => handlers.delete(h);
      },
      send: async () => {
        setTimeout(() => {
          for (const h of handlers) {
            h({ type: 'assistant.message_delta', data: { deltaContent: 'Hi' } });
            h({ type: 'session.idle', data: {} });
          }
        }, 5);
        return 'msg_1';
      },
      abort: async () => undefined,
      disconnect: async () => undefined,
    };
  };
  return {
    start: async () => undefined,
    stop: async () => [],
    listModels: async () => recorded.models,
    getQuota: async () => recorded.quota,
    createSession: async (c) => session(c),
    resumeSession: async (_i, c) => session(c),
  };
};

interface RuntimeState {
  path: string | null;
}
let runtime: RuntimeState;

function build(opts: { http?: boolean; runtimes?: boolean } = {}) {
  const located: Located = { path: FAKE_AGENT, cmd: process.execPath, prefix: [FAKE_AGENT, 'chat'] };
  registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { copilot: located },
    spawn: async () => ({ code: 0, stdout: `${COPILOT.pin}\n`, stderr: '', timedOut: false }),
    ttlMs: 0,
    runtime: async (id) =>
      id === 'copilot'
        ? {
            name: 'Copilot runtime',
            version: '1.0.31',
            state: runtime.path ? 'ready' : 'absent',
            size_bytes: 196_758_289,
            fetched_bytes: null,
            path: runtime.path,
            detail: null,
          }
        : null,
  });
  offers = new McpOfferService({
    secret: SECRET,
    url: (e) => `http://127.0.0.1:7700/mcp/engine/${e}`,
    onChange: (engine, servers) => registry.noteLeftOn(engine, servers),
  });
  live = new AcpLive({
    workspaceId: WS,
    userId: 'usr_1',
    registry,
    threads,
    runs,
    events,
    worker: { kick: () => undefined },
    permissions: perms,
    gateFor: (root) => createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
    folderFor: async () => dir,
    stopGraceMs: 500,
    idleCloseMs: 60_000,
    copilotSdk: sdkFactory,
    mcpOffer: (engine, threadId, caps) => offers.offerFor(engine, threadId, caps),
    mcpForget: (engine, threadId) => {
      forgotten.push(`${engine}:${threadId}`);
      offers.forget(engine, threadId);
    },
    ...(opts.runtimes !== false && {
      runtimes: {
        has: (e: string) => e === 'copilot',
        path: async () => runtime.path,
        describe: async () => ({ size_bytes: 196_758_289 }),
      },
    }),
  });
  void opts.http;
}

async function execute(runId: string): Promise<RunOutcome> {
  const run = (await runs.get(runId)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal: new AbortController().signal,
    checkpoint: async () => undefined,
    once: async (_seq, _kind, _input, effect) => effect(),
  };
  return live.handler().execute(ctx);
}
const send = (key: string) =>
  live.send('thr_1', { engineId: 'copilot', text: 'Hello', idempotency_key: key });
const card = async () => (await registry.cards()).find((c) => c.id === 'copilot');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-copilot-eh1f-'));
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  started = [];
  forgotten = [];
  runtime = { path: null };
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Copilot thread',
    notebook_id: null,
    settings: { model: 'acp/copilot' },
  });
});

afterEach(async () => {
  live?.stop();
  delete process.env.FAKE_AGENT_HTTP;
  configureChildEnvPass([]);
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('until the runtime is fetched', () => {
  it('Copilot runs over ACP, the SDK is never started, and the card says how big the fetch is', async () => {
    build();
    const sent = await send('key-rt-1');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(started).toEqual([]);
    const c = await card();
    expect(c?.fallback).toMatch(/Running over ACP until .*runtime is fetched \(about 188 MB\)/);
    expect(c?.runtime).toMatchObject({ state: 'absent', size_bytes: 196_758_289 });
  });

  it('once it is fetched the SDK starts with the fetched program, and the fallback line goes', async () => {
    build();
    runtime.path = join(dir, 'engines', 'runtimes', 'copilot', '1.0.31-win32-x64', 'copilot-runtime.exe');
    const sent = await send('key-rt-2');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(started).toHaveLength(1);
    // The SDK is told where its runtime is; nothing else about a login is handed over.
    expect(started[0]?.env.COPILOT_CLI_PATH).toBe(runtime.path);
    expect(Object.keys(started[0]?.env ?? {}).filter((k) => /TOKEN|SECRET|KEY/i.test(k))).toEqual([]);
    expect((await card())?.fallback).toBeNull();
    expect((await card())?.runtime?.state).toBe('ready');
  });

  it('without a runtimes dep the SDK’s own lookup is used, as before', async () => {
    build({ runtimes: false });
    const sent = await send('key-rt-3');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(started).toHaveLength(1);
    expect(started[0]?.env.COPILOT_CLI_PATH).toBeUndefined();
  });
});

describe('the pool’s proxy for Copilot’s SDK session', () => {
  it('is its only MCP server, with config discovery off so Copilot’s own are not loaded', async () => {
    build();
    runtime.path = '/x/copilot-runtime';
    const sent = await send('key-mcp-1');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    const cfg = started[0]?.settings[0];
    expect(cfg?.enableConfigDiscovery).toBe(false);
    expect(Object.keys(cfg?.mcpServers ?? {})).toEqual(['ancile']);
    const s = cfg?.mcpServers?.ancile;
    expect(s).toMatchObject({ type: 'http', url: 'http://127.0.0.1:7700/mcp/engine/copilot', tools: ['*'] });
    expect(s?.headers.Authorization).toMatch(/^Bearer thr_1\./);
    // Nothing in the card to say: Copilot loads only the proxy here.
    expect((await card())?.mcp_note).toBeNull();
  });
});

describe('what the card says about an ACP engine’s MCP servers', () => {
  it('Copilot over ACP: it takes no list here, so it uses only its own', async () => {
    build(); // no runtime: ACP, and the fake agent says no http servers
    const sent = await send('key-note-1');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect((await card())?.mcp_note).toMatch(/takes no list of MCP servers from NVX Ancile/);
  });

  it('an engine that takes http servers is offered the proxy, and keeps its own: the card says so', async () => {
    process.env.FAKE_AGENT_HTTP = '1';
    // GH1b: an engine's environment is an allow-list, so the fake engine's switch passes the way a person's own name would.
    configureChildEnvPass(['FAKE_AGENT_HTTP']);
    build();
    const sent = await send('key-note-2');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect((await card())?.mcp_note).toMatch(/also runs the MCP servers you set up in it/);
  });
});

describe('a server left on, on the card', () => {
  it('is listed by name, and goes when the thread’s session ends', async () => {
    build();
    runtime.path = '/x/copilot-runtime';
    const sent = await send('key-left-1');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    // Codex-style status for this thread's offer: notes still on.
    const offer = await offers.offerFor('copilot', 'thr_1');
    offer.confirm({
      data: [
        { name: 'ancile', runtimeStatus: 'connected' },
        { name: 'notes', runtimeStatus: 'connected' },
        { name: 'figma', runtimeStatus: 'notStarted' },
      ],
    });
    expect((await card())?.left_on).toEqual(['figma', 'notes']);
    // The thread ends: its offer is forgotten, so the list does not grow.
    live.stop();
    expect(forgotten).toContain('copilot:thr_1');
    expect((await card())?.left_on).toEqual([]);
    expect(offers.leaks()).toEqual([]);
  });

  it('keeps another thread’s servers when one thread ends', async () => {
    build();
    const a = await offers.offerFor('codex', 'thr_a');
    const b = await offers.offerFor('codex', 'thr_b');
    a.confirm({ data: [{ name: 'notes', runtimeStatus: 'connected' }] });
    b.confirm({
      data: [
        { name: 'notes', runtimeStatus: 'connected' },
        { name: 'figma', runtimeStatus: 'starting' },
      ],
    });
    expect((await registry.cards()).find((c) => c.id === 'codex')?.left_on).toEqual(['figma', 'notes']);
    offers.forget('codex', 'thr_b');
    expect((await registry.cards()).find((c) => c.id === 'codex')?.left_on).toEqual(['notes']);
  });
});
