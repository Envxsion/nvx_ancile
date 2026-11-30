/**
 * ------------------------------------------------------------------
 *  Title    |  The last events of a failed run are never lost silently
 *  Ref      |  services/core/src/runs/worker.ts (finishFailed)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A run that crashes ends with an `error` event and a
 *           |  `done` event; the thread reads "working" until it sees
 *           |  them. If the event log refuses one write, the worker
 *           |  tries once more; if it refuses again, the loss is logged
 *           |  with the run id instead of vanishing.
 * ------------------------------------------------------------------
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setLogTap } from '../../src/obs/logger';
import type { RunHandler } from '../../src/runs/engine';
import { MemoryRunEventLog, type RunEventInput, type RunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';

afterEach(() => setLogTap(null));

const until = async (check: () => boolean | Promise<boolean>, ms = 3_000, what = 'the condition') => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

/** An event log whose writes of the closing events fail the first `failures` times each. */
class FlakyEventLog extends MemoryRunEventLog implements RunEventLog {
  readonly tries: Record<string, number> = {};
  constructor(private readonly failures: number) {
    super();
  }
  override async append(runId: string, event: RunEventInput) {
    if (event.type === 'error' || event.type === 'done') {
      const n = (this.tries[event.type] ?? 0) + 1;
      this.tries[event.type] = n;
      if (n <= this.failures) throw new Error('events table is locked');
    }
    return super.append(runId, event);
  }
}

function crashingRun(events: FlakyEventLog) {
  const store = new MemoryRunStore();
  const settled: string[] = [];
  const handler: RunHandler = {
    async execute() {
      throw new Error('the handler blew up');
    },
  };
  const worker = new RunWorker({
    store,
    events,
    handlers: { chat_turn: handler },
    pollMs: 10,
    sweepMs: 60_000,
    leaseMs: 1_000,
    onSettled: async (run) => {
      settled.push(run.id);
    },
  });
  return { store, worker, settled };
}

const start = async (store: MemoryRunStore, worker: RunWorker) => {
  await store.create({
    id: 'run_x',
    kind: 'chat_turn',
    traceId: 't'.repeat(32),
    threadId: 'thr_1',
    messageId: 'msg_1',
    checkpoint: { n: 0 },
  });
  await worker.start();
};

describe('the closing events of a crashed run', () => {
  it('are written again once when the event log refuses them the first time', async () => {
    const events = new FlakyEventLog(1);
    const { store, worker, settled } = crashingRun(events);
    await start(store, worker);
    await until(() => settled.includes('run_x'), 3_000, 'the run to settle');
    worker.stop();
    const types = (await events.since('run_x', 0)).map((e) => e.type);
    // Without the retry the thread never sees these and keeps reading "working".
    expect(types).toContain('error');
    expect(types).toContain('done');
    expect(events.tries).toEqual({ error: 2, done: 2 });
  });

  it('are logged with the run id when the log refuses them twice, and the run still settles', async () => {
    const events = new FlakyEventLog(99);
    const { store, worker, settled } = crashingRun(events);
    const logged: Record<string, unknown>[] = [];
    setLogTap((l) => logged.push(l));
    await start(store, worker);
    await until(() => settled.includes('run_x'), 3_000, 'the run to settle');
    worker.stop();
    expect(events.tries).toEqual({ error: 2, done: 2 });
    const told = logged.filter((l) => l.level === 'error' && l.run_id === 'run_x' && l.event !== undefined);
    expect(told.map((l) => l.event).sort()).toEqual(['done', 'error']);
  });
});
