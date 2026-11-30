/**
 * EH1d: Copilot through GitHub's own SDK, from recorded replies (fixtures/copilot-sdk.json) played
 * by a fake of the SDK's client (typed by CopilotSdkLike, which the real SDK client is adapted to): the plan's
 * premium requests read, an approval allowed and denied through the gate, each call's multiplier on the receipt,
 * the plan's models on the card, an unasked tool stopping the turn, and ACP as the fallback when the SDK cannot
 * start. No Copilot runs; no token is handed to anything; nothing is spent.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QuotaReading, RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COPILOT } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import {
  askOfCopilot,
  type CopilotSdkFactory,
  type CopilotSessionLike,
  type CopilotSessionSettings,
} from '../../src/native/copilot-sdk';
import { allowanceOf } from '../../src/native/reporters';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { type ApprovalRecord, MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import recorded from './fixtures/copilot-sdk.json';
import { until } from './harness';

const FAKE_AGENT = fileURLToPath(new URL('../acp/fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

type Step = Record<string, unknown>;

/** A fake of the SDK's client: plays a recorded turn, asks its permission handler, honours abort. */
function fakeSdk(
  turn: keyof typeof recorded.turns,
  seen: { decisions: unknown[]; settings: CopilotSessionSettings[] },
) {
  const factory: CopilotSdkFactory = async () => ({
    start: async () => undefined,
    stop: async () => [],
    listModels: async () => recorded.models,
    getQuota: async () => recorded.quota,
    createSession: async (config) => session(config),
    resumeSession: async (_id, config) => session(config),
  });
  const session = (config: CopilotSessionSettings): CopilotSessionLike => {
    seen.settings.push(config);
    const handlers = new Set<(e: { type: string; data?: unknown }) => void>();
    let aborted: () => void = () => undefined;
    const abortedP = new Promise<void>((r) => {
      aborted = r;
    });
    const fire = (e: { type: string; data?: unknown }) => {
      for (const h of handlers) h(e);
    };
    const play = async (steps: Step[]) => {
      let allowed = false;
      for (const s of steps) {
        if (s.permission) {
          const d = await config.onPermissionRequest(s.permission as Record<string, unknown>);
          seen.decisions.push(d);
          allowed = d.kind === 'approve-once';
          continue;
        }
        if (s.whenAllowed) {
          if (allowed) await play(s.whenAllowed as Step[]);
          continue;
        }
        if (s.waitAbort) {
          const stopped = await Promise.race([
            abortedP.then(() => true),
            new Promise<boolean>((r) => setTimeout(() => r(false), s.waitAbort as number)),
          ]);
          if (stopped) return fire({ type: 'abort', data: { reason: 'user' } });
          continue;
        }
        const e = s as { type: string; data?: Record<string, unknown> };
        const data =
          e.type === 'assistant.message' && e.data?.content === 'DECISION'
            ? { ...e.data, content: `decision:${allowed ? 'approve-once' : 'reject'}` }
            : e.data;
        fire({ type: e.type, data });
        await new Promise((r) => setTimeout(r, 2));
      }
    };
    return {
      sessionId: 'cop_sess_1',
      on: (h) => {
        handlers.add(h);
        return () => handlers.delete(h);
      },
      send: async () => {
        void play(recorded.turns[turn] as Step[]);
        return 'msg_1';
      },
      abort: async () => aborted(),
      disconnect: async () => undefined,
    };
  };
  return factory;
}

let dir: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let registry: EngineRegistry;
let live: AcpLive;
let quota: QuotaReading[][];
let seen: { decisions: unknown[]; settings: CopilotSessionSettings[] };

function build(factory: CopilotSdkFactory) {
  // Copilot's ACP server, for the fallback: the fake ACP agent answering as Copilot.
  const located: Located = { path: FAKE_AGENT, cmd: process.execPath, prefix: [FAKE_AGENT, 'chat'] };
  registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { copilot: located },
    spawn: async () => ({ code: 0, stdout: `${COPILOT.pin}\n`, stderr: '', timedOut: false }),
    ttlMs: 0,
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
    copilotSdk: factory,
    nativeOptions: () => ({ onQuota: (r) => quota.push(r) }),
  });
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

async function answer(status: 'approved' | 'denied'): Promise<ApprovalRecord> {
  let a: ApprovalRecord | undefined;
  await until(async () => {
    a = (await perms.pendingApprovals()).find((x) => x.principal === 'agent:acp:copilot');
    return !!a;
  });
  await perms.resolveApproval((a as ApprovalRecord).id, { status });
  await live.resolved(a as ApprovalRecord, status);
  return a as ApprovalRecord;
}

const send = (key: string) =>
  live.send('thr_1', { engineId: 'copilot', text: 'Run the tests', idempotency_key: key });
const textOf = async (id: string) =>
  ((await threads.getMessage(id))?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
const card = async () => (await registry.cards()).find((c) => c.id === 'copilot');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-copilot-'));
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  quota = [];
  seen = { decisions: [], settings: [] };
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Copilot thread',
    notebook_id: null,
    settings: { model: 'acp/copilot' },
  });
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('Copilot through its maker’s SDK', () => {
  it('answers, with its own tokens and each call’s multiplier on the receipt, billed to the plan', async () => {
    build(fakeSdk('chat', seen));
    const sent = await send('key-cop00001');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(await textOf(sent.assistant_message_id)).toBe('Hello from Copilot');
    const msg = await threads.getMessage(sent.assistant_message_id);
    expect(msg?.usage).toMatchObject({
      input_tokens: 900,
      output_tokens: 40,
      cached_tokens: 100,
      estimated: false,
      billing: { kind: 'plan', payer: 'github' },
    });
    expect(msg?.provenance?.engine).toMatchObject({
      transport: 'native',
      premium_requests: 1.5,
      multiplier: 1.5,
    });
    // Ancile asked for every tool to come to it, and gave no token: the SDK uses Copilot's own login.
    expect(seen.settings[0]).toMatchObject({ permissionMode: 'manual', enableSessionTelemetry: false });
    expect(JSON.stringify(seen.settings[0])).not.toMatch(/token/i);
  });

  it('reads the plan’s premium requests from Copilot itself, and lists the plan’s models with their multipliers', async () => {
    build(fakeSdk('chat', seen));
    await execute((await send('key-cop00002')).run_id);
    await until(() => quota.length > 0);
    expect(quota[0]?.[0]).toMatchObject({
      id: 'copilot.premium_interactions',
      window: 'month',
      used_amount: 120,
      limit_amount: 300,
      from: 'vendor_report',
    });
    // The engine card's use line reads the same report (Core wires PlanReports to the card through allowanceOf).
    expect(allowanceOf(quota[0] ?? [], Date.now())?.windows).toEqual([
      expect.objectContaining({ label: 'premium requests', used_percent: 40 }),
    ]);
    await until(async () => ((await card())?.models ?? []).length > 0);
    const models = (await card())?.models ?? [];
    // A model the plan does not allow is left out; each is billed to the plan, never shown as $0.
    expect(models.map((m) => [m.id, m.multiplier, m.billing.kind])).toEqual([
      ['acp/copilot:claude-sonnet-4.5', 1, 'plan'],
      ['acp/copilot:gpt-5.5', 1.5, 'plan'],
    ]);
  });

  it('a command it wants to run is asked through the gate; a yes is approve-once', async () => {
    build(fakeSdk('shell', seen));
    const sent = await send('key-cop00003');
    const done = execute(sent.run_id);
    const a = await answer('approved');
    expect(a).toMatchObject({ tool: 'Bash', action: 'shell.exec' });
    expect(a.args).toMatchObject({ command: 'pnpm test' });
    expect(await done).toEqual({ kind: 'done' });
    expect(seen.decisions).toEqual([{ kind: 'approve-once' }]);
    expect(await textOf(sent.assistant_message_id)).toBe('decision:approve-once');
  });

  it('a no is a reject, never for the session', async () => {
    build(fakeSdk('shell', seen));
    const sent = await send('key-cop00004');
    const done = execute(sent.run_id);
    await answer('denied');
    expect(await done).toEqual({ kind: 'done' });
    expect(seen.decisions).toEqual([expect.objectContaining({ kind: 'reject' })]);
    expect(await textOf(sent.assistant_message_id)).toBe('decision:reject');
  });

  it('a tool it ran without asking, that the gate would not let through, stops the turn', async () => {
    build(fakeSdk('unasked', seen));
    const sent = await send('key-cop00005');
    expect(await execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    const all = (await events.since(sent.run_id, 0)) as RunEvent[];
    expect(all.some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked')).toBe(true);
  });

  it('maps every kind of ask Copilot makes onto the gate’s tools', () => {
    expect(askOfCopilot({ kind: 'write', fileName: 'a.ts', toolCallId: 'x' }).toolCall).toMatchObject({
      kind: 'edit',
    });
    expect(askOfCopilot({ kind: 'url', url: 'https://x.y' }).toolCall).toMatchObject({ kind: 'fetch' });
    expect(askOfCopilot({ kind: 'mcp', serverName: 's', toolName: 't', args: {} })).toMatchObject({
      tool: 'Mcp',
    });
    // A kind newer than the adapter asks, never runs.
    expect(askOfCopilot({ kind: 'teleport' })).toMatchObject({ tool: null, toolCall: { kind: 'other' } });
  });
});

describe('when the SDK cannot start', () => {
  it('Copilot runs over ACP as before, and the card says so', async () => {
    build(async () => {
      throw new Error('no Copilot runtime for this computer');
    });
    const sent = await send('key-cop00010');
    expect(await execute(sent.run_id)).toEqual({ kind: 'done' });
    // The fake ACP agent answered.
    expect(await textOf(sent.assistant_message_id)).toMatch(/^Hello world/);
    expect((await card())?.fallback).toMatch(/Running over ACP/);
  });
});
