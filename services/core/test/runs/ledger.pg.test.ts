/**
 * ------------------------------------------------------------------
 *  Title    |  The run ledger on Postgres
 *  Ref      |  spec RL1 (RL1a) · services/core/src/runs/ledger.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The tests that can fail: the ledger adds up to what
 *           |  Usage counts (no double count), a purge leaves no row
 *           |  and moves no total, the sweeper settles what a crash
 *           |  left open, the backfill says "not recorded", a ledger
 *           |  fault never blocks a run, and GET /runs filters and
 *           |  pages. Needs CORE_TEST_DATABASE_URL (a throwaway server).
 * ------------------------------------------------------------------
 */
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { PgRunLedger } from '../../src/runs/ledger';
import { runLedgerRoutes } from '../../src/runs/routes';
import { PgRunStore } from '../../src/runs/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { PgUsageSource } from '../../src/usage/report';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('the run ledger (postgres)', () => {
  let sql: Sql;
  const ws = owner?.workspaceId as string;
  const moved: { run: string; status: string; kind: string }[] = [];
  let ledger: PgRunLedger;
  let store: PgRunStore;

  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    ledger = new PgRunLedger(sql, ws, { onChanged: (c) => moved.push(c) });
    store = new PgRunStore(sql, ledger);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const slug = (id: string) => id.toLowerCase();
  async function notebook(title = 'Ledger notebook') {
    const id = uid('ntb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path, settings)
      values (${id}, ${ws}, ${title}, ${slug(id)}, ${`notebooks/${slug(id)}`}, ${sql.json({ ancile: { instructions: '', persona: '' } })})`;
    return id;
  }
  async function thread(notebookId: string | null) {
    const id = uid('thr');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title) values (${id}, ${ws}, ${notebookId}, 'T')`;
    return id;
  }
  const newRun = (threadId: string | null, kind: 'chat_turn' | 'agent' | 'claude_code' = 'chat_turn') => ({
    id: uid('run'),
    kind,
    traceId: 't'.repeat(32),
    threadId,
    messageId: null,
    checkpoint: { v: 1 },
  });
  async function answer(
    threadId: string,
    runId: string,
    modelId: string,
    usage: Record<string, unknown>,
    over: { provenance?: Record<string, unknown> } = {},
  ) {
    await sql`insert into core.messages (id, thread_id, role, parts, status, usage, run_id, trace_id, model_id, provenance)
      values (${uid('msg')}, ${threadId}, 'assistant', ${sql.json([{ type: 'text', text: 'private words' }])}, 'complete',
        ${sql.json(usage as never)}, ${runId}, ${'t'.repeat(32)}, ${modelId}, ${sql.json((over.provenance ?? {}) as never)})`;
  }
  async function call(runId: string, modelId: string, cost: number, purpose = 'factcheck') {
    await sql`insert into core.model_calls (workspace_id, purpose, engine, model_id, provider, input_tokens, cached_tokens, output_tokens, cost_usd, run_id)
      values (${ws}, ${purpose}, 'gateway', ${modelId}, 'openai', 100, 0, 10, ${cost}, ${runId})`;
  }
  async function cacheRow(
    runId: string,
    modelId: string,
    over: { cost?: number; reason?: string | null } = {},
  ) {
    await sql`insert into core.cache_ledger (workspace_id, started_at, line, purpose, run_id, model_id, provider, outcome, reason, hit_tokens, miss_tokens, write_tokens, cost_usd, cost_if_cold_usd, saved)
      values (${ws}, now(), ${uid('line')}, 'chat', ${runId}, ${modelId}, 'anthropic', 'partial', ${over.reason ?? 'ttl_expired'}, 700, 300, 0, ${over.cost ?? 0.5}, 0.9, ${sql.json({ read_once: 40 } as never)})`;
  }
  const usageOf = (model: string, over: Record<string, unknown> = {}) => ({
    input_tokens: 1000,
    output_tokens: 200,
    cached_tokens: 400,
    cache_write_tokens: 50,
    cost_usd: 0.02,
    billing: { kind: 'key', payer: 'anthropic' },
    rates: { input: 3, cached: 0.3, cache_write: 3.75, output: 15 },
    calls: [
      {
        model_id: model,
        started_ms: 0,
        ms: 5,
        input_tokens: 1000,
        cached_tokens: 400,
        cache_write_tokens: 50,
        output_tokens: 200,
        cost_usd: 0.02,
      },
    ],
    ...over,
  });
  const finish = async (id: string, status: 'succeeded' | 'failed' | 'cancelled' = 'succeeded') => {
    await sql`update core.runs set status = 'running', fence = fence + 1 where id = ${id} and status = 'queued'`;
    const live = (await store.get(id)) as NonNullable<Awaited<ReturnType<typeof store.get>>>;
    expect(await store.save({ ...live, status }, { status: 'running' })).toBe(true);
  };
  const rowOf = async (id: string) => (await ledger.get(id)) ?? null;

  it('stopped_by: Stop everything is recorded on a run it cancelled, once, and never on one that finished by itself', async () => {
    const nb = await notebook();
    const stopped = await store.create(newRun(await thread(nb)));
    const done = await store.create(newRun(await thread(nb)));
    await finish(stopped.id, 'cancelled');
    await finish(done.id, 'succeeded');
    await ledger.markStopped([stopped.id, done.id], 'stop_all');
    expect((await rowOf(stopped.id))?.stopped_by).toBe('stop_all');
    expect((await rowOf(done.id))?.stopped_by).toBeNull();
    // The first reason stands.
    await ledger.markStopped([stopped.id], 'person');
    expect((await rowOf(stopped.id))?.stopped_by).toBe('stop_all');
  });

  it('opens a row when a run is made, and the notebook comes from its thread', async () => {
    const nb = await notebook();
    const t = await thread(nb);
    const run = await store.create(newRun(t));
    expect(await rowOf(run.id)).toMatchObject({
      status: 'queued',
      kind: 'chat_turn',
      notebook_id: nb,
      thread_id: t,
      engine: 'gateway',
      backfilled: false,
      input_tokens: null,
      cost_usd: null,
    });
    expect(moved.at(-1)).toMatchObject({ run: run.id, status: 'queued', kind: 'chat_turn' });
  });

  it('ledger-no-double-count: the row adds up to the run-attributed share of Usage, and the cache ledger adds no money', async () => {
    const t = await thread(await notebook());
    const model = uid('m');
    const extra = uid('m');
    const run = await store.create(newRun(t));
    await answer(t, run.id, model, usageOf(model));
    await call(run.id, extra, 0.003);
    await cacheRow(run.id, model, { cost: 0.5 });
    await finish(run.id);
    const row = await rowOf(run.id);
    expect(row).toMatchObject({
      status: 'succeeded',
      cost_basis: 'reported',
      cost_usd: 0.023,
      input_tokens: 1100,
      output_tokens: 210,
      cached_tokens: 400,
      cache_write_tokens: 50,
      rounds: 2,
      models: [model, extra],
    });
    expect(row?.cache).toMatchObject({
      hit_tokens: 700,
      miss_tokens: 300,
      top_miss_reason: 'ttl_expired',
      saved: { read_once: 40 },
    });
    expect(row?.cache?.cost_if_cold_usd).toBeCloseTo(0.9, 6);

    // What Settings > Usage counts for the same two models over the same window.
    const rows = await new PgUsageSource(sql).rows({
      workspaceId: ws,
      tz: 'UTC',
      bucket: 'day',
      from: new Date(Date.now() - 86_400_000),
      to: new Date(Date.now() + 86_400_000),
    });
    const counted = rows.filter((r) => r.model_id === model || r.model_id === extra);
    expect(counted.reduce((s, r) => s + r.cost_usd, 0)).toBeCloseTo(row?.cost_usd as number, 6);
    expect(counted.reduce((s, r) => s + r.input_tokens, 0)).toBe(row?.input_tokens);
    expect(counted.reduce((s, r) => s + r.output_tokens, 0)).toBe(row?.output_tokens);
  });

  it('ledger-plan-not-money: a Claude Code turn on a plan carries tokens and a plan share, no cost_usd', async () => {
    const t = await thread(await notebook());
    const model = `claude-code/${uid('m')}`;
    const run = await store.create(newRun(t, 'claude_code'));
    await answer(
      t,
      run.id,
      model,
      usageOf(model, { billing: { kind: 'plan', payer: 'max' }, cost_usd: 0.4, calls: undefined }),
      {
        provenance: { claude_code: { live: true } },
      },
    );
    await finish(run.id);
    expect(await rowOf(run.id)).toMatchObject({
      cost_basis: 'plan',
      cost_usd: null,
      plan_usd: 0.4,
      engine: 'claude_code',
      input_tokens: 1000,
    });
  });

  it('ledger-purge: a purge deletes the thread’s rows and moves no Usage total', async () => {
    const t = await thread(await notebook());
    const model = uid('m');
    const run = await store.create(newRun(t));
    await answer(t, run.id, model, usageOf(model));
    await finish(run.id);
    expect(await rowOf(run.id)).not.toBeNull();
    const total = async () =>
      (
        await new PgUsageSource(sql).rows({
          workspaceId: ws,
          tz: 'UTC',
          bucket: 'day',
          from: new Date(Date.now() - 86_400_000),
          to: new Date(Date.now() + 86_400_000),
        })
      )
        .filter((r) => r.model_id === model)
        .reduce((s, r) => s + r.cost_usd, 0);
    const before = await total();
    expect(before).toBeCloseTo(0.02, 6);
    await sql.begin(async (tx) => purgeThreads(tx as unknown as Sql, [t]));
    expect(await rowOf(run.id)).toBeNull();
    expect((await sql`select 1 from core.run_ledger where run_id = ${run.id}`).length).toBe(0);
    expect(await total()).toBeCloseTo(before, 6);
    // The start-up check does not bring back the row of a run a purge kept only for its approval.
    await ledger.backfill();
    expect((await sql`select 1 from core.run_ledger where run_id = ${run.id}`).length).toBe(0);
  });

  it('times the run: queued, started, ended, and only the time it was running', async () => {
    const t = await thread(null);
    const run = await store.create(newRun(t));
    // The claim hook, on this run alone (store.claim takes whichever run is oldest in a shared database).
    await sql`update core.runs set status = 'running', fence = fence + 1 where id = ${run.id}`;
    await sql.begin(async (tx) => ledger.claimed(tx as unknown as Sql, [{ ...run, status: 'running' }]));
    const mid = await rowOf(run.id);
    expect(mid?.status).toBe('running');
    expect(mid?.started_at).not.toBeNull();
    await new Promise((r) => setTimeout(r, 30));
    await finish(run.id, 'cancelled');
    const done = await rowOf(run.id);
    expect(done).toMatchObject({ status: 'cancelled' });
    expect(done?.ended_at).not.toBeNull();
    expect(done?.active_ms).toBeGreaterThanOrEqual(0);
    expect(Date.parse(done?.ended_at as string)).toBeGreaterThanOrEqual(
      Date.parse(done?.queued_at as string),
    );
  });

  it('ledger-sweeper-settles: a row left open for a run that ended is settled, and a vanished run is Failed, never Done', async () => {
    const t = await thread(null);
    const ended = await store.create(newRun(t));
    // A crash after the run's own write but before the ledger's: the run is succeeded, the row is not.
    await sql`update core.runs set status = 'succeeded' where id = ${ended.id}`;
    expect((await rowOf(ended.id))?.status).toBe('queued');
    const vanished = await store.create(newRun(await thread(null)));
    await sql`delete from core.runs where id = ${vanished.id}`;

    await ledger.reconcile();
    expect((await rowOf(ended.id))?.status).toBe('succeeded');
    const v = await rowOf(vanished.id);
    expect(v).toMatchObject({ status: 'failed', error_code: 'run.vanished' });
    expect(v?.ended_at).not.toBeNull();
    expect(moved.some((m) => m.run === vanished.id && m.status === 'failed')).toBe(true);
    // Settled once: another beat writes nothing.
    const again = await rowOf(vanished.id);
    await ledger.reconcile();
    expect(await rowOf(vanished.id)).toEqual(again);
  });

  it('backfills runs that have no row, marks them, and says "not recorded" for what it cannot know', async () => {
    const nb = await notebook();
    const t = await thread(nb);
    const model = uid('m');
    const old = uid('run');
    const bare = uid('run');
    for (const [id, status] of [
      [old, 'succeeded'],
      [bare, 'failed'],
    ] as const)
      await sql`insert into core.runs (id, kind, status, checkpoint, trace_id, thread_id, created_at, updated_at)
        values (${id}, 'chat_turn', ${status}, ${sql.json({ v: 1 })}, ${'t'.repeat(32)}, ${t}, now() - interval '30 days', now() - interval '30 days')`;
    await answer(t, old, model, usageOf(model));
    expect(await rowOf(old)).toBeNull();
    await ledger.backfill();
    const a = await rowOf(old);
    const b = await rowOf(bare);
    expect(a).toMatchObject({
      backfilled: true,
      status: 'succeeded',
      cost_usd: 0.02,
      input_tokens: 1000,
      notebook_id: nb,
    });
    expect(a?.queued_at).toBe(new Date(Date.parse(a?.queued_at as string)).toISOString());
    expect(b).toMatchObject({
      backfilled: true,
      status: 'failed',
      input_tokens: null,
      cost_usd: null,
      rounds: null,
    });
    // Not again: a second pass leaves these rows as they were.
    await ledger.backfill();
    expect(await rowOf(old)).toEqual(a);
  });

  it('a ledger fault never blocks a run: the status write stands and the fault is only logged', async () => {
    const t = await thread(null);
    class Broken extends PgRunLedger {
      override async settle(): Promise<void> {
        throw new Error('the ledger is broken');
      }
    }
    const broken = new PgRunStore(sql, new Broken(sql, ws));
    const run = await broken.create(newRun(t));
    await sql`update core.runs set status = 'running', fence = fence + 1 where id = ${run.id}`;
    const live = (await broken.get(run.id)) as NonNullable<Awaited<ReturnType<typeof broken.get>>>;
    expect(await broken.save({ ...live, status: 'succeeded' }, { status: 'running' })).toBe(true);
    expect((await broken.get(run.id))?.status).toBe('succeeded');
    // The row is still open; the sweeper's check will settle it.
    expect((await rowOf(run.id))?.status).not.toBe('succeeded');
    await ledger.reconcile();
    expect((await rowOf(run.id))?.status).toBe('succeeded');
  });

  describe('GET /runs', () => {
    const app = () => {
      const a = new Hono<AppEnv>();
      a.route('/', runLedgerRoutes({ ledger }));
      a.onError(errorHandler);
      return a;
    };

    it('filters by notebook, model, kind and status, pages by cursor, and totals the filter', async () => {
      const nb = await notebook();
      const t = await thread(nb);
      const model = uid('m');
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const run = await store.create(
          newRun(i === 2 ? await thread(nb) : t, i === 2 ? 'agent' : 'chat_turn'),
        );
        await answer(
          i === 2 ? (run.threadId as string) : t,
          run.id,
          model,
          usageOf(model, { cost_usd: 0.01 * (i + 1) }),
        );
        await finish(run.id, i === 1 ? 'failed' : 'succeeded');
        ids.push(run.id);
        await new Promise((r) => setTimeout(r, 3));
      }
      const get = async (qs: string) =>
        (await app().request(`/runs?${qs}`)).json() as Promise<{
          rows: { run_id: string; kind: string; status: string }[];
          next_cursor: string | null;
          totals: { runs: number; cost_usd: number };
          kept_days: number;
        }>;

      const all = await get(`notebook=${nb}`);
      expect(all.rows.map((r) => r.run_id)).toEqual([...ids].reverse());
      expect(all.totals).toMatchObject({ runs: 3 });
      expect(all.totals.cost_usd).toBeCloseTo(0.06, 6);
      expect(all.kept_days).toBe(90);

      expect((await get(`notebook=${nb}&kind=agent`)).rows.map((r) => r.run_id)).toEqual([ids[2]]);
      expect((await get(`notebook=${nb}&status=failed`)).rows.map((r) => r.run_id)).toEqual([ids[1]]);
      expect((await get(`notebook=${nb}&model=${model}`)).totals.runs).toBe(3);
      expect((await get(`notebook=${nb}&model=${uid('none')}`)).rows).toEqual([]);

      const first = await get(`notebook=${nb}&limit=2`);
      expect(first.rows).toHaveLength(2);
      expect(first.next_cursor).not.toBeNull();
      const second = await get(
        `notebook=${nb}&limit=2&cursor=${encodeURIComponent(first.next_cursor as string)}`,
      );
      expect([...first.rows, ...second.rows].map((r) => r.run_id)).toEqual([...ids].reverse());
      expect(second.next_cursor).toBeNull();
      expect(first.totals.runs).toBe(3);
    });

    it('hides a notebook in Recently deleted, and brings its rows back when it is restored', async () => {
      const nb = await notebook();
      const run = await store.create(newRun(await thread(nb)));
      const ids = async () =>
        (
          (await (await app().request(`/runs?notebook=${nb}`)).json()) as { rows: { run_id: string }[] }
        ).rows.map((r) => r.run_id);
      expect(await ids()).toEqual([run.id]);
      await sql`update core.notebooks set deleted_at = now() where id = ${nb}`;
      expect(await ids()).toEqual([]);
      expect((await app().request(`/runs/${run.id}`)).status).toBe(404);
      await sql`update core.notebooks set deleted_at = null where id = ${nb}`;
      expect(await ids()).toEqual([run.id]);
      expect((await app().request(`/runs/${run.id}`)).status).toBe(200);
    });

    it('refuses a query that is not valid, and holds no content', async () => {
      expect((await app().request('/runs?status=nonsense')).status).toBe(400);
      expect((await app().request('/runs?limit=9999')).status).toBe(400);
      const t = await thread(await notebook());
      const run = await store.create(newRun(t));
      await answer(t, run.id, uid('m'), usageOf('x'));
      await finish(run.id);
      const text = JSON.stringify(await (await app().request(`/runs/${run.id}`)).json());
      expect(text).not.toContain('private words');
    });
  });
});
