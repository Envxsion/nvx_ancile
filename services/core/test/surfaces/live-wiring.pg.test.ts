/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: wireDi3e over a real Postgres
 *  Ref      |  roadmap DI1, GU1 · services/core/src/wiring/di3e.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The one function wireDi3 calls builds what the two live
 *           |  kinds need over the real tables: the surface store, the
 *           |  progress table (migration 0109), the task state's own
 *           |  log and its context (a real thread and run). A plan
 *           |  stored writes the plan lines and the first step into
 *           |  the run's task state, a step moved writes the next
 *           |  step, and the live routes answer from the same rows.
 *           |  (A skip is proved over the same log in
 *           |  live-taskstate.test.ts.)
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { PgTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { wireDi3e } from '../../src/wiring/di3e';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('wireDi3e over a real Postgres', () => {
  let sql: Sql;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  beforeAll(() => {
    sql = postgres(url as string, { max: 6, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  /** A thread with one run, as the conductor leaves them. */
  async function run() {
    const t = uid('thr');
    const r = uid('run');
    const m = uid('msg');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title, title_source)
      values (${t}, ${ws()}, null, 'Dates', 'user')`;
    await sql`insert into core.messages (id, thread_id, parent_id, role, parts, status, run_id, trace_id)
      values (${m}, ${t}, null, 'assistant', ${sql.json([{ type: 'text', text: 'x' }])}, 'complete', ${r}, 'trace')`;
    await sql`insert into core.runs (id, kind, thread_id, message_id, status, trace_id)
      values (${r}, 'chat_turn', ${t}, ${m}, 'running', 'trace')`;
    return { t, r };
  }

  const SPEC = {
    goal: 'Move the date helpers',
    steps: [
      { id: 's1', title: 'Find every use' },
      { id: 's2', title: 'Write the new module' },
      { id: 's3', title: 'Update the imports' },
    ],
  };

  it('writes the plan lines and the next step into the run’s task state and follows a step; the routes read the same rows', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const wired = wireDi3e({ sql, owner: { workspaceId: ws() }, surfaces, cancel: async () => undefined });
    const { t, r } = await run();
    const row = await surfaces.create({
      workspaceId: ws(),
      threadId: t,
      notebookId: null,
      runId: r,
      callId: 'call_1',
      kind: 'plan',
      spec: SPEC,
      source: 'model',
      private: false,
      tainted: false,
      wait: false,
      deadline: null,
    });
    const note = await wired.hooks.stored(row, { runId: r, callId: 'call_1', scope: { threadId: t } });
    expect(note).toMatch(/The plan is s1, s2, s3\./);
    const log = new TaskStateLog(new PgTaskBackend(sql, ws()));
    expect((await log.get(r))?.state).toMatchObject({
      plan: ['Find every use', 'Write the new module', 'Update the imports'],
      plan_source: 'model',
      next: 'Find every use',
    });

    // The model moves a step through the hook the tool calls.
    const moved = await wired.hooks.before(
      { kind: 'plan', spec: { step: 's2', status: 'doing' } },
      { runId: r, callId: 'call_2', scope: { threadId: t } },
    );
    expect(moved).toMatchObject({ ok: true, step: 's2', status: 'doing', next: 's3' });
    expect((await log.get(r))?.state.next).toBe('Write the new module');

    // The routes read the same rows: the person skips the last step, as theirs.
    const live = (await (await wired.routes.request(`/surfaces/${row.id}/live`)).json()) as {
      live: { state: string; steps: { state: string }[]; can_skip: string[] };
    };
    expect(live.live.steps.map((s) => s.state)).toEqual(['waiting', 'doing', 'waiting']);
  });

  it('keeps the plan of a thread that does not exist as no task state at all, and does not fail the tool', async () => {
    const surfaces = new PgSurfaceStore(sql);
    const wired = wireDi3e({ sql, owner: { workspaceId: ws() }, surfaces });
    const row = await surfaces.create({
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
    });
    await expect(wired.hooks.stored(row, {})).resolves.toMatch(/The plan is s1/);
  });
});
