/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: core.surfaces on a real Postgres
 *  Ref      |  roadmap DI1, GU1 · services/core/src/db/migrations/0103_surfaces.sql
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The migration makes the table; a surface is kept as it
 *           |  was written; a call made again after a restart finds the
 *           |  surface it made; a waiting question is settled once,
 *           |  by whichever of the answer and the clock gets there
 *           |  first; another workspace finds nothing; the thread's
 *           |  purge clears it and nothing else.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const SPEC = {
  ask: 'Which motion for the drawer?',
  options: [
    { id: 'slide', label: 'Slide in' },
    { id: 'fade', label: 'Fade' },
  ],
  default: 'slide',
  wait: true,
};

describe.skipIf(!url || !owner)('core.surfaces on Postgres', () => {
  let sql: Sql;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  const make = (store: PgSurfaceStore, over: Record<string, unknown> = {}) =>
    store.create({
      workspaceId: ws(),
      threadId: uid('thr'),
      notebookId: null,
      runId: uid('run'),
      callId: 'call_1',
      kind: 'choices',
      spec: SPEC,
      source: 'model',
      private: true,
      tainted: false,
      wait: true,
      deadline: new Date(Date.now() + 60_000),
      ...over,
    });

  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps a surface as it was written, waiting, and finds it again', async () => {
    const store = new PgSurfaceStore(sql);
    const made = await make(store);
    expect(made.id).toMatch(/^sf_[a-z0-9]{16}$/);
    expect(made).toMatchObject({
      kind: 'choices',
      status: 'waiting',
      wait: true,
      private: true,
      tainted: false,
    });
    const got = await store.get(made.id, ws());
    expect(got?.spec).toEqual(SPEC);
    expect(got?.deadline).toBeTruthy();
    expect((await store.waiting(made.thread_id as string)).map((s) => s.id)).toEqual([made.id]);
  });

  it('a call made again after a restart finds the surface it made, not a second one', async () => {
    const store = new PgSurfaceStore(sql);
    const run = uid('run');
    const first = await make(store, { runId: run, callId: 'call_9' });
    const again = await make(store, { runId: run, callId: 'call_9' });
    expect(again.id).toBe(first.id);
    expect((await store.forRun(run)).map((s) => s.id)).toEqual([first.id]);
    expect((await store.forCall(run, 'call_9'))?.id).toBe(first.id);
  });

  it('settles a waiting question once: the answer and the clock cannot both win', async () => {
    const store = new PgSurfaceStore(sql);
    const made = await make(store);
    const [a, b] = await Promise.all([
      store.settle(made.id, 'answered', { picked: 'fade' }),
      store.settle(made.id, 'timed_out', null),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const final = await store.get(made.id, ws());
    expect(['answered', 'timed_out']).toContain(final?.status);
    expect(final?.answered_at).toBeTruthy();
    expect(await store.settle(made.id, 'dismissed', null)).toBeNull();
    expect(await store.waiting(made.thread_id as string)).toEqual([]);
  });

  it('does not find a surface from another workspace', async () => {
    const store = new PgSurfaceStore(sql);
    const made = await make(store);
    expect(await store.get(made.id, 'wsp_someone_else')).toBeNull();
  });

  it('is cleared when the thread is purged, and nothing else is', async () => {
    const store = new PgSurfaceStore(sql);
    const thread = uid('thr');
    const mine = await make(store, { threadId: thread, runId: uid('run') });
    const other = await make(store, { runId: uid('run') });
    await purgeThreads(sql, [thread]);
    expect(await store.get(mine.id, ws())).toBeNull();
    expect(await store.get(other.id, ws())).not.toBeNull();
  });
});
