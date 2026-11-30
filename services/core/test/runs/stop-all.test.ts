/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything
 *  Ref      |  spec RL1 (RL1b) · services/core/src/runs/stop-all.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  stop-all-one-second (every runner kind, with a real worker
 *           |  and fake runners), stop-all-partial (a runner that ignores
 *           |  Stop is named, the rest still stop), the automations hold
 *           |  and Resume, GPU nodes listed and never stopped.
 *  How      |  A real RunWorker over the in-memory store. No database,
 *           |  no model, no network, no Claude Code.
 * ------------------------------------------------------------------
 */
import { describe, expect, it, vi } from 'vitest';
import type { RunHandler } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunLedger } from '../../src/runs/ledger';
import { StopAll } from '../../src/runs/stop-all';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';

const until = async (check: () => boolean | Promise<boolean>, ms = 2_000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const newRun = (id: string, kind: 'agent' | 'chat_turn' | 'claude_code') => ({
  id,
  kind,
  traceId: 't'.repeat(32),
  threadId: null,
  messageId: null,
  checkpoint: {},
});

/** Obeys Stop: waits until its signal aborts, then says cancelled. */
const obedient: RunHandler = {
  execute: (ctx) =>
    new Promise((resolve) => ctx.signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }))),
};

/** Ignores Stop until `release()` is called. */
function stubborn() {
  let release: () => void = () => undefined;
  const handler: RunHandler = {
    execute: () =>
      new Promise((resolve) => {
        release = () => resolve({ kind: 'cancelled' });
      }),
  };
  return { handler, release: () => release() };
}

function setup(handlers: Partial<Record<'agent' | 'chat_turn' | 'claude_code', RunHandler>>) {
  const store = new MemoryRunStore();
  const ledger = new MemoryRunLedger();
  store.ledger = ledger;
  const worker = new RunWorker({
    store,
    events: new MemoryRunEventLog(),
    handlers,
    pollMs: 10,
    sweepMs: 60_000,
    leaseMs: 1_000,
  });
  return { store, ledger, worker };
}

const automationsFake = () => {
  const a = {
    heldByStop: false,
    runningYours: 2,
    hold: vi.fn(async (on: boolean) => {
      a.heldByStop = on;
    }),
  };
  return a;
};

describe('Stop everything', () => {
  it('stops every kind of run inside one second, records who stopped them, and publishes counts only', async () => {
    const { store, ledger, worker } = setup({ agent: obedient, chat_turn: obedient, claude_code: obedient });
    await store.create(newRun('run_a', 'agent'));
    await store.create(newRun('run_b', 'chat_turn'));
    await store.create(newRun('run_c', 'claude_code'));
    await worker.start();
    await until(async () => (await store.allActive()).filter((r) => r.status === 'running').length === 3);

    const published: unknown[] = [];
    const automations = automationsFake();
    const imports = { active: async () => 1, stopAll: vi.fn(async () => 1) };
    const embedding = { running: async () => true, cancel: vi.fn(async () => ({})) };
    const claude = { interruptAll: vi.fn(async () => 1) };
    const stop = new StopAll({
      runs: store as never,
      worker,
      ledger,
      claude,
      imports,
      embedding,
      automations,
      publish: (m) => void published.push(m),
    });

    const preview = await stop.preview();
    expect(preview.items.filter((i) => i.kind === 'agent')).toEqual([{ kind: 'agent', count: 1 }]);
    expect(preview.items).toContainEqual({ kind: 'import', count: 1 });
    expect(preview.items).toContainEqual({ kind: 'embedding', count: 1 });
    expect(preview.automations_running).toBe(2);

    const t0 = Date.now();
    const res = await stop.stopAll({ via: 'key' });
    expect(Date.now() - t0).toBeLessThan(1_000);
    worker.stop();

    expect(res.failed).toEqual([]);
    expect(res.stopped).toEqual(
      expect.arrayContaining([
        { kind: 'agent', count: 1 },
        { kind: 'chat_turn', count: 1 },
        { kind: 'claude_code', count: 1 },
        { kind: 'import', count: 1 },
        { kind: 'embedding', count: 1 },
      ]),
    );
    expect((await store.allActive()).length).toBe(0);
    expect(ledger.stoppedBy.get('run_a')).toBe('stop_all');
    expect(ledger.stoppedBy.size).toBe(3);
    expect(claude.interruptAll).toHaveBeenCalledOnce();
    expect(embedding.cancel).toHaveBeenCalledOnce();
    expect(automations.heldByStop).toBe(true);
    expect(res.automations_held).toBe(true);
    // Counts and reasons only: no run id, title or notebook leaves on the bus.
    expect(JSON.stringify(published)).not.toMatch(/run_a|run_b|run_c/);
  });

  it('names a runner that ignores Stop, still stops the rest, and keeps asking it', async () => {
    const hard = stubborn();
    const { store, ledger, worker } = setup({ agent: hard.handler, chat_turn: obedient });
    await store.create(newRun('run_slow', 'agent'));
    await store.create(newRun('run_ok', 'chat_turn'));
    await worker.start();
    await until(async () => (await store.allActive()).filter((r) => r.status === 'running').length === 2);
    const stop = new StopAll({ runs: store as never, worker, ledger, graceMs: 150, retryMs: 20 });

    const res = await stop.stopAll({ via: 'browser' });
    expect(res.stopped).toEqual([{ kind: 'chat_turn', count: 1 }]);
    expect(res.failed).toEqual([
      { kind: 'agent', id: 'run_slow', reason: expect.stringContaining('not answered Stop') },
    ]);
    expect(ledger.stoppedBy.has('run_ok')).toBe(true);
    expect(ledger.stoppedBy.has('run_slow')).toBe(false);

    // It lets go later: the background ask finds it cancelled and records who stopped it.
    hard.release();
    await until(async () => (await store.get('run_slow'))?.status === 'cancelled');
    await until(() => ledger.stoppedBy.has('run_slow'));
    worker.stop();
  });

  it('one runner that throws or hangs does not keep the others from stopping', async () => {
    const { store, ledger, worker } = setup({ agent: obedient });
    await store.create(newRun('run_a', 'agent'));
    await worker.start();
    await until(async () => (await store.allActive())[0]?.status === 'running');
    const stop = new StopAll({
      runs: store as never,
      worker,
      ledger,
      graceMs: 100,
      claude: { interruptAll: async () => new Promise<number>(() => undefined) },
      imports: { active: async () => 0, stopAll: async () => Promise.reject(new Error('boom')) },
      embedding: { running: async () => true, cancel: async () => Promise.reject(new Error('down')) },
    });
    const res = await stop.stopAll({ via: 'browser' });
    worker.stop();
    expect(res.stopped).toContainEqual({ kind: 'agent', count: 1 });
    expect(res.failed.map((f) => f.kind).sort()).toEqual(['claude_code', 'embedding', 'import']);
    expect(res.failed.every((f) => f.reason.length > 10)).toBe(true);
  });

  it('holds your automations until Resume, and lists GPU nodes without stopping them', async () => {
    const { store, ledger, worker } = setup({});
    const automations = automationsFake();
    const nodes = vi.fn(async () => [{ id: 'node_1', name: 'rtx', state: 'running' }]);
    const stop = new StopAll({ runs: store as never, worker, ledger, automations, nodes });

    const res = await stop.stopAll({ via: 'browser' });
    expect(res.nodes).toEqual([{ id: 'node_1', name: 'rtx', state: 'running' }]);
    expect(res.stopped).toEqual([]);
    expect(automations.heldByStop).toBe(true);
    expect((await stop.preview()).automations_held).toBe(true);

    await stop.resume();
    expect(automations.heldByStop).toBe(false);
    expect(automations.hold).toHaveBeenLastCalledWith(false);
  });

  it('says so when the Controller cannot be asked, instead of showing an empty list as fact', async () => {
    const { store, worker } = setup({});
    const stop = new StopAll({ runs: store as never, worker, nodes: async () => null });
    const p = await stop.preview();
    expect(p.nodes_known).toBe(false);
    expect(p.nodes).toEqual([]);
  });

  it('a run that finishes on its own as it is pressed is neither stopped nor failed', async () => {
    const { store, ledger, worker } = setup({ agent: { execute: async () => ({ kind: 'done' }) } });
    await store.create(newRun('run_x', 'agent'));
    await worker.start();
    await until(async () => (await store.get('run_x'))?.status === 'succeeded');
    const stop = new StopAll({ runs: store as never, worker, ledger });
    const res = await stop.stopAll({ via: 'browser' });
    worker.stop();
    expect(res).toMatchObject({ stopped: [], failed: [] });
    expect(ledger.stoppedBy.size).toBe(0);
  });
});
