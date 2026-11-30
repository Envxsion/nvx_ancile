/**
 * PV2a: an engine whose plan allows one request at a time queues turns instead of failing them, with the
 * right place in line, and a Stop leaves the line at once; a plan whose terms are not confirmed is refused
 * at send. A fake agent (fake-agent.mjs) speaks the protocol on stdio; nothing real is started or spent.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AncileError, type RunEvent } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE } from '../../src/acp/catalog';
import { AcpLive, isAllowanceOut, queuedWords } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { SourceQueue } from '../../src/fabric/queue';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext, RunOutcome } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

let dir: string;
let threads: MemoryThreadRepo;
let runs: MemoryRunStore;
let events: MemoryRunEventLog;
let perms: MemoryPermissionStore;
let live: AcpLive;
let queue: SourceQueue;
let registryLocated: Located;
let registryRef: EngineRegistry;
const registryOf = () => registryRef;

function build(extra: Partial<ConstructorParameters<typeof AcpLive>[0]> = {}) {
  const located: Located = { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat'] };
  registryLocated = located;
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    catalogue: CATALOGUE,
    overrides: { deepseek: located },
    spawn: async () => ({ code: 0, stdout: 'dsh 0.2.2-rc.1\n', stderr: '', timedOut: false }),
    ttlMs: 0,
  });
  registryRef = registry;
  queue = new SourceQueue();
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
    stopGraceMs: 150,
    idleCloseMs: 60_000,
    slots: {
      slotFor: (id) =>
        id === 'deepseek' ? { source: 'engine.deepseek', name: 'the Kimi plan', limit: 1 } : null,
      queue,
    },
    ...extra,
  });
}

async function execute(
  runId: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<RunOutcome> {
  const run = (await runs.get(runId)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal,
    checkpoint: async () => undefined,
    once: async (_seq, _kind, _input, effect) => effect(),
  };
  const out = await live.handler().execute(ctx);
  const status = out.kind === 'done' ? 'succeeded' : out.kind === 'cancelled' ? 'cancelled' : 'failed';
  await runs.save({ ...run, status }, { status: run.status });
  return out;
}

const until = async (pred: () => boolean | Promise<boolean>, ms = 8_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition never held');
};

const queuedLine = async (runId: string) =>
  ((await events.since(runId, 0)) as RunEvent[])
    .flatMap((e) => (e.type === 'activity' ? [e.detail] : []))
    .find((d) => d?.startsWith('Queued for'));

async function thread(id: string) {
  await threads.createThread({
    id,
    workspace_id: WS,
    title: `Engine thread ${id}`,
    notebook_id: null,
    settings: { model: 'acp/deepseek' },
  });
}

const send = (threadId: string) =>
  live.send(threadId, { engineId: 'deepseek', text: 'Say hello', idempotency_key: `key-${threadId}-000001` });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-plan-queue-'));
  threads = new MemoryThreadRepo();
  runs = new MemoryRunStore();
  events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  build();
  for (const t of ['thr_a', 'thr_b', 'thr_c']) await thread(t);
});

afterEach(async () => {
  live.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('a plan that allows one request at a time', () => {
  it('with three agents: one runs, two wait in line in the order they came, and none fails', async () => {
    // Agent A holds the plan's one slot (another thread is answering on it).
    const releaseA = await queue.acquire('engine.deepseek', 1, new AbortController().signal);
    const b = await send('thr_b');
    const c = await send('thr_c');
    const doneB = execute(b.run_id);
    await until(async () => !!(await queuedLine(b.run_id)));
    const doneC = execute(c.run_id);
    await until(async () => !!(await queuedLine(c.run_id)));
    expect(await queuedLine(b.run_id)).toBe(
      'Queued for the Kimi plan, 1 ahead. It allows one request at a time.',
    );
    expect(await queuedLine(c.run_id)).toBe(
      'Queued for the Kimi plan, 2 ahead. It allows one request at a time.',
    );
    expect(queue.states()).toEqual([{ source: 'engine.deepseek', running: 1, waiting: 2, limit: 1 }]);

    const order: string[] = [];
    void doneB.then(() => order.push('b'));
    void doneC.then(() => order.push('c'));
    releaseA();
    expect(await doneB).toEqual({ kind: 'done' });
    expect(await doneC).toEqual({ kind: 'done' });
    expect(order).toEqual(['b', 'c']);
    expect((await threads.getMessage(c.assistant_message_id))?.status).toBe('complete');
    // Every slot is given back.
    expect(queue.states()).toEqual([{ source: 'engine.deepseek', running: 0, waiting: 0, limit: 1 }]);
  });

  it('a Stop leaves the line at once, and nothing was sent', async () => {
    const releaseA = await queue.acquire('engine.deepseek', 1, new AbortController().signal);
    const b = await send('thr_b');
    const stop = new AbortController();
    const done = execute(b.run_id, stop.signal);
    await until(async () => !!(await queuedLine(b.run_id)));
    stop.abort();
    expect((await done).kind).toBe('cancelled');
    expect(queue.states()[0]).toMatchObject({ waiting: 0 });
    releaseA();
  });

  it('runs straight away when the slot is free, without a queued line', async () => {
    const a = await send('thr_a');
    expect(await execute(a.run_id)).toEqual({ kind: 'done' });
    expect(await queuedLine(a.run_id)).toBeUndefined();
  });

  it('says how many it allows when the plan allows more than one', () => {
    expect(queuedWords('Copilot', 3, 2)).toBe('Queued for Copilot, 3 ahead. It allows 2 requests at a time.');
  });
});

describe('a plan runs out part-way through a turn', () => {
  it('keeps what was written, says so in plain words, marks the plan out, and does not pause the engine', async () => {
    live.stop();
    const out: string[] = [];
    build({ onPlanOut: (id) => void out.push(id) });
    // The fake agent answers this run with half an answer, then a usage-limit error.
    (registryLocated as Located).prefix = [FAKE, 'limit'];
    const a = await send('thr_a');
    const r = await execute(a.run_id);
    expect(r).toMatchObject({ kind: 'failed', error: { code: 'plans.allowance_out' } });
    expect(out).toEqual(['deepseek']);
    const msg = await threads.getMessage(a.assistant_message_id);
    expect(JSON.stringify(msg?.parts)).toContain('Half an answer');
    // Not a protocol fault: the engine is still ready for the next turn.
    const card = (await registryOf().cards(true)).find((c) => c.id === 'deepseek');
    expect(card?.state).not.toBe('paused');
  });

  it('tells a usage limit from any other engine error', () => {
    expect(isAllowanceOut(new Error('You have reached your usage limit. Try again later.'))).toBe(true);
    expect(isAllowanceOut(new Error('Rate limit exceeded'))).toBe(true);
    expect(isAllowanceOut(new Error('quota exhausted for this window'))).toBe(true);
    expect(isAllowanceOut(new Error('unexpected token in JSON'))).toBe(false);
  });
});

describe('a plan’s terms first', () => {
  it('refuses to send through an engine whose plan you have not confirmed, before anything runs', async () => {
    live.stop();
    build({
      planGate: () => {
        throw new AncileError({
          code: 'plans.not_confirmed',
          title: 'Confirm the Kimi Code plan’s terms first',
          hint: 'Open Settings › Models › Accounts and plans.',
          status: 409,
          errorClass: 'permanent',
        });
      },
    });
    await expect(send('thr_a')).rejects.toMatchObject({ code: 'plans.not_confirmed' });
    expect(await runs.activeForThread('thr_a')).toEqual([]);
  });
});
