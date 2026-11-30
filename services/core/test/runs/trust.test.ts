/**
 * RX1, runs you can trust, at the worker: a fenced worker's writes are refused (HD1), a run that loses its
 * lease or its permission stops within a second (HD1), an overloaded database is backed off from, not crashed
 * into (HD1), a run that lost its lease after it caused something waits for a person (RL8), and a run that
 * goes quiet is called stalled (RL7).
 */
import type { RunEffect } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { OverloadBackoff } from '../../src/db/overload';
import type { RunHandler, RunRecord } from '../../src/runs/engine';
import { sweep } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker, type WorkerOptions } from '../../src/runs/worker';

const until = async (check: () => boolean | Promise<boolean>, ms = 3_000, what = 'the condition') => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const newRun = (store: MemoryRunStore, id: string, threadId: string | null = null) =>
  store.create({
    id,
    kind: 'chat_turn',
    traceId: 't'.repeat(32),
    threadId,
    messageId: null,
    checkpoint: { n: 0 },
  });

function setup(handler: RunHandler, extra: Partial<WorkerOptions> = {}) {
  const store = new MemoryRunStore();
  const events = new MemoryRunEventLog();
  const worker = new RunWorker({
    store,
    events,
    handlers: { chat_turn: handler },
    pollMs: 10,
    sweepMs: 60_000,
    leaseMs: 1_000,
    ...extra,
  });
  return { store, events, worker };
}

const written = (label = 'Wrote notes.md'): RunEffect => ({
  kind: 'file',
  label,
  tool: 'fs_write',
  step: 1,
  state: 'done',
  approved: true,
});

describe('fencing (HD1)', () => {
  it('refuses the writes of a worker whose lease was taken, even when the same worker took the run back', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const outcome: { checkpoint?: string; step?: string } = {};
    const { store, worker } = setup(
      {
        async execute(ctx) {
          await gate;
          // The lease was taken and handed out again while this was waiting: every write is refused.
          await ctx.checkpoint({ n: 99 }).then(
            () => {
              outcome.checkpoint = 'written';
            },
            (e: Error) => {
              outcome.checkpoint = e.name;
            },
          );
          await ctx
            .once(2, 'tool_call', {}, async () => 'x')
            .then(
              () => {
                outcome.step = 'written';
              },
              (e: Error) => {
                outcome.step = e.name;
              },
            );
          return { kind: 'done' };
        },
      },
      // Nothing else may claim the run in the gap: the test hands it out itself.
      { pollMs: 60_000 },
    );
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => store.runs.get('run_1')?.status === 'running');
    // The sweeper takes the run back and the same worker claims it again: the fence moves from 1 to 2.
    const first = (await store.get('run_1')) as RunRecord;
    await store.save({ ...first, status: 'queued' }, { status: 'running', owner: worker.owner });
    const again = await store.claim(worker.owner, 30_000);
    expect(again).toMatchObject({ id: 'run_1', fence: 2 });
    release();
    await until(() => outcome.step !== undefined, 3_000, 'the stale worker to try its writes');
    expect(outcome).toEqual({ checkpoint: 'RunOwnershipLost', step: 'RunOwnershipLost' });
    expect((await store.get('run_1'))?.checkpoint).toEqual({ n: 0 });
    expect(await store.step('run_1', 2)).toBeUndefined();
    worker.stop();
  });
});

describe('a run stops within a second of losing its lease or its permission (HD1)', () => {
  it('aborts a run whose lease another worker took, well inside a second', async () => {
    let abortedAt = 0;
    const { store, worker } = setup({
      async execute(ctx) {
        await new Promise<void>((resolve) => {
          ctx.signal.addEventListener('abort', () => resolve());
        });
        abortedAt = Date.now();
        return { kind: 'done' };
      },
    });
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => worker.isExecuting('run_1'));
    // Another worker takes it: the owner on the row changes.
    const stolenAt = Date.now();
    (store.runs.get('run_1') as { leaseOwner: string }).leaseOwner = 'core-other';
    await until(() => abortedAt > 0, 1_500, 'the run to be stopped');
    expect(abortedAt - stolenAt).toBeLessThan(1_000);
    worker.stop();
  });

  it('aborts at once a run the sweeper takes from its own worker', async () => {
    let abortedAt = 0;
    const { store, worker } = setup(
      {
        async execute(ctx) {
          await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()));
          abortedAt = Date.now();
          return { kind: 'done' };
        },
      },
      { watchMs: 60_000 },
    );
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => worker.isExecuting('run_1'));
    const at = Date.now();
    // The lease lapsed (the process starved): the next sweep takes the run, and stops it here too.
    (store.runs.get('run_1') as { leaseUntil: number }).leaseUntil = Date.now() - 1;
    await worker.sweepTick();
    await until(() => abortedAt > 0, 1_000, 'the sweep to stop the run');
    expect(abortedAt - at).toBeLessThan(500);
    worker.stop();
  });

  it('stops a run that lost its permission within a second, like a Stop', async () => {
    let stoppedAt = 0;
    let lost = false;
    const { store, events, worker } = setup(
      {
        async execute(ctx) {
          await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()));
          stoppedAt = Date.now();
          return { kind: 'cancelled' };
        },
      },
      { lostPermission: async (runs) => new Set(lost ? runs.map((r) => r.id) : []) },
    );
    await newRun(store, 'run_1', 'thr_1');
    await worker.start();
    await until(() => worker.isExecuting('run_1'));
    const at = Date.now();
    lost = true;
    await until(() => stoppedAt > 0, 1_500, 'the run to stop');
    expect(stoppedAt - at).toBeLessThan(1_000);
    await until(async () => (await store.get('run_1'))?.status === 'cancelled');
    const told = (await events.since('run_1', 0)).find(
      (e) => e.type === 'warning' && e.code === 'run.permission_lost',
    );
    expect(told).toBeDefined();
    worker.stop();
  });

  it('keeps no timer while nothing is running', async () => {
    const { store, worker } = setup({ execute: async () => ({ kind: 'done' }) });
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => store.runs.get('run_1')?.status === 'succeeded');
    await worker.drain();
    // The watch beat stops with the last run: only the worker's own safety nets remain.
    expect((worker as unknown as { watcher?: unknown }).watcher).toBeUndefined();
    worker.stop();
  });
});

describe('an overloaded database is backed off from (HD1)', () => {
  it('waits, with growing pauses, instead of asking again at once, then carries on when it answers', async () => {
    let asks = 0;
    let failing = true;
    const store = new MemoryRunStore();
    const hasQueued = store.hasQueued.bind(store);
    store.hasQueued = async () => {
      asks += 1;
      if (failing) throw Object.assign(new Error('sorry, too many clients already'), { code: '53300' });
      return hasQueued();
    };
    const worker = new RunWorker({
      store,
      events: new MemoryRunEventLog(),
      handlers: { chat_turn: { execute: async () => ({ kind: 'done' }) } },
      pollMs: 5,
      sweepMs: 60_000,
      backoff: new OverloadBackoff(Date.now, () => 1, { baseMs: 40, factor: 2, capMs: 320, maxAttempts: 99 }),
    });
    await newRun(store, 'run_1');
    await worker.start();
    // Kicked over and over for 600 ms, as a busy Core would be.
    const end = Date.now() + 600;
    while (Date.now() < end) {
      worker.kick();
      await sleep(5);
    }
    // With pauses of 40, 80, 160, 320 ms it asks a handful of times, not a hundred.
    expect(asks).toBeGreaterThanOrEqual(2);
    expect(asks).toBeLessThanOrEqual(8);
    expect(worker.overloadedFor()).toBeGreaterThanOrEqual(0);
    expect((await store.get('run_1'))?.status).toBe('queued');
    failing = false;
    await until(
      async () => (await store.get('run_1'))?.status === 'succeeded',
      3_000,
      'the run to be claimed',
    );
    expect(worker.overloadedFor()).toBe(0);
    worker.stop();
  });

  it('does not fail a run for it: the run is left to its lease', async () => {
    const { store, worker } = setup(
      {
        async execute() {
          throw Object.assign(new Error('remaining connection slots are reserved'), { code: '53300' });
        },
      },
      {
        backoff: new OverloadBackoff(Date.now, () => 0.999, {
          baseMs: 400,
          factor: 2,
          capMs: 800,
          maxAttempts: 9,
        }),
      },
    );
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => worker.overloadedFor() > 0);
    const run = await store.get('run_1');
    expect(run?.status).toBe('running');
    worker.stop();
  });
});

describe('an interrupted run (RL8)', () => {
  it('is put in the queue, once, when it had caused nothing', async () => {
    const store = new MemoryRunStore();
    await newRun(store, 'run_1');
    const claimed = (await store.claim('wkr_a', 1_000)) as RunRecord;
    expect(claimed.fence).toBe(1);
    const policy = { effectsOf: () => async () => ({ effects: [], total: 0 }) };
    const later = new Date(Date.now() + 60_000);
    const first = await sweep(store, later, policy);
    expect(first.requeued).toEqual(['run_1']);
    expect((await store.get('run_1'))?.attempt).toBe(1);
    // It retried by itself once; a second time it waits, even though it caused nothing.
    await store.claim('wkr_b', 1_000);
    const second = await sweep(store, new Date(later.getTime() + 60_000), policy);
    expect(second.requeued).toEqual([]);
    expect(second.interrupted.map((r) => r.id)).toEqual(['run_1']);
    expect((await store.get('run_1'))?.status).toBe('interrupted');
  });

  it('lists its effects and does not retry on its own when it had caused something', async () => {
    const store = new MemoryRunStore();
    await newRun(store, 'run_1');
    await store.claim('wkr_a', 1_000);
    const out = await sweep(store, new Date(Date.now() + 60_000), {
      effectsOf: () => async () => ({ effects: [written()], total: 1 }),
    });
    expect(out.requeued).toEqual([]);
    expect(out.interrupted).toHaveLength(1);
    const run = await store.get('run_1');
    expect(run).toMatchObject({
      status: 'interrupted',
      attempt: 0,
      interruption: { reason: 'lease_lost', effects_total: 1, effects: [{ label: 'Wrote notes.md' }] },
    });
    expect(run?.leaseOwner ?? null).toBeNull();
    // Another sweep finds nothing to do: it waits for a person.
    const again = await sweep(store, new Date(Date.now() + 120_000), {
      effectsOf: () => async () => ({ effects: [written()], total: 1 }),
    });
    expect(again).toEqual({ requeued: [], failed: [], interrupted: [] });
  });

  it('leaves a run alone when what it had caused cannot be read now, rather than guess "nothing"', async () => {
    const store = new MemoryRunStore();
    await newRun(store, 'run_1');
    await store.claim('wkr_a', 1_000);
    const out = await sweep(store, new Date(Date.now() + 60_000), {
      effectsOf: () => async () => {
        throw new Error('database busy');
      },
    });
    expect(out).toEqual({ requeued: [], failed: [], interrupted: [] });
    expect((await store.get('run_1'))?.status).toBe('running');
  });

  it('keeps the older rule for a kind whose handler cannot say (back in the queue, up to five times)', async () => {
    const store = new MemoryRunStore();
    await newRun(store, 'run_1');
    await store.claim('wkr_a', 1_000);
    const out = await sweep(store, new Date(Date.now() + 60_000), { effectsOf: () => undefined });
    expect(out.requeued).toEqual(['run_1']);
  });

  it('waits at the worker for "Retry after review", then carries on from its steps without repeating them', async () => {
    let writes = 0;
    let crashed = true;
    const handler: RunHandler = {
      effects: async () => ({ effects: [written()], total: 1 }),
      interrupted: async () => undefined,
      async execute(ctx) {
        await ctx.once(1, 'tool_call', {}, async () => {
          writes += 1;
          return 'written';
        });
        if (crashed) return new Promise(() => undefined);
        return { kind: 'done' };
      },
    };
    const { store, events, worker } = setup(handler);
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => writes === 1);
    worker.stop(); // the "dead" worker
    const next = new RunWorker({
      store,
      events,
      handlers: { chat_turn: handler },
      pollMs: 10,
      sweepMs: 60_000,
    });
    // The lease lapses and a new Core sweeps: the run is Interrupted, not queued and not retried.
    (store.runs.get('run_1') as { leaseUntil: number }).leaseUntil = Date.now() - 1;
    await next.start();
    await until(async () => (await store.get('run_1'))?.status === 'interrupted');
    await sleep(150);
    expect((await store.get('run_1'))?.status).toBe('interrupted');
    expect(writes).toBe(1);
    const told = (await events.since('run_1', 0)).filter((e) => e.type === 'run.status');
    expect(told.at(-1)).toMatchObject({ status: 'interrupted' });

    crashed = false;
    expect(await next.retry('run_1')).toBe(true);
    await until(async () => (await store.get('run_1'))?.status === 'succeeded');
    // The finished step was replayed from its record, not run a second time.
    expect(writes).toBe(1);
    expect(await next.retry('run_1')).toBe(false);
    next.stop();
  });

  it('cannot be retried while the thread has another live run, and can be stopped', async () => {
    const { store, worker } = setup({
      effects: async () => ({ effects: [written()], total: 1 }),
      execute: () => new Promise(() => undefined),
    });
    await newRun(store, 'run_1', 'thr_1');
    await store.claim('wkr_a', 1_000);
    await sweep(store, new Date(Date.now() + 60_000), {
      effectsOf: () => async () => ({ effects: [written()], total: 1 }),
    });
    expect((await store.get('run_1'))?.status).toBe('interrupted');
    await newRun(store, 'run_2', 'thr_1');
    await expect(worker.retry('run_1')).rejects.toMatchObject({ code: 'run.already_running' });
    expect(await worker.cancel('run_1')).toBe('cancelled');
    expect((await store.get('run_1'))?.status).toBe('cancelled');
    worker.stop();
  });

  it('is reported by the sweep the worker runs, and the handler is asked to tidy what the person sees', async () => {
    let tidied = '';
    const { store, worker } = setup({
      effects: async () => ({ effects: [written()], total: 1 }),
      interrupted: async (run) => {
        tidied = run.id;
      },
      execute: () => new Promise(() => undefined),
    });
    await newRun(store, 'run_1');
    await store.claim('wkr_old', 1_000);
    (store.runs.get('run_1') as { leaseUntil: number }).leaseUntil = Date.now() - 1;
    await worker.start();
    await until(() => tidied === 'run_1');
    worker.stop();
  });
});

describe('the watchdog (RL7)', () => {
  const quiet: RunHandler = {
    async execute(ctx) {
      await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()));
      return { kind: 'cancelled' };
    },
  };

  it('marks a stalled run, says so on its stream and globally, and does not change its status', async () => {
    const { store, events, worker } = setup(quiet, { watchMs: 15, stallMs: { chat_turn: 120 } });
    await newRun(store, 'run_1', 'thr_1');
    await worker.start();
    await until(() => worker.isExecuting('run_1'));
    await until(async () => (await store.get('run_1'))?.stalledAt != null, 2_000, 'the stall to be noted');
    const told = (await events.since('run_1', 0)).filter((e) => e.type === 'run.stalled');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ stalled: true, threshold_s: 1 });
    expect((await store.get('run_1'))?.status).toBe('running');
    await worker.cancel('run_1');
    worker.stop();
  });

  it('gives each kind of run its own patience', async () => {
    const { store, worker } = setup(quiet, {
      handlers: { chat_turn: quiet, agent: quiet },
      watchMs: 15,
      stallMs: { chat_turn: 80, agent: 60_000 },
    });
    await store.create({
      id: 'run_a',
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    await newRun(store, 'run_c');
    await worker.start();
    await until(() => worker.isExecuting('run_c'));
    await until(async () => (await store.get('run_c'))?.stalledAt != null, 2_000, 'the chat turn to stall');
    expect((await store.get('run_a'))?.stalledAt ?? null).toBeNull();
    await worker.cancel('run_c');
    worker.stop();
  });

  it('does not call a run stalled while it makes progress, and clears the mark when it moves again', async () => {
    let tick!: () => Promise<void>;
    const handler: RunHandler = {
      async execute(ctx) {
        tick = async () => {
          await ctx.events.append(ctx.run.id, { type: 'text.delta', message_id: 'm', delta: 'x' });
        };
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()));
        return { kind: 'cancelled' };
      },
    };
    const { store, events, worker } = setup(handler, { watchMs: 15, stallMs: { chat_turn: 150 } });
    await newRun(store, 'run_1');
    await worker.start();
    await until(() => !!tick);
    // Steady progress: no stall.
    for (let i = 0; i < 8; i++) {
      await tick();
      await sleep(40);
    }
    expect((await store.get('run_1'))?.stalledAt ?? null).toBeNull();
    // Silence: stalled. Then it moves again: the mark clears.
    await until(async () => (await store.get('run_1'))?.stalledAt != null, 2_000, 'the stall');
    await tick();
    await until(async () => (await store.get('run_1'))?.stalledAt == null, 2_000, 'the mark to clear');
    const flags = (await events.since('run_1', 0))
      .filter((e) => e.type === 'run.stalled')
      .map((e) => (e as { stalled: boolean }).stalled);
    expect(flags).toEqual([true, false]);
    await worker.cancel('run_1');
    worker.stop();
  });

  it('waits when the person says wait, and looks again after the time chosen', async () => {
    const { store, worker } = setup(quiet, { watchMs: 15, stallMs: { chat_turn: 100 } });
    await newRun(store, 'run_1');
    await worker.start();
    await until(async () => (await store.get('run_1'))?.stalledAt != null, 2_000, 'the stall');
    expect(await worker.wait('run_1', 1)).toBe(true);
    expect((await store.get('run_1'))?.stalledAt ?? null).toBeNull();
    // Told to wait one second: not called stalled again for a while, then it is.
    await sleep(400);
    expect((await store.get('run_1'))?.stalledAt ?? null).toBeNull();
    await until(async () => (await store.get('run_1'))?.stalledAt != null, 3_000, 'the stall again');
    expect(await worker.wait('run_missing')).toBe(false);
    await worker.cancel('run_1');
    worker.stop();
  });
});
