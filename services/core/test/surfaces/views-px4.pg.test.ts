/**
 * ------------------------------------------------------------------
 *  Title    |  PX4: "the last run" means the last finished run
 *  Ref      |  DI3b runs.timeline
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  "Show me what the last run did, step by step" in a
 *           |  fresh thread was refused twice: the newest run was the
 *           |  run asking, with fewer than three steps. The last run
 *           |  is the newest finished run the person can see (this
 *           |  thread's, else this notebook's, else any), never the
 *           |  run asking; a run of one or two steps is drawn; "no run"
 *           |  says which runs exist; and the call is stored with that
 *           |  run's id, so it draws the same when a newer run exists.
 *  How      |  Real Postgres, fixture runs through the view service
 *           |  and the vet the tool calls, with a model's call.
 * ------------------------------------------------------------------
 */

import { type CheckedSurface, checkSurface } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerBuiltinViews } from '../../src/surfaces/views';
import { ViewRegistry } from '../../src/surfaces/views/registry';
import { ViewService } from '../../src/surfaces/views/service';
import { PgThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { newHeldRuns, wireDi3 } from '../../src/wiring/di3';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');
const NOW = Date.parse('2026-10-12T12:00:00Z');

describe.skipIf(!url || !owner)('PX4: the last run is the last finished run', () => {
  let sql: Sql;
  let ws: string;
  let views: ViewService;
  const scopeOf = (threadId: string | null, runId: string | null, notebookId: string | null = null) => ({
    tz: 'UTC',
    threadId,
    notebookId,
    runId,
  });
  const ids = { t1: uid('thr'), t2: uid('thr'), t3: uid('thr'), t4: uid('thr') };
  const nb = uid('nb');
  const run = (id: string) => `${id}_${ids.t1.slice(-6)}`;

  const ledger = async (
    id: string,
    status: string,
    at: string,
    thread: string,
    notebook: string | null,
    steps: number,
    w = ws,
  ) => {
    await sql`insert into core.runs (id, kind, thread_id, status, trace_id) values (${id}, 'chat_turn', ${thread}, 'succeeded', 't') on conflict do nothing`;
    await sql`insert into core.run_ledger (run_id, workspace_id, kind, trace_id, status, queued_at, thread_id, notebook_id)
              values (${id}, ${w}, 'chat_turn', 't', ${status}, ${at}, ${thread}, ${notebook})`;
    for (let i = 0; i < steps; i++)
      await sql`insert into core.run_steps (id, run_id, seq, kind, idempotency_key, status, started_at, ended_at)
                values (${uid('stp')}, ${id}, ${i}, 'model', ${`k${id}${i}`}, 'succeeded', ${at}, ${at})`;
  };

  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    ws = (owner as { workspaceId: string }).workspaceId;
    const registry = new ViewRegistry({ now: () => NOW });
    registerBuiltinViews(registry);
    views = new ViewService({
      registry,
      sql,
      workspaceId: ws,
      keepsLocal: async () => false,
      now: () => NOW,
    });
    const repo = new PgThreadRepo(sql);
    for (const t of Object.values(ids)) await repo.createThread({ id: t, workspace_id: ws });
    // Thread 1 has a finished run of two steps, then the run that is asking (one step so far).
    await ledger(run('fin1'), 'succeeded', '2026-10-13T10:00:00Z', ids.t1, null, 2);
    await ledger(run('ask1'), 'running', '2026-10-13T10:05:00Z', ids.t1, null, 1);
    // Thread 3 is in a notebook, with a finished run older than thread 1's.
    await ledger(run('nb1'), 'succeeded', '2026-10-13T09:00:00Z', ids.t3, nb, 3);
    // Threads 2 and 4 are fresh: only the run asking, thread 4 in the notebook.
    await ledger(run('ask2'), 'running', '2026-10-13T10:06:00Z', ids.t2, null, 1);
    await ledger(run('ask4'), 'running', '2026-10-13T10:07:00Z', ids.t4, nb, 1);
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const ev = async (s: ReturnType<typeof scopeOf>, params: Record<string, unknown> = {}) => {
    const d = (await views.run('runs.timeline', params, s)).data;
    if (d.shape !== 'events') throw new Error('not events');
    return d;
  };

  it("is this thread's newest finished run, never the run asking (two steps are drawn)", async () => {
    const d = await ev(scopeOf(ids.t1, run('ask1')));
    expect(d.events.map((e) => e.id.split(':')[0])).toEqual([run('fin1'), run('fin1')]);
    expect(d.empty).toBeUndefined();
  });

  it("is the notebook's run in a fresh thread of that notebook, before any other", async () => {
    const d = await ev(scopeOf(ids.t4, run('ask4'), nb));
    expect(new Set(d.events.map((e) => e.id.split(':')[0]))).toEqual(new Set([run('nb1')]));
    expect(d.events).toHaveLength(3);
  });

  it('is any finished run the person can see in a fresh thread with no notebook, never the one asking', async () => {
    const d = await ev(scopeOf(ids.t2, run('ask2')));
    const runIds = new Set(d.events.map((e) => e.id.split(':')[0]));
    expect(runIds.size).toBe(1);
    expect(runIds.has(run('ask2'))).toBe(false);
    // The newest finished run in the workspace is thread 1's.
    expect(runIds.has(run('fin1'))).toBe(true);
  });

  it('says which runs exist when there is no finished run, and when none was ever recorded', async () => {
    const wsRunning = `ws_px4_${uid('w').slice(-6)}`;
    await sql`insert into core.workspaces (id, name, slug) values (${wsRunning}, 'PX4', ${wsRunning}) on conflict do nothing`;
    await ledger(run('only'), 'running', '2026-10-13T11:00:00Z', ids.t2, null, 1, wsRunning);
    const reg = new ViewRegistry({ now: () => NOW });
    registerBuiltinViews(reg);
    const mine = new ViewService({
      registry: reg,
      sql,
      workspaceId: wsRunning,
      keepsLocal: async () => false,
      now: () => NOW,
    });
    const running = (await mine.run('runs.timeline', {}, scopeOf(ids.t2, run('ask2')))).data;
    expect(running.shape === 'events' && running.events).toEqual([]);
    expect(running.shape === 'events' && running.empty).toMatch(/no finished run.*Runs that exist.*only_/s);
    const none = new ViewService({
      registry: reg,
      sql,
      workspaceId: 'ws_px4_nothing',
      keepsLocal: async () => false,
      now: () => NOW,
    });
    const nothing = (await none.run('runs.timeline', {}, scopeOf(null, null))).data;
    expect(nothing.shape === 'events' && nothing.empty).toMatch(/No run has been recorded at all/);
    const named = (await views.run('runs.timeline', { run: 'run_that_is_not_there' }, scopeOf(ids.t1, null)))
      .data;
    expect(named.shape === 'events' && named.empty).toMatch(
      /No run "run_that_is_not_there" is recorded here.*Runs that exist/s,
    );
  });

  it('fixes the call to that run when the tool vets it, so it draws the same once a newer run exists', async () => {
    const checked = checkSurface({ kind: 'timeline', spec: { view: 'runs.timeline' } });
    expect(checked.ok).toBe(true);
    const call = (checked as { call: CheckedSurface }).call;
    const vetted = await views.vet(call, scopeOf(ids.t1, run('ask1')));
    expect(vetted.problems).toEqual([]);
    const pinnedSpec = vetted.call?.spec as { params?: { run?: string } } | undefined;
    expect(pinnedSpec?.params?.run).toBe(run('fin1'));
    // A model that names a run is left as it wrote it.
    const named = checkSurface({
      kind: 'timeline',
      spec: { view: 'runs.timeline', params: { run: run('nb1') } },
    });
    const again = await views.vet((named as { call: CheckedSurface }).call, scopeOf(ids.t1, run('ask1')));
    expect(again.problems).toEqual([]);
    expect(again.call).toBeUndefined();
  });

  it('refuses nothing for one finished run of a single step, and says why for none', async () => {
    const wsOne = `ws_px4_${uid('w').slice(-6)}1`;
    await sql`insert into core.workspaces (id, name, slug) values (${wsOne}, 'PX4 one', ${wsOne}) on conflict do nothing`;
    await ledger(run('solo'), 'succeeded', '2026-10-13T11:30:00Z', ids.t2, null, 1, wsOne);
    const reg = new ViewRegistry({ now: () => NOW });
    registerBuiltinViews(reg);
    const one = new ViewService({
      registry: reg,
      sql,
      workspaceId: wsOne,
      keepsLocal: async () => false,
      now: () => NOW,
    });
    const call = (
      checkSurface({ kind: 'timeline', spec: { view: 'runs.timeline' } }) as { call: CheckedSurface }
    ).call;
    expect((await one.vet(call, scopeOf(ids.t2, run('ask2')))).problems).toEqual([]);
    const empty = new ViewService({
      registry: reg,
      sql,
      workspaceId: 'ws_px4_nothing',
      keepsLocal: async () => false,
      now: () => NOW,
    });
    const refused = await empty.vet(call, scopeOf(null, null));
    expect(refused.problems.map((p) => p.message).join(' ')).toMatch(/No run has been recorded at all/);
  });

  it('through surface_emit as wireDi3 builds it: a fresh thread asking for the last run draws it, fixed to that run', async () => {
    const tools = new ToolRegistry();
    wireDi3(
      sql,
      tools,
      { effective: async () => ({ private: false }) } as never,
      owner as { workspaceId: string },
      { for: () => ({ tier: 'balanced' as const }) },
      { pendingApprovals: async () => [] },
      { resume: async () => true },
      { state: async () => null },
      newHeldRuns(),
      null,
    );
    const tool = tools.get('surface_emit');
    const ctx = (runId: string) => ({
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { threadId: ids.t2, notebookId: null },
      runId,
      callId: `c_${runId}`,
    });
    const out = (await tool?.execute(
      { kind: 'timeline', spec: { view: 'runs.timeline' } },
      ctx(run('ask2')),
    )) as { ok: boolean; surface_id?: string; problems?: { message: string }[] };
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    const [row] = await sql<
      { spec: { params?: { run?: string } } }[]
    >`select spec from core.surfaces where id = ${out.surface_id as string}`;
    // A finished run, never the run asking; stored as that run's id, not as "latest".
    expect(row?.spec.params?.run).toBeTruthy();
    expect(row?.spec.params?.run).not.toBe(run('ask2'));
    expect(row?.spec.params?.run).not.toBe('latest');
  });
});
