/**
 * ------------------------------------------------------------------
 *  Title    |  DI3f: core.surface_effects on a real Postgres
 *  Ref      |  roadmap DI1, GU1 · services/core/src/db/migrations/0110_surface_effects.sql
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The migration makes the table; of two presses at once
 *           |  exactly one is let through; a finished press stays
 *           |  finished across a reload; a press that failed leaves no
 *           |  claim behind; a Not now or an Undo lets a new press in;
 *           |  the effect goes with its surface when the thread is
 *           |  purged; and wireDi3f reads a notebook and the usage from
 *           |  the real tables for the card.
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { SurfaceService } from '../../src/surfaces/ask';
import { PgEffectStore } from '../../src/surfaces/lasting/store';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { wireDi3f } from '../../src/wiring/di3f';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('core.surface_effects on Postgres', () => {
  let sql: Sql;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  const surfaces = () => new PgSurfaceStore(sql);
  const make = (over: Record<string, unknown> = {}) =>
    surfaces().create({
      workspaceId: ws(),
      threadId: uid('thr'),
      notebookId: null,
      runId: uid('run'),
      callId: 'call_1',
      kind: 'schedule',
      spec: { request: 'Summarise what changed in my repos last week', when: 'every Monday at 9 am' },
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

  it('lets exactly one of several presses at once through', async () => {
    const effects = new PgEffectStore(sql);
    const s = await make();
    const won = await Promise.all(Array.from({ length: 6 }, () => effects.claim(s.id, ws(), 'schedule')));
    expect(won.filter(Boolean)).toHaveLength(1);
    expect(await effects.get(s.id)).toMatchObject({ state: 'working', kind: 'schedule' });
  });

  it('keeps a finished press finished, and does not let a second one in', async () => {
    const effects = new PgEffectStore(sql);
    const s = await make();
    expect(await effects.claim(s.id, ws(), 'schedule')).toBe(true);
    const done = await effects.put(s.id, 'done', 'aut_1', { title: 'Weekly repo summary' });
    expect(done).toMatchObject({ state: 'done', ref: 'aut_1', detail: { title: 'Weekly repo summary' } });
    expect(await effects.get(s.id)).toMatchObject({ state: 'done', ref: 'aut_1' });
    expect(await effects.claim(s.id, ws(), 'schedule')).toBe(false);
  });

  it('lets a new press in after Undo or Not now, and after a press that failed', async () => {
    const effects = new PgEffectStore(sql);
    const s = await make();
    await effects.claim(s.id, ws(), 'schedule');
    await effects.release(s.id);
    expect(await effects.get(s.id)).toBeNull();
    expect(await effects.claim(s.id, ws(), 'schedule')).toBe(true);
    await effects.put(s.id, 'done', 'aut_2', {});
    await effects.put(s.id, 'undone', 'aut_2', {});
    expect(await effects.claim(s.id, ws(), 'schedule')).toBe(true);
    await effects.put(s.id, 'declined', null, {});
    expect(await effects.claim(s.id, ws(), 'schedule')).toBe(true);
  });

  it('release never drops a finished press', async () => {
    const effects = new PgEffectStore(sql);
    const s = await make();
    await effects.claim(s.id, ws(), 'schedule');
    await effects.put(s.id, 'done', 'aut_3', {});
    await effects.release(s.id);
    expect(await effects.get(s.id)).toMatchObject({ state: 'done' });
  });

  it('records a Not now made before any press, from the surface it belongs to', async () => {
    const effects = new PgEffectStore(sql);
    const s = await make({ kind: 'memory', spec: { line: 'Uses pnpm, not npm', scope: 'everywhere' } });
    expect(await effects.put(s.id, 'declined', null, {})).toMatchObject({
      state: 'declined',
      kind: 'memory',
    });
    await expect(effects.put('sf_doesnotexist0000', 'declined', null, {})).rejects.toThrow();
  });

  it('goes with its surface when the thread is purged, and nothing else does', async () => {
    const effects = new PgEffectStore(sql);
    const thread = uid('thr');
    const mine = await make({ threadId: thread });
    const other = await make();
    await effects.claim(mine.id, ws(), 'schedule');
    await effects.claim(other.id, ws(), 'schedule');
    await purgeThreads(sql, [thread]);
    expect(await effects.get(mine.id)).toBeNull();
    expect(await effects.get(other.id)).not.toBeNull();
  });

  it('wireDi3f reads the notebook and the usage from the real tables for the card', async () => {
    const nb = uid('nb');
    await sql`
      insert into core.notebooks (id, workspace_id, title, slug, memory_path)
      values (${nb}, ${ws()}, ${'Pumps'}, ${`pumps-${nb.slice(-6).toLowerCase()}`}, ${'PROJECTS/pumps.md'})`;
    const service = new SurfaceService({
      store: surfaces(),
      workspaceId: ws(),
      keepsLocal: async () => false,
      tier: async () => 'balanced',
      tainted: async () => false,
      openApproval: async () => false,
      resume: async () => true,
    });
    const s = await make({ notebookId: nb });
    const app = new Hono();
    app.onError(errorHandler);
    app.route('/', wireDi3f(sql, service));
    const res = await app.request(`/surfaces/${s.id}/lasting`);
    expect(res.status).toBe(200);
    const card = (await res.json()) as {
      kind: string;
      state: string;
      notebook: { id: string } | null;
      cost: { usd: number | null };
    };
    expect(card).toMatchObject({ kind: 'schedule', state: 'ready', notebook: { id: nb } });
    // The usage source ran over the real tables: no answers in a fresh database, so no figure to go on.
    expect(card.cost.usd).toBeNull();
  });
});
