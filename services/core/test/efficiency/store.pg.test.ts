/**
 * RF1a on Postgres: migration 0075 applies; the evidence fold counts each prompt once, threads distinctly and
 * never past a use; the lean state round-trips; the signal kinds the layer writes are accepted; the value map's
 * query reads answers, kept or asked again, and leaves out the live tests' notebook.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgFactStore } from '../../src/efficiency/fact-ledger';
import { commandFact, observe } from '../../src/efficiency/facts';
import { emptyLean } from '../../src/efficiency/lean';
import { PgLeanStore } from '../../src/efficiency/store';
import { answerRows } from '../../src/efficiency/value-map';
import { SignalService } from '../../src/signals/service';
import { PgSignalStore } from '../../src/signals/store';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url)('the efficiency layer on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('folds evidence: one prompt counts once, threads are distinct, a use is for good', async () => {
    const s = new PgLeanStore(sql);
    await s.fold('nbk_pg', { threadId: 'thr_1', offered: ['web_search', 'fs_read'], used: ['fs_read'] });
    await s.fold('nbk_pg', { threadId: 'thr_1', offered: ['web_search', 'fs_read'], used: [] });
    await s.fold('nbk_pg', { threadId: 'thr_2', offered: ['web_search'], used: [] });
    const ev = await s.evidence('nbk_pg');
    expect(ev.get('web_search')).toMatchObject({ prompts: 3, threads: ['thr_1', 'thr_2'], used: false });
    expect(ev.get('fs_read')).toMatchObject({ prompts: 0, used: true });
  });

  it('RF1b: keeps a project fact whole, one row per fact, and finds it again', async () => {
    const s = new PgFactStore(sql);
    const d = observe(commandFact('pnpm test'), { thread: 'thr_1', verdict: 'held' });
    await s.save('nbk_pg', d);
    await s.save('nbk_pg', observe(d, { thread: 'thr_2', verdict: 'held' }));
    expect(await s.all('nbk_pg')).toHaveLength(1);
    expect(Object.keys((await s.get('nbk_pg', d.key))?.threads ?? {})).toEqual(['thr_1', 'thr_2']);
    expect(await s.get('nbk_other', d.key)).toBeNull();
  });

  it('keeps the lean state whole, Undo included', async () => {
    const s = new PgLeanStore(sql);
    expect(await s.state('nbk_none')).toEqual(emptyLean());
    const st = {
      ...emptyLean(),
      left_out: ['web_search'],
      proposed: ['image_generate'],
      kept: ['http_request'],
      undo: { left_out: [], pending: ['web_search'] },
      applied_at: new Date(1_000).toISOString(),
      last_active_at: new Date(2_000).toISOString(),
    };
    await s.save('nbk_pg', st);
    expect(await s.state('nbk_pg')).toEqual(st);
    await s.save('nbk_pg', { ...st, undo: null });
    expect((await s.state('nbk_pg')).undo).toBeNull();
  });

  it('accepts the three new signal kinds', async () => {
    const a = new SignalService({ store: new PgSignalStore(sql), flushMs: 0 });
    a.count({ subject_kind: 'model', subject: 'pg/stuck', task: 'chat.default', signal: 'stuck' });
    a.count({ subject_kind: 'model', subject: 'pg/stuck', task: 'chat.default', signal: 'spared' });
    a.count({
      subject_kind: 'tool',
      subject: 'web_search',
      task: 'chat.default',
      signal: 'tokens_saved',
      value: 120,
    });
    await a.flush();
    const rows = await sql<{ signal: string }[]>`
      select signal from core.signals where subject in ('pg/stuck', 'web_search') and task = 'chat.default' order by signal`;
    expect(rows.map((r) => r.signal)).toEqual(['spared', 'stuck', 'tokens_saved']);
    await expect(
      sql`insert into core.signals (scope, subject_kind, subject, task, signal) values ('global', 'model', 'x', 'utility', 'chatter')`,
    ).rejects.toThrow();
  });

  it('reads answers for the value map: kept, asked again, and the live tests left out', async () => {
    const ws = owner?.workspaceId as string;
    await sql`insert into core.notebooks (id, workspace_id, slug, title, memory_path) values
      ('nbk_vm', ${ws}, 'vm', 'Work', 'PROJECTS/vm.md'),
      ('nbk_live', ${ws}, 'live-vm', 'Live tests (safe to delete)', 'PROJECTS/live-vm.md')
      on conflict do nothing`;
    await sql`insert into core.threads (id, workspace_id, notebook_id) values
      ('thr_vm', ${ws}, 'nbk_vm'), ('thr_live', ${ws}, 'nbk_live') on conflict do nothing`;
    const usage = (cost: number) =>
      sql.json({ input_tokens: 1000, output_tokens: 200, cached_tokens: 500, cost_usd: cost, ms: 4000 });
    await sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, trace_id) values
      ('msg_q1', 'thr_vm', null, 'user', '[]', 'complete', 't'),
      ('msg_ql', 'thr_live', null, 'user', '[]', 'complete', 't')`;
    await sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, trace_id, model_id, usage, provenance, created_at) values
      ('msg_a1', 'thr_vm', 'msg_q1', 'assistant', '[]', 'complete', 't', 'fake/a', ${usage(0.2)}, ${sql.json({ effort: { level: 'low', from: 'thread' } })}, now() - interval '2 minutes'),
      ('msg_a2', 'thr_vm', 'msg_q1', 'assistant', '[]', 'complete', 't', 'fake/a', ${usage(0.3)}, '{}', now() - interval '1 minute'),
      ('msg_al', 'thr_live', 'msg_ql', 'assistant', '[]', 'complete', 't', 'fake/a', ${usage(9)}, '{}', now())`;
    const rows = await answerRows({ sql, workspaceId: ws, privateOf: async () => new Set(['nbk_vm']) });
    const mine = rows.filter((r) => r.model_id === 'fake/a');
    expect(mine).toHaveLength(3);
    const first = mine.find((r) => r.cost_usd === 0.2);
    expect(first).toMatchObject({ effort: 'low', kept: false, excluded: false, private: true, ms: 4000 });
    expect(mine.find((r) => r.cost_usd === 0.3)).toMatchObject({ kept: true, effort: null });
    expect(mine.find((r) => r.cost_usd === 9)?.excluded).toBe(true);
  });
});
