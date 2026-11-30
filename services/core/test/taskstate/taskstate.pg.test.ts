/**
 * ------------------------------------------------------------------
 *  Title    |  Task state on Postgres
 *  Ref      |  spec RL1 (HO2a) · migration 0064
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The tests that need the real tables: the cache equals
 *           |  a rebuild, two writers at once never share a seq, a
 *           |  crash between start and settle leaves "may have run",
 *           |  a thread purge and a notebook purge leave no row
 *           |  (no content copies), and a second window is refused.
 *           |  Needs CORE_TEST_DATABASE_URL (a throwaway server).
 * ------------------------------------------------------------------
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { purgeNotebook } from '../../src/notebooks/purge-plan';
import { TaskRecorder } from '../../src/taskstate/recorder';
import { PgTaskBackend, type RunStateContext, TaskStateLog } from '../../src/taskstate/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('task state (postgres)', () => {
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

  const ctx = (over: Partial<RunStateContext> = {}): RunStateContext => ({
    runId: uid('run'),
    threadId: uid('thr'),
    notebookId: null,
    private: false,
    baseRunId: null,
    title: 'Pg thread',
    ...over,
  });
  const count = async (table: string, col: string, id: string) => {
    const [r] = await sql.unsafe(`select count(*)::int as n from core.${table} where ${col} = $1`, [id]);
    return (r as unknown as { n: number }).n;
  };

  it('keeps the cache equal to a rebuild, with the title as the first goal', async () => {
    const c = ctx();
    await log.append(c, { kind: 'decision.made', payload: { what: 'Use Hono', why: 'Already used' } });
    await log.append(c, {
      kind: 'file.touched',
      payload: {
        path: 'src/a.ts',
        hash_before: 'sha256:aaaaaa',
        hash_after: 'sha256:bbbbbb',
        status: 'applied',
        call_id: null,
      },
    });
    const row = await log.get(c.runId);
    expect(row?.rev).toBe(2);
    expect(row?.state.goal).toEqual({ text: 'Pg thread', source: 'title' });
    expect(await log.rebuild(c.runId)).toEqual(row?.state);
    expect((await log.events(c.runId)).map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('gives two writers at once different seqs and loses neither', async () => {
    const c = ctx({ title: '' });
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        log.append(c, { kind: 'decision.made', payload: { what: `d${i}`, why: 'parallel' } }),
      ),
    );
    const events = await log.events(c.runId);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await log.get(c.runId))?.state.decisions).toHaveLength(8);
  });

  it('write-ahead: a crash after the starting mark leaves the step as may have run', async () => {
    const c = ctx();
    const rec = new TaskRecorder(log, async () => c);
    await expect(
      rec.step(c.runId, { step: 1, key: `${c.runId}:1`, tool: 'write_file' }, async () => {
        // The durable mark is already in the table when the effect starts.
        expect(await count('run_state_events', 'run_id', c.runId)).toBeGreaterThan(0);
        throw Object.assign(new Error('killed'), { crash: true });
      }),
    ).rejects.toThrow('killed');
    // That path settles as failed; a real kill never reaches it. Remove the settle to model the kill.
    await sql`delete from core.run_state_events where run_id = ${c.runId} and kind = 'step.settled'`;
    const fresh = new TaskStateLog(new PgTaskBackend(sql, ws));
    const rebuilt = await fresh.rebuild(c.runId);
    expect(rebuilt.steps.filter((s) => s.state === 'open').map((s) => s.key)).toEqual([`${c.runId}:1`]);
    const events = await fresh.events(c.runId);
    expect(events.some((e) => e.body.kind === 'step.starting')).toBe(true);
    expect(events.some((e) => e.body.kind === 'step.settled')).toBe(false);
  });

  it('refuses a second window with the current state', async () => {
    const c = ctx();
    const first = await log.append(c, { kind: 'next.set', payload: { text: 'one' } });
    await log.append(c, { kind: 'next.set', payload: { text: 'two' } });
    await expect(
      log.append(c, { kind: 'next.set', payload: { text: 'mine' }, expectedRev: first.rev }),
    ).rejects.toMatchObject({ code: 'task_state.changed_since' });
  });

  it('no-content-copies: a thread purge leaves no row in either table, and other threads keep theirs', async () => {
    const keep = ctx();
    const gone = ctx();
    for (const c of [keep, gone]) {
      await sql`insert into core.threads (id, workspace_id, title) values (${c.threadId}, ${ws}, 'T')`;
      await log.append(c, { kind: 'decision.made', payload: { what: 'private thing', why: 'because' } });
    }
    await sql.begin(async (tx) => {
      await purgeThreads(tx as unknown as Sql, [gone.threadId]);
    });
    expect(await count('run_state_events', 'thread_id', gone.threadId)).toBe(0);
    expect(await count('task_states', 'thread_id', gone.threadId)).toBe(0);
    expect(await count('run_state_events', 'thread_id', keep.threadId)).toBeGreaterThan(0);
    expect(await log.get(gone.runId)).toBeNull();
  });

  it('a notebook purge deletes the notebook’s rows', async () => {
    const nb = uid('ntb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path, settings)
      values (${nb}, ${ws}, 'HO2 nb', ${nb.toLowerCase()}, ${`notebooks/${nb.toLowerCase()}`}, ${sql.json({ ancile: { instructions: '', persona: '' } })})`;
    const c = ctx({ notebookId: nb });
    await log.append(c, { kind: 'next.set', payload: { text: 'x' } });
    await sql.begin(async (tx) => {
      await purgeNotebook(tx as unknown as Sql, nb);
    });
    expect(await count('run_state_events', 'notebook_id', nb)).toBe(0);
    expect(await count('task_states', 'notebook_id', nb)).toBe(0);
  });
});
