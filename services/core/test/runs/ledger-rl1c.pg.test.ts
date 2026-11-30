/**
 * ------------------------------------------------------------------
 *  Title    |  RL1c on Postgres: parents, compute, roll-up
 *  Ref      |  spec RL1 (RL1c, sections 3.4, 3.9, 7) · services/core/src/runs/ledger.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The tests that can fail: a parent never adds its child's
 *           |  cost twice, a firing with no child still has a row, a
 *           |  settled row never moves when prices change, the roll-up
 *           |  run twice changes nothing, a purged thread leaves no
 *           |  row and moves no total, a notebook in Recently deleted
 *           |  is hidden and comes back, the old agent ledger is read
 *           |  back from the ledger, and compute effects settle once.
 *  How      |  A throwaway Postgres (CORE_TEST_DATABASE_URL), the real
 *           |  run store and ledger, and the route app.
 * ------------------------------------------------------------------
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type ComputeEffect, nodeSpend } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { PgRunLedger, VANISHED_CODE } from '../../src/runs/ledger';
import { runLedgerRoutes } from '../../src/runs/routes';
import { PgRunStore } from '../../src/runs/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { PgUsageSource } from '../../src/usage/report';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');
const MIGRATION = fileURLToPath(new URL('../../src/db/migrations/0065_run_ledger_days.sql', import.meta.url));

describe.skipIf(!url || !owner)('RL1c: the ledger on Postgres', () => {
  let sql: Sql;
  // A workspace of its own: the roll-up and the compute list read the whole workspace, and other files write
  // ledger rows to the same database at the same time.
  const ws = uid('wsp');
  let ledger: PgRunLedger;
  let store: PgRunStore;

  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    await sql`insert into core.workspaces (id, name, slug) values (${ws}, 'RL1c ledger test', ${ws.toLowerCase()})`;
    ledger = new PgRunLedger(sql, ws);
    store = new PgRunStore(sql, ledger);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  async function notebook(title = 'RL1c notebook') {
    const id = uid('ntb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path, settings)
      values (${id}, ${ws}, ${title}, ${id.toLowerCase()}, ${`notebooks/${id.toLowerCase()}`}, ${sql.json({ ancile: { instructions: '', persona: '' } })})`;
    return id;
  }
  async function thread(notebookId: string | null) {
    const id = uid('thr');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title) values (${id}, ${ws}, ${notebookId}, 'T')`;
    return id;
  }
  const newRun = (threadId: string | null) => ({
    id: uid('run'),
    kind: 'chat_turn' as const,
    traceId: 't'.repeat(32),
    threadId,
    messageId: null,
    checkpoint: { v: 1 },
  });
  async function answer(threadId: string, runId: string, modelId: string, usage: Record<string, unknown>) {
    await sql`insert into core.messages (id, thread_id, role, parts, status, usage, run_id, trace_id, model_id, provenance)
      values (${uid('msg')}, ${threadId}, 'assistant', ${sql.json([{ type: 'text', text: 'private words' }])}, 'complete',
        ${sql.json(usage as never)}, ${runId}, ${'t'.repeat(32)}, ${modelId}, ${sql.json({} as never)})`;
  }
  const usageOf = (model: string, over: Record<string, unknown> = {}) => ({
    input_tokens: 1000,
    output_tokens: 200,
    cached_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: 0.02,
    billing: { kind: 'key', payer: 'anthropic' },
    rates: { input: 3, cached: 0.3, cache_write: 3.75, output: 15 },
    calls: [
      {
        model_id: model,
        started_ms: 0,
        ms: 5,
        input_tokens: 1000,
        cached_tokens: 0,
        cache_write_tokens: 0,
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
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const age = async (runId: string, days: number) => {
    await sql`update core.run_ledger set queued_at = ${ago(days)} where run_id = ${runId}`;
  };
  const effect = (over: Partial<ComputeEffect> = {}): ComputeEffect => ({
    at: new Date().toISOString(),
    action: 'start',
    by: 'agent',
    node_id: 'node_1',
    node_name: 'agent A6000',
    rate_usd_hour: 0.5,
    expected_hours: 2,
    estimated_usd: 1,
    settled_usd: null,
    reason: 'Run the 32B evaluation that needs a 48 GB card',
    note: '',
    ...over,
  });

  describe('automation parent runs', () => {
    it('a parent never adds its child twice: the parent shows the rolled-up cost, the totals count the child once, and it matches Usage', async () => {
      const nb = await notebook();
      const t = await thread(nb);
      const model = uid('m');
      const parent = (await ledger.beginFiring({ automationId: 'aut_x', trigger: 'schedule' })) as string;
      expect(parent).toMatch(/^run_/);
      const child = await store.create(newRun(t));
      await answer(t, child.id, model, usageOf(model));
      await finish(child.id);
      await ledger.link(child.id, parent);
      await ledger.endFiring(parent, 'sent');

      const p = await ledger.get(parent);
      expect(p).toMatchObject({
        kind: 'automation',
        status: 'succeeded',
        notebook_id: nb,
        automation: { automation_id: 'aut_x', trigger: 'schedule', outcome: 'sent' },
        children: 1,
        cost_usd: 0.02,
        cost_basis: 'reported',
        input_tokens: 1000,
        models: [model],
      });
      // Stored once: the parent's own column holds nothing.
      const [stored] = await sql`select cost_usd from core.run_ledger where run_id = ${parent}`;
      expect(stored?.cost_usd).toBeNull();
      expect((await sql`select parent_run_id from core.runs where id = ${child.id}`)[0]?.parent_run_id).toBe(
        parent,
      );

      const page = await ledger.list({ notebook: nb, limit: 50 });
      expect(page.rows.map((r) => r.run_id).sort()).toEqual([child.id, parent].sort());
      expect(page.totals.cost_usd).toBeCloseTo(0.02, 6);
      const usage = await new PgUsageSource(sql).rows({
        workspaceId: ws,
        tz: 'UTC',
        bucket: 'day',
        from: ago(1),
        to: new Date(Date.now() + 86_400_000),
      });
      expect(usage.filter((r) => r.model_id === model).reduce((s, r) => s + r.cost_usd, 0)).toBeCloseTo(
        0.02,
        6,
      );
      // The parent filter reads the children of a firing.
      expect((await ledger.list({ parent, limit: 10 })).rows.map((r) => r.run_id)).toEqual([child.id]);
    });

    it('a firing that starts nothing still has a row, with no child and no cost', async () => {
      const parent = (await ledger.beginFiring({ automationId: 'aut_y', trigger: 'run_now' })) as string;
      await ledger.endFiring(parent, 'busy');
      const p = await ledger.get(parent);
      expect(p).toMatchObject({
        status: 'succeeded',
        automation: { automation_id: 'aut_y', trigger: 'run_now', outcome: 'busy' },
        cost_usd: null,
      });
      expect(p?.children).toBeUndefined();
    });

    it('a firing that threw is Failed; one left open when Core stopped settles as Failed, never Done, and a fresh one is left alone', async () => {
      const failed = (await ledger.beginFiring({ automationId: 'aut_z', trigger: 'schedule' })) as string;
      await ledger.endFiring(failed, 'failed', 'automation.failed');
      expect(await ledger.get(failed)).toMatchObject({ status: 'failed', error_code: 'automation.failed' });

      const stale = (await ledger.beginFiring({ automationId: 'aut_z', trigger: 'late' })) as string;
      const fresh = (await ledger.beginFiring({ automationId: 'aut_z', trigger: 'schedule' })) as string;
      await sql`update core.run_ledger set queued_at = now() - interval '2 hours' where run_id = ${stale}`;
      await ledger.reconcile();
      expect(await ledger.get(stale)).toMatchObject({ status: 'failed', error_code: VANISHED_CODE });
      // A firing has no core.runs row; the sweeper does not call a live one vanished.
      expect(await ledger.get(fresh)).toMatchObject({ status: 'running' });
      await ledger.endFiring(fresh, 'sent');
    });
  });

  describe('a settled row never moves', () => {
    it('a price change after the run ended does not reprice it, even when the sweeper looks again', async () => {
      const t = await thread(await notebook());
      const model = uid('m');
      const run = await store.create(newRun(t));
      await answer(t, run.id, model, usageOf(model));
      await finish(run.id);
      const before = await ledger.get(run.id);
      expect(before?.cost_usd).toBeCloseTo(0.02, 6);
      // The rates change (the message is rewritten at new prices); the settled row stays.
      await sql`update core.messages set usage = jsonb_set(usage, '{cost_usd}', '0.5') where run_id = ${run.id}`;
      await ledger.reconcile({ full: true });
      const after = await ledger.get(run.id);
      expect(after?.cost_usd).toBe(before?.cost_usd);
      expect(after?.rates_at).toBe(before?.rates_at);
    });
  });

  describe('the daily roll-up', () => {
    async function oldRun(nb: string, model: string, days: number, over: Record<string, unknown> = {}) {
      const t = await thread(nb);
      const run = await store.create(newRun(t));
      await answer(t, run.id, model, usageOf(model, over));
      await finish(run.id);
      await age(run.id, days);
      return run.id;
    }

    it('moves runs older than 90 days into daily totals, once: a second pass changes nothing, and nothing is lost or counted twice', async () => {
      const nb = await notebook();
      const model = uid('m');
      const a = await oldRun(nb, model, 100);
      const b = await oldRun(nb, model, 100);
      const plan = await oldRun(nb, model, 100, { billing: { kind: 'plan', payer: 'max' }, cost_usd: 0.4 });
      const recent = await oldRun(nb, model, 10);
      // A run still waiting for you is never rolled up, however old.
      const waiting = await store.create(newRun(await thread(nb)));
      await finish(waiting.id, 'failed');
      await sql`update core.run_ledger set status = 'waiting_approval', settled_at = null, queued_at = ${ago(120)} where run_id = ${waiting.id}`;

      const before = await ledger.list({ notebook: nb, limit: 50 });
      const moved = await ledger.rollUp();
      expect(moved).toBeGreaterThanOrEqual(3);
      expect(await ledger.get(a)).toBeNull();
      expect(await ledger.get(b)).toBeNull();
      expect(await ledger.get(plan)).toBeNull();
      expect(await ledger.get(recent)).not.toBeNull();
      expect(await ledger.get(waiting.id)).not.toBeNull();

      const days = await ledger.days({ model, limit: 100 });
      expect(days.days).toHaveLength(1);
      expect(days.days[0]).toMatchObject({
        kind: 'chat_turn',
        model,
        notebook_id: nb,
        runs: 3,
        succeeded: 3,
        input_tokens: 3000,
        output_tokens: 600,
        reported_usd: 0.04,
        estimated_usd: 0,
        plan_usd: 0.4,
      });
      expect(days.totals).toMatchObject({ runs: 3, plan_usd: 0.4 });
      // Plan is the list price a plan covered: it is not money.
      expect(days.totals.cost_usd).toBeCloseTo(0.04, 6);
      // The list says older runs exist.
      expect((await ledger.list({ notebook: nb, limit: 50 })).has_older).toBe(true);

      // A second pass the same day moves nothing and leaves the totals as they were.
      expect(await ledger.rollUp()).toBe(0);
      expect((await ledger.days({ model, limit: 100 })).days).toEqual(days.days);

      // The money before and after agrees: per-run rows plus daily totals equal what the list showed.
      const after = await ledger.list({ notebook: nb, limit: 50 });
      expect(after.totals.cost_usd + days.totals.cost_usd).toBeCloseTo(before.totals.cost_usd, 6);
    });

    it('adds to a day that already has a row instead of replacing it (a later pass for the same day)', async () => {
      const nb = await notebook();
      const model = uid('m');
      const id1 = await oldRun(nb, model, 95);
      await ledger.rollUp();
      const first = (await ledger.days({ model, limit: 10 })).days[0];
      expect(first?.runs).toBe(1);
      // Another run from the same day turns up late (a backfill, a sweeper settle).
      const id2 = await oldRun(nb, model, 95);
      await sql`update core.run_ledger set queued_at = ${new Date(`${first?.day}T12:00:00Z`)} where run_id = ${id2}`;
      await ledger.rollUp();
      const second = (await ledger.days({ model, limit: 10 })).days;
      expect(second).toHaveLength(1);
      expect(second[0]?.runs).toBe(2);
      expect(id1).not.toBe(id2);
    });

    it('a deleted notebook hides its runs and its daily totals; Restore brings both back', async () => {
      const nb = await notebook();
      const model = uid('m');
      const keep = await oldRun(nb, model, 5);
      await oldRun(nb, model, 120);
      await ledger.rollUp();
      expect((await ledger.days({ model, limit: 10 })).days).toHaveLength(1);
      expect(await ledger.get(keep)).not.toBeNull();

      await sql`update core.notebooks set deleted_at = now() where id = ${nb}`;
      expect(await ledger.get(keep)).toBeNull();
      expect((await ledger.list({ limit: 200 })).rows.some((r) => r.run_id === keep)).toBe(false);
      expect((await ledger.days({ model, limit: 10 })).days).toEqual([]);

      await sql`update core.notebooks set deleted_at = null where id = ${nb}`;
      expect(await ledger.get(keep)).not.toBeNull();
      expect((await ledger.days({ model, limit: 10 })).days).toHaveLength(1);
    });
  });

  describe('compute', () => {
    it('an action a tool asked for is an effect on that tool’s run, with the node and the listed rate', async () => {
      const t = await thread(await notebook());
      const run = await store.create(newRun(t));
      await ledger.recordCompute({ runId: run.id, threadId: t, effect: effect() });
      await ledger.recordCompute({
        runId: run.id,
        threadId: t,
        effect: effect({ action: 'stop', estimated_usd: null, rate_usd_hour: null, expected_hours: null }),
      });
      const row = await ledger.get(run.id);
      expect(row?.kind).toBe('chat_turn');
      expect(row?.compute?.map((e) => e.action)).toEqual(['start', 'stop']);
      expect(row?.compute?.[0]).toMatchObject({ node_id: 'node_1', rate_usd_hour: 0.5, estimated_usd: 1 });
      expect(nodeSpend(row?.compute)).toEqual({ usd: 1, basis: 'estimated' });
      // No second row was made for the action.
      expect(
        (
          await sql`select 1 from core.run_ledger where compute_effects is not null and run_id <> ${run.id} and thread_id = ${t}`
        ).length,
      ).toBe(0);
    });

    it('a person’s action from the Compute screen is a small settled row of kind compute, with no cost and no task state', async () => {
      const node = uid('node');
      await ledger.recordCompute({
        runId: null,
        threadId: null,
        effect: effect({
          by: 'person',
          node_id: node,
          action: 'stop',
          estimated_usd: null,
          rate_usd_hour: null,
          expected_hours: null,
          reason: 'Done for the day',
        }),
      });
      const [r] = (await ledger.list({ kind: 'compute', limit: 200 })).rows.filter(
        (x) => x.compute?.[0]?.node_id === node,
      );
      expect(r).toMatchObject({
        kind: 'compute',
        status: 'succeeded',
        engine: 'local',
        cost_basis: 'none',
        cost_usd: null,
      });
      expect(r?.compute?.[0]).toMatchObject({ by: 'person', action: 'stop', reason: 'Done for the day' });
      const [task] =
        await sql`select count(*)::int as n from core.run_state_events where run_id = ${r?.run_id ?? ''}`;
      expect(task?.n).toBe(0);
    });

    it('a node spend estimate settles to the Controller’s total once, and only when one run touched the node', async () => {
      const t = await thread(await notebook());
      const node = uid('node');
      const run = await store.create(newRun(t));
      await ledger.recordCompute({
        runId: run.id,
        threadId: t,
        effect: effect({ node_id: node, action: 'create', estimated_usd: 0.5 }),
      });
      await ledger.recordCompute({
        runId: run.id,
        threadId: t,
        effect: effect({ node_id: node, action: 'start', estimated_usd: 1 }),
      });
      expect(nodeSpend((await ledger.get(run.id))?.compute)).toEqual({ usd: 1.5, basis: 'estimated' });
      expect(await ledger.settleNodes([{ node_id: node, compute_cost: 0.8 }])).toBe(1);
      expect(nodeSpend((await ledger.get(run.id))?.compute)).toEqual({ usd: 0.8, basis: 'reported' });
      // Asked again (the Controller's total is the same): nothing changes.
      expect(await ledger.settleNodes([{ node_id: node, compute_cost: 0.8 }])).toBe(0);

      // Two runs used one node: the total cannot be split without guessing, so both stay estimates.
      const shared = uid('node');
      const r1 = await store.create(newRun(await thread(null)));
      const r2 = await store.create(newRun(await thread(null)));
      for (const r of [r1, r2])
        await ledger.recordCompute({ runId: r.id, threadId: t, effect: effect({ node_id: shared }) });
      expect(await ledger.settleNodes([{ node_id: shared, compute_cost: 3 }])).toBe(0);
      expect(nodeSpend((await ledger.get(r1.id))?.compute).basis).toBe('estimated');
    });

    it('moved agent ledger: the old log is read back from the ledger, with its reason, marked backfilled, and gone from the setting', async () => {
      const t = await thread(await notebook());
      const gone = uid('thr');
      await sql`delete from core.settings where key = 'compute.agent_ledger'`;
      const node = uid('node');
      await sql`insert into core.settings (key, value) values ('compute.agent_ledger', ${sql.json({
        nodes: {
          [node]: {
            thread: t,
            run: null,
            reason: 'x',
            template: 'vllm',
            gpu_type_id: 'g',
            created_at: '2026-10-01T00:00:00Z',
            idle_minutes: 15,
          },
        },
        users: {},
        spend: [],
        log: [
          {
            at: '2026-10-01T01:00:00.000Z',
            thread: t,
            tool: 'compute_create_node',
            action: 'create',
            node,
            reason: 'Render the batch of images the person queued',
            note: 'A6000, about $0.50 an hour',
          },
          {
            at: '2026-10-01T02:00:00.000Z',
            thread: null,
            tool: 'compute_node_action',
            action: 'stop',
            node,
            reason: 'Idle',
            note: 'agent A6000',
          },
          {
            at: '2026-10-01T03:00:00.000Z',
            thread: gone,
            tool: 'compute_node_action',
            action: 'start',
            node,
            reason: 'A purged thread',
            note: '',
          },
          {
            at: '2026-10-01T04:00:00.000Z',
            thread: t,
            tool: 'x',
            action: 'bogus',
            node,
            reason: 'not an action',
            note: '',
          },
        ],
      } as never)})`;
      // The move, as the migration does it (the statements after the table definitions).
      const text = readFileSync(MIGRATION, 'utf8');
      const move = text.slice(text.indexOf('-- The move.'));
      await sql.unsafe(move);
      await sql.unsafe(move); // run twice: nothing doubles

      // The migration moves the log into the install's first workspace (one per install today), not this test's own.
      const [first] = await sql`select id from core.workspaces order by created_at limit 1`;
      const install = new PgRunLedger(sql, first?.id as string);
      const rows = (await install.list({ kind: 'compute', limit: 200 })).rows.filter(
        (r) => r.compute?.[0]?.node_id === node,
      );
      // The create and the stop come over; the purged thread's entry and the unknown action do not; and the second pass adds nothing.
      expect(rows.map((r) => r.compute?.[0]?.action).sort()).toEqual(['create', 'stop']);
      const create = rows.find((r) => r.compute?.[0]?.action === 'create');
      expect(create).toMatchObject({ backfilled: true, thread_id: t, status: 'succeeded' });
      expect(create?.compute?.[0]).toMatchObject({
        by: 'agent',
        reason: 'Render the batch of images the person queued',
      });
      const [setting] = await sql`select value from core.settings where key = 'compute.agent_ledger'`;
      expect(setting?.value.log).toBeUndefined();
      // The bookkeeping the rules read stayed.
      expect(Object.keys(setting?.value.nodes)).toEqual([node]);
      await sql`delete from core.settings where key = 'compute.agent_ledger'`;
    });
  });

  describe('purge', () => {
    it('a purged thread leaves no row (its compute action included), and Usage does not move', async () => {
      const t = await thread(await notebook());
      const model = uid('m');
      const run = await store.create(newRun(t));
      await answer(t, run.id, model, usageOf(model));
      await finish(run.id);
      await ledger.recordCompute({ runId: null, threadId: t, effect: effect({ node_id: uid('node') }) });
      const rows = async () => (await sql`select run_id from core.run_ledger where thread_id = ${t}`).length;
      expect(await rows()).toBe(2);
      const usage = async () =>
        (
          await new PgUsageSource(sql).rows({
            workspaceId: ws,
            tz: 'UTC',
            bucket: 'day',
            from: ago(2),
            to: new Date(Date.now() + 86_400_000),
          })
        )
          .filter((r) => r.model_id === model)
          .reduce((s, r) => s + r.cost_usd, 0);
      const before = await usage();
      await sql.begin(async (tx) => purgeThreads(tx as unknown as Sql, [t]));
      expect(await rows()).toBe(0);
      expect(await usage()).toBeCloseTo(before, 6);
    });
  });

  describe('GET /runs/days and the parent filter', () => {
    const app = () => {
      const a = new Hono<AppEnv>();
      a.route('/', runLedgerRoutes({ ledger }));
      a.onError(errorHandler);
      return a;
    };

    it('reads daily totals (not mistaken for a run id), filters by notebook, and refuses a bad date', async () => {
      const nb = await notebook();
      const model = uid('m');
      const t = await thread(nb);
      const run = await store.create(newRun(t));
      await answer(t, run.id, model, usageOf(model));
      await finish(run.id);
      await age(run.id, 130);
      await ledger.rollUp();
      const res = await app().request(`/runs/days?notebook=${nb}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { days: { model: string; runs: number }[]; kept_days: number };
      expect(body.days).toHaveLength(1);
      expect(body.days[0]).toMatchObject({ model, runs: 1 });
      expect(body.kept_days).toBe(90);
      expect((await app().request('/runs/days?from=yesterday')).status).toBe(400);
      expect((await app().request(`/runs?parent=${uid('run')}`)).status).toBe(200);
    });
  });
});
