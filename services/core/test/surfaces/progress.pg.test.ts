// biome-ignore-all lint/style/noNonNullAssertion: rows are read after a length check
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: core.surface_progress on Postgres (migration 0109)
 *  Ref      |  roadmap DI1, GU1 · services/core/src/db/migrations/0109_surface_progress.sql
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The progress of a plan is kept in a table of its own:
 *           |  made on first write, written under the row's lock so
 *           |  the run's call and the person's press cannot undo each
 *           |  other, survives a new store over the same database (a
 *           |  restart), and goes with its surface when the thread is
 *           |  purged. A plan service over the real stores moves a
 *           |  step and skips another.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PlanService } from '../../src/surfaces/live/plan';
import { PgProgressStore } from '../../src/surfaces/live/progress';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const SPEC = {
  goal: 'Move the date helpers',
  steps: [
    { id: 's1', title: 'Find every use' },
    { id: 's2', title: 'Move them' },
    { id: 's3', title: 'Update the imports' },
  ],
};

describe.skipIf(!url || !owner)('core.surface_progress on Postgres', () => {
  let sql: Sql;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  const plan = (store: PgSurfaceStore, over: Record<string, unknown> = {}) =>
    store.create({
      workspaceId: ws(),
      threadId: uid('thr'),
      notebookId: null,
      runId: uid('run'),
      callId: 'call_1',
      kind: 'plan',
      spec: SPEC,
      source: 'model',
      private: false,
      tainted: false,
      wait: false,
      deadline: null,
      ...over,
    });

  beforeAll(() => {
    sql = postgres(url as string, { max: 6, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('is made on the first write, and a second store over the same database reads it (a restart)', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const s = await plan(surfaces);
    const a = new PgProgressStore(sql);
    expect(await a.get(s.id)).toBeNull();
    await a.update(s.id, (p) => ({
      ...p,
      steps: { s1: { state: 'doing', by: 'model', at: 'x', files: ['a.ts'] } },
    }));
    const b = new PgProgressStore(sql);
    expect((await b.get(s.id))?.state.steps.s1).toMatchObject({ state: 'doing', files: ['a.ts'] });
    expect((await b.get(s.id))?.rev).toBe(1);
  });

  it('writes under the row’s lock: twelve writers at once lose none', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const s = await plan(surfaces);
    const store = new PgProgressStore(sql);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        store.update(s.id, (p) => ({
          ...p,
          steps: { ...p.steps, [`s${i}`]: { state: 'done', by: 'model', at: 'x', files: [] } },
        })),
      ),
    );
    const got = await store.get(s.id);
    expect(Object.keys(got!.state.steps)).toHaveLength(12);
    expect(got?.rev).toBe(12);
  });

  it('is cleared with its surface when the thread is purged, and nothing else is', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const store = new PgProgressStore(sql);
    const thread = uid('thr');
    const mine = await plan(surfaces, { threadId: thread });
    const other = await plan(surfaces);
    await store.update(mine.id, (p) => p);
    await store.update(other.id, (p) => p);
    await purgeThreads(sql, [thread]);
    expect(await store.get(mine.id)).toBeNull();
    expect(await store.get(other.id)).not.toBeNull();
  });

  it('moves a step and skips another through the real stores, and says what is true after', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const progress = new PgProgressStore(sql);
    const run = uid('run');
    const svc = new PlanService({
      surfaces,
      progress,
      workspaceId: ws(),
      runState: async () => 'live',
      signatures: async () => ({}),
      cancel: async () => undefined,
    });
    const s = await plan(surfaces, { runId: run });
    await svc.created(s);
    const moved = await svc.move(
      { kind: 'plan', spec: { step: 's1', status: 'doing' } },
      { runId: run, scope: { threadId: s.thread_id } },
    );
    expect(moved).toMatchObject({ ok: true, step: 's1', next: 's2' });
    const after = await svc.skip(s.id, 's3');
    expect(after.steps.map((x) => x.state)).toEqual(['doing', 'waiting', 'skipped']);
    const refused = await svc.move(
      { kind: 'plan', spec: { step: 's3', status: 'doing' } },
      { runId: run, scope: { threadId: s.thread_id } },
    );
    expect((refused as { ok: boolean }).ok).toBe(false);
    expect((await svc.live(s)).state).toBe('working');
  });
});
