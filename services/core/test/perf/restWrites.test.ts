/**
 * ------------------------------------------------------------------
 *  Title    |  No writes at rest
 *  Ref      |  EF1 §1 (Reads and writes: no writes at rest), §6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core's two housekeeping loops used to send an UPDATE
 *           |  to the database every few seconds even when there was
 *           |  nothing to change: the run worker's claim (every
 *           |  second) and the approvals reconciler's expiry (every
 *           |  five). An UPDATE that finds no row is still a write
 *           |  statement. Both now look first with a read.
 *  How      |  The real run store and permission store on the
 *           |  throwaway Postgres, with a client that counts the
 *           |  statements it sends; the worker on the in-memory store
 *           |  with the claim watched.
 * ------------------------------------------------------------------
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgPermissionStore } from '../../src/permissions/store';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore, PgRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';
import { type CountingSql, countingSql } from '../support/queryCount';

const WRITE = /^\s*(insert|update|delete|merge|copy)\b/i;

describe('the run worker with nothing queued', () => {
  const idleFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function watched() {
    const store = new MemoryRunStore();
    const seen = { hasQueued: 0, claimMany: 0 };
    const spy = Object.create(store) as MemoryRunStore;
    spy.hasQueued = async () => {
      seen.hasQueued++;
      return store.hasQueued();
    };
    spy.claimMany = async (...args: Parameters<MemoryRunStore['claimMany']>) => {
      seen.claimMany++;
      return store.claimMany(...args);
    };
    const worker = new RunWorker({
      store: spy,
      events: new MemoryRunEventLog(),
      handlers: {},
      pollMs: 10,
      sweepMs: 60_000,
    });
    return { store, worker, seen };
  }

  it('looks with a read each time it wakes and never sends a claim', async () => {
    const { worker, seen } = watched();
    await worker.start();
    await idleFor(120);
    worker.stop();
    expect(seen.hasQueued).toBeGreaterThan(3);
    expect(seen.claimMany).toBe(0);
  });

  it('still takes a run the moment one is queued', async () => {
    const { store, worker, seen } = watched();
    await worker.start();
    await store.create({
      id: 'run_1',
      kind: 'chat_turn',
      traceId: '1'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    worker.kick();
    await idleFor(60);
    worker.stop();
    expect(seen.claimMany).toBeGreaterThanOrEqual(1);
    expect((await store.get('run_1'))?.status).not.toBe('queued');
  });
});

const pgUrl = inject('pgUrl');

describe.skipIf(!pgUrl)('on Postgres', () => {
  let db: CountingSql;
  beforeAll(() => {
    db = countingSql(pgUrl as string);
  });
  afterAll(async () => {
    await db.end();
  });

  const written = <T>(fn: () => Promise<T>) => db.measure(fn).then((run) => ({ run, ...run }));

  it('asking whether a run is queued is a read', async () => {
    const runs = new PgRunStore(db.sql);
    await runs.hasQueued();
    const m = await db.measure(() => runs.hasQueued());
    expect(m.statements).toBe(1);
    expect(m.repeated?.query).not.toMatch(WRITE);
    expect(m.repeated?.query).toMatch(/^select/i);
  });

  it('knows a queued run from none', async () => {
    const runs = new PgRunStore(db.sql);
    const made = await runs.create({
      id: `run_Q${Date.now().toString(36)}`,
      kind: 'chat_turn',
      traceId: '2'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    try {
      expect(await runs.hasQueued()).toBe(true);
    } finally {
      // Other tests share this database: leave no queued run for their workers to find.
      await runs.save({ ...made, status: 'cancelled' }, { status: 'queued' });
    }
  });

  it('expiring approvals that are not due sends no write', async () => {
    const permissions = new PgPermissionStore(db.sql);
    await permissions.expireDue(new Date(0));
    const m = await written(() => permissions.expireDue(new Date(0)));
    expect(m.run.value).toEqual([]);
    expect(m.statements).toBe(1);
    expect(m.repeated?.query).not.toMatch(WRITE);
    expect(m.repeated?.query).toMatch(/^select/i);
  });
});
