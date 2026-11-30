/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the worker's step mirror
 *  Ref      |  spec RL1 (HO2a) · runs/worker.ts `steps`
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Show that a real worker writes each step's "starting"
 *           |  mark into the task-state log before the effect runs,
 *           |  settles it after, leaves a crashed step open ("may have
 *           |  run"), and that a fault in the mirror never fails a run.
 * ------------------------------------------------------------------
 */
import type { TaskState } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import type { RunHandler } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';
import { TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';

const until = async (check: () => Promise<boolean>, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function setup(handler: RunHandler, recorder?: TaskRecorder) {
  const backend = new MemoryTaskBackend();
  const log = new TaskStateLog(backend);
  const rec =
    recorder ??
    new TaskRecorder(log, async (id) => ({
      runId: id,
      threadId: 'thr_1',
      notebookId: null,
      private: false,
      baseRunId: null,
      title: 'A thread',
    }));
  const store = new MemoryRunStore();
  const worker = new RunWorker({
    store,
    events: new MemoryRunEventLog(),
    handlers: { agent: handler },
    pollMs: 10,
    sweepMs: 60_000,
    leaseMs: 1_000,
    steps: {
      starting: (r, s, k, kind) => rec.mirrorStepStarting(r, s, k, kind),
      settled: (r, s, k, o) => rec.mirrorStepSettled(r, s, k, o),
    },
  });
  const create = (id: string) =>
    store.create({
      id,
      kind: 'agent',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
  return { store, worker, log, create };
}

const stateOf = async (log: TaskStateLog, id: string): Promise<TaskState> => {
  const r = await log.get(id);
  if (!r) throw new Error('no state');
  return r.state;
};

describe('the worker mirrors its steps into the task-state log', () => {
  it('writes starting before the effect and settled after it', async () => {
    let kindsInside: string[] = [];
    let logRef: TaskStateLog | undefined;
    const handler: RunHandler = {
      async execute(ctx) {
        await ctx.once(1, 'tool_call', {}, async () => {
          kindsInside = ((await logRef?.events(ctx.run.id)) ?? []).map((e) => e.body.kind);
          return 'ok';
        });
        return { kind: 'done' };
      },
    };
    const { store, worker, log, create } = setup(handler);
    logRef = log;
    await create('run_1');
    await worker.start();
    await until(async () => (await store.get('run_1'))?.status === 'succeeded');
    worker.stop();
    expect(kindsInside).toContain('step.starting');
    expect(kindsInside).not.toContain('step.settled');
    const s = await stateOf(log, 'run_1');
    expect(s.steps).toMatchObject([{ key: 'run_1:1', state: 'settled', outcome: 'ok' }]);
  });

  it('leaves a step open when the process dies inside it, and marks a thrown effect failed', async () => {
    const handler: RunHandler = {
      async execute(ctx) {
        await ctx.once(1, 'tool_call', {}, async () => 'fine');
        await ctx
          .once(2, 'tool_call', {}, async () => {
            throw new Error('boom');
          })
          .catch(() => undefined);
        // The process dies inside step 3: it never returns.
        await ctx.once(3, 'tool_call', {}, () => new Promise<never>(() => undefined));
        return { kind: 'done' };
      },
    };
    const { worker, log, create } = setup(handler);
    await create('run_2');
    await worker.start();
    await until(async () => {
      const r = await log.get('run_2');
      return (r?.state.steps.length ?? 0) === 3;
    });
    worker.stop();
    const s = await stateOf(log, 'run_2');
    const by = Object.fromEntries(s.steps.map((x) => [x.step, `${x.state}:${x.outcome}`]));
    expect(by).toEqual({ 1: 'settled:ok', 2: 'settled:failed', 3: 'open:null' });
  });

  it('never fails a run because the mirror failed', async () => {
    const backend = new MemoryTaskBackend();
    backend.withRun = (async () => {
      throw new Error('log down');
    }) as typeof backend.withRun;
    const faults: string[] = [];
    const rec = new TaskRecorder(
      new TaskStateLog(backend),
      async (id) => ({
        runId: id,
        threadId: 't',
        notebookId: null,
        private: false,
        baseRunId: null,
      }),
      (id) => faults.push(id),
    );
    const handler: RunHandler = {
      async execute(ctx) {
        await ctx.once(1, 'tool_call', {}, async () => 'x');
        return { kind: 'done' };
      },
    };
    const { store, worker, create } = setup(handler, rec);
    await create('run_3');
    await worker.start();
    await until(async () => (await store.get('run_3'))?.status === 'succeeded');
    worker.stop();
    expect(faults.length).toBeGreaterThan(0);
  });
});
