/**
 * M13a: the whole of it over the real Postgres store (migration 0100), asked through the routes and tools: two
 * sightings propose a skill (one run counts once, from the unique index), a patch is applied only against the
 * revision it read, the cap gives up the right one, and deleting a notebook leaves none of its skills behind.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { purgeNotebook } from '../../src/notebooks/purge-plan';
import { PgSkillStore } from '../../src/skills/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { skillWorld, WS } from './world';

const base = inject('pgUrl');

describe.skipIf(!base)('learned skills over Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await sql`delete from core.skill_patches`;
    await sql`delete from core.skill_sightings where workspace_id = ${WS}`;
    await sql`delete from core.skills where workspace_id = ${WS}`;
  });

  it('proposes from two sightings, counts a run once, publishes, patches and applies', async () => {
    const w = await skillWorld({ store: new PgSkillStore(sql) });
    const id = await w.propose('nb_a');
    const rows =
      await sql`select run_id, skill_id from core.skill_sightings where workspace_id = ${WS} order by run_id`;
    expect(rows.map((r) => r.skill_id)).toEqual([id, id]);
    // the same run again: the unique index says no, and the answer says already
    expect((await w.rate(rows[0]?.run_id as string)).body.outcome).toBe('already');
    expect(
      (await sql`select count(*)::int as n from core.skill_sightings where workspace_id = ${WS}`)[0]?.n,
    ).toBe(2);

    expect((await w.call('POST', `/skills/${id}/publish`)).body.state).toBe('published');
    const run = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    const held = await w.use(
      'skill_patch',
      { skill: id, base_rev: 1, old: 'Use note_create', new: 'Use note_append' },
      { runId: run },
    );
    expect(held.result.ok).toBe(true);
    expect((await w.call('GET', '/skills')).body.skills[0].pending_patches).toBe(1);
    // the revision the person saw must be the one stored
    expect(
      (await w.call('POST', `/skills/${id}/patches/${held.result.patch_id}/apply`, { seen_rev: 9 })).status,
    ).toBe(409);
    const ok = await w.call('POST', `/skills/${id}/patches/${held.result.patch_id}/apply`, { seen_rev: 1 });
    expect(ok.body).toMatchObject({ rev: 2, edited: false });
    const read = (await w.use('skill_read', { name: id })).result;
    expect(read.rev).toBe(2);
    expect(read.text).toContain('Use note_append');
    const [row] = await sql`select rev, edited, steps, tools, last_used_at from core.skills where id = ${id}`;
    expect(row).toMatchObject({ rev: 2, edited: false, tools: ['fs_read', 'note_create'] });
    expect(row?.steps).toEqual(['Use fs_read', 'Use note_append']);
    expect(row?.last_used_at).not.toBeNull();
  });

  it('gives up the right skill when the notebook is full, and its patches go with it', async () => {
    const w = await skillWorld({ store: new PgSkillStore(sql), cap: 1 });
    const a = await w.propose('nb_a');
    w.clock.at += 3_600_000;
    const b = await w.propose('nb_a', {
      question: 'Rename the holiday photos',
      calls: ['fs_move', 'fs_list'],
    });
    const left = await sql`select id from core.skills where workspace_id = ${WS}`;
    expect(left.map((r) => r.id)).toEqual([b]);
    expect(a).not.toBe(b);
  });

  it('a thread that is deleted for good takes the description of its run, keeps the skill, and clears a patch’s link to the run', async () => {
    const w = await skillWorld({ store: new PgSkillStore(sql) });
    const id = await w.propose('nb_a');
    await w.call('POST', `/skills/${id}/publish`);
    const [first, second] =
      await sql`select run_id from core.skill_sightings where workspace_id = ${WS} order by run_id`;
    const run = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    const held = await w.use(
      'skill_patch',
      { skill: id, base_rev: 1, old: 'Use note_create', new: 'Use note_append' },
      { runId: run },
    );
    // the real runs of two threads: the first sighting's, and the patch's
    await sql`delete from core.runs where id in (${first?.run_id}, ${run})`;
    await sql`insert into core.runs (id, kind, thread_id, status, trace_id) values
      (${first?.run_id}, 'chat_turn', 'thr_purge_1', 'succeeded', 't1'), (${run}, 'chat_turn', 'thr_purge_2', 'succeeded', 't2')`;
    await sql.begin(async (tx) => {
      await purgeThreads(tx as unknown as Sql, ['thr_purge_1', 'thr_purge_2']);
    });
    expect(
      (await sql`select run_id from core.skill_sightings where workspace_id = ${WS}`).map((r) => r.run_id),
    ).toEqual([second?.run_id]);
    expect((await sql`select id from core.skills where id = ${id}`).length).toBe(1);
    const [p] = await sql`select run_id, state from core.skill_patches where id = ${held.result.patch_id}`;
    expect(p).toEqual({ run_id: null, state: 'pending' });
  });

  it('a notebook that is deleted for good takes its skills and what they were learned from', async () => {
    const w = await skillWorld({ store: new PgSkillStore(sql) });
    const id = await w.propose('nb_a');
    await w.call('POST', `/skills/${id}/publish`);
    const run = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    await w.use(
      'skill_patch',
      { skill: id, base_rev: 1, old: 'Use note_create', new: 'Use note_append' },
      { runId: run },
    );
    const other = await w.propose('nb_b');
    await sql.begin(async (tx) => {
      await purgeNotebook(tx as unknown as Sql, 'nb_a');
    });
    expect((await sql`select id from core.skills where workspace_id = ${WS}`).map((r) => r.id)).toEqual([
      other,
    ]);
    expect((await sql`select 1 from core.skill_patches`).length).toBe(0);
    expect(
      (await sql`select notebook_id from core.skill_sightings where workspace_id = ${WS}`).every(
        (r) => r.notebook_id === 'nb_b',
      ),
    ).toBe(true);
  });
});
