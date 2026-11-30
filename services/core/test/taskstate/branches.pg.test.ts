/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: branches, merge and moves on Postgres
 *  Ref      |  spec RL1 (3.7, HO2b) · services/core/src/taskstate/pg-context.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The SQL that finds a run's base on its own branch path
 *           |  (never a sibling's, never merely the latest run of the
 *           |  thread), the runs on the path to a message for the Task
 *           |  tab, the state a merged thread starts from, and a thread
 *           |  that moves taking its state's privacy with it. Rows
 *           |  written before the new fields still read.
 *           |  Needs CORE_TEST_DATABASE_URL (a throwaway server).
 * ------------------------------------------------------------------
 */
import { TaskState } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { pgContextOf, pgPathSource } from '../../src/taskstate/pg-context';
import { TaskStateService } from '../../src/taskstate/service';
import { PgTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { PgThreadRepo } from '../../src/threads/repo';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('task state branches (postgres)', () => {
  let sql: Sql;
  const ws = owner?.workspaceId as string;
  let log: TaskStateLog;

  beforeAll(() => {
    sql = postgres(url as string, { max: 6, onnotice: () => {} });
    log = new TaskStateLog(new PgTaskBackend(sql, ws));
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  /** u1 a1(r1) u2 a2(r2), and a second answer branch u3 a3(r3) from a1. */
  async function tree(notebook: string | null = null) {
    const t = uid('thr');
    const id = {
      u1: uid('msg'),
      a1: uid('msg'),
      u2: uid('msg'),
      a2: uid('msg'),
      u3: uid('msg'),
      a3: uid('msg'),
      r1: uid('run'),
      r2: uid('run'),
      r3: uid('run'),
    };
    await sql`insert into core.threads (id, workspace_id, notebook_id, title, title_source)
      values (${t}, ${ws}, ${notebook}, 'Pg branch thread', 'user')`;
    const msg = async (m: string, parent: string | null, role: 'user' | 'assistant', run: string | null) =>
      sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, run_id, trace_id)
        values (${m}, ${t}, ${parent}, ${role}, ${sql.json([{ type: 'text', text: 'x' }])}, 'complete', ${run}, 'trace')`;
    await msg(id.u1, null, 'user', null);
    await msg(id.a1, id.u1, 'assistant', id.r1);
    await msg(id.u2, id.a1, 'user', null);
    await msg(id.a2, id.u2, 'assistant', id.r2);
    await msg(id.u3, id.a1, 'user', null);
    await msg(id.a3, id.u3, 'assistant', id.r3);
    for (const [run, m] of [
      [id.r1, id.a1],
      [id.r2, id.a2],
      [id.r3, id.a3],
    ] as const)
      await sql`insert into core.runs (id, kind, thread_id, message_id, status, trace_id)
        values (${run}, 'chat_turn', ${t}, ${m}, 'succeeded', 'trace')`;
    return { t, ...id };
  }

  const service = () => new TaskStateService({ log, contextOf: pgContextOf(sql), paths: pgPathSource(sql) });

  it('starts a run from the nearest run before it on its own path, never a sibling and never just the latest', async () => {
    const x = await tree();
    const ctxOf = pgContextOf(sql);
    // Before any state exists, nothing is a base.
    expect((await ctxOf(x.r2))?.baseRunId).toBeNull();
    await log.append((await ctxOf(x.r1)) as never, {
      kind: 'decision.made',
      payload: { what: 'On r1', why: 'shared' },
    });
    await log.append((await ctxOf(x.r2)) as never, {
      kind: 'decision.made',
      payload: { what: 'On r2', why: 'branch one' },
    });
    // r3 is the newest run of the thread, but its path is a1 then a3: its base is r1, not r2.
    const c3 = await ctxOf(x.r3);
    expect(c3?.baseRunId).toBe(x.r1);
    await log.append(c3 as never, { kind: 'decision.made', payload: { what: 'On r3', why: 'branch two' } });
    expect((await log.get(x.r3))?.state.decisions.map((d) => d.what)).toEqual(['On r1', 'On r3']);
    expect((await log.get(x.r2))?.state.decisions.map((d) => d.what)).toEqual(['On r1', 'On r2']);
    expect((await log.get(x.r2))?.base_run_id).toBe(x.r1);
    expect((await ctxOf(x.r1))?.baseRunId).toBeNull();
  });

  it('finds the runs on the path to a message, nearest first, and each thread’s facts', async () => {
    const x = await tree();
    const paths = pgPathSource(sql);
    expect(await paths.runsOnPath(x.t, x.a2)).toEqual([x.r2, x.r1]);
    expect(await paths.runsOnPath(x.t, x.a3)).toEqual([x.r3, x.r1]);
    expect(await paths.runsOnPath(x.t, x.u2)).toEqual([x.r1]);
    expect(await paths.runsOnPath(x.t, null)).toEqual([]);
    // A message of another thread names no path here.
    expect(await paths.runsOnPath('thr_other', x.a2)).toEqual([]);
    expect(await paths.thread(x.t)).toMatchObject({
      title: 'Pg branch thread',
      notebook_id: null,
      private: false,
    });
    expect(await paths.thread('thr_nope')).toBeNull();
  });

  it('shows each branch its own state through the service', async () => {
    const x = await tree();
    const svc = service();
    const ctxOf = pgContextOf(sql);
    await log.append((await ctxOf(x.r1)) as never, {
      kind: 'goal.set',
      payload: { text: 'Shared goal', source: 'person' },
    });
    await log.append((await ctxOf(x.r2)) as never, { kind: 'next.set', payload: { text: 'Next on one' } });
    await log.append((await ctxOf(x.r3)) as never, { kind: 'next.set', payload: { text: 'Next on two' } });
    expect((await svc.view(x.t, x.a2))?.state?.next).toBe('Next on one');
    expect((await svc.view(x.t, x.a3))?.state?.next).toBe('Next on two');
    expect((await svc.view(x.t, x.a1))?.state?.next).toBeNull();
    // An edit goes to the branch that was shown, and a window on the other branch is not touched.
    const one = await svc.view(x.t, x.a2);
    await svc.edit(
      x.t,
      { run_id: x.r2, rev: one?.rev as number, edits: [{ op: 'next', text: 'Edited' }] },
      x.a2,
    );
    expect((await svc.view(x.t, x.a3))?.state?.next).toBe('Next on two');
    expect((await svc.view(x.t, x.a2))?.state?.next).toBe('Edited');
  });

  it('starts a merged thread from the state its first message points at', async () => {
    const x = await tree();
    const svc = service();
    const ctxOf = pgContextOf(sql);
    await log.append((await ctxOf(x.r2)) as never, {
      kind: 'decision.made',
      payload: { what: 'Carry me', why: 'merged' },
    });
    const merged = uid('thr');
    const root = uid('msg');
    const reply = uid('msg');
    const seeded = `merge_${uid('run')}`;
    await sql`insert into core.threads (id, workspace_id, title, title_source) values (${merged}, ${ws}, 'Merged', 'user')`;
    expect(
      await svc.seedMerged({
        fromThreadId: x.t,
        head: x.a2,
        toThreadId: merged,
        notebookId: null,
        newRunId: seeded,
      }),
    ).toBe(seeded);
    await sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, provenance, trace_id)
      values (${root}, ${merged}, null, 'system', ${sql.json([{ type: 'text', text: 'Merged' }])}, 'complete',
        ${sql.json({ merge: { state_run: seeded } })}, 'trace')`;
    await sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, trace_id)
      values (${reply}, ${merged}, ${root}, 'assistant', ${sql.json([{ type: 'text', text: 'x' }])}, 'complete', 'trace')`;
    expect((await svc.view(merged, reply))?.state?.decisions.map((d) => d.what)).toEqual(['Carry me']);
    // A run in the merged thread builds on it.
    const run = uid('run');
    await sql`insert into core.runs (id, kind, thread_id, message_id, status, trace_id)
      values (${run}, 'chat_turn', ${merged}, ${reply}, 'succeeded', 'trace')`;
    expect((await pgContextOf(sql)(run))?.baseRunId).toBe(seeded);
  });

  it('takes a thread’s state with it when it moves to a private notebook, and back', async () => {
    const nb = uid('ntb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path, settings, private)
      values (${nb}, ${ws}, 'Private nb', ${nb.toLowerCase()}, ${`notebooks/${nb.toLowerCase()}`}, ${sql.json({})}, true)`;
    const x = await tree();
    const ctxOf = pgContextOf(sql);
    await log.append((await ctxOf(x.r1)) as never, {
      kind: 'decision.made',
      payload: { what: 'D', why: 'W' },
    });
    expect((await log.get(x.r1))?.private).toBe(false);
    const repo = new PgThreadRepo(sql);
    await repo.setFields(ws, x.t, { notebook_id: nb });
    const moved = await log.get(x.r1);
    expect(moved).toMatchObject({ private: true, notebook_id: nb });
    const [ev] =
      await sql`select private, notebook_id from core.run_state_events where run_id = ${x.r1} limit 1`;
    expect(ev).toMatchObject({ private: true, notebook_id: nb });
    // The service also reads the thread's own privacy, so a record the move missed never widens.
    expect((await service().view(x.t, x.a1))?.shown).toBe(true);
    await repo.setFields(ws, x.t, { notebook_id: null });
    expect(await log.get(x.r1)).toMatchObject({ private: false, notebook_id: null });
  });

  it('reads a cached row written before the new fields existed', async () => {
    const x = await tree();
    const old = {
      v: 1,
      goal: { text: 'Old goal', source: 'model' },
      plan: [],
      decisions: [],
      files: [],
      notes: [],
      memory_proposals: [],
      sources: [],
      approvals: [],
      items: [],
      next: null,
      steps: [],
      handoff: null,
      resume: null,
      summary_ids: [],
      refreshed_seq: null,
      folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
      last_seq: 1,
    };
    expect(TaskState.safeParse(old).success).toBe(true);
    await sql`insert into core.task_states (run_id, workspace_id, thread_id, state, last_seq, rev)
      values (${x.r1}, ${ws}, ${x.t}, ${sql.json(old)}, 1, 1)`;
    const row = await log.get(x.r1);
    expect(row?.state.goal?.text).toBe('Old goal');
    expect(row?.state.plan_source).toBeNull();
    expect(row?.state.dismissed).toEqual([]);
  });
});
