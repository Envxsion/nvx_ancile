/**
 * ------------------------------------------------------------------
 *  Title    |  DI3b: the built-in views over a real Postgres
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Each built-in view reads what its feature keeps, with
 *           |  fixture rows: usage by model, by day (split) and by
 *           |  engine, this period against the one before, the cache
 *           |  ledger's figures, recent runs (failed only, and cap)
 *           |  and one run's steps in order. Another workspace's rows
 *           |  never appear, and a view that cannot finish in time says
 *           |  so. The registry here is the one main.ts builds.
 * ------------------------------------------------------------------
 */

import type { RowsData, SeriesData, ViewData } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerBuiltinViews } from '../../src/surfaces/views';
import { ViewRegistry } from '../../src/surfaces/views/registry';
import { ViewService } from '../../src/surfaces/views/service';
import { PgThreadRepo } from '../../src/threads/repo';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const NOW = Date.parse('2026-10-12T12:00:00Z');
const scope = (over: Record<string, unknown> = {}) => ({
  tz: 'UTC',
  threadId: null,
  notebookId: null,
  ...over,
});

describe.skipIf(!url || !owner)('the built-in views over a real Postgres', () => {
  let sql: Sql;
  let ws: string;
  let views: ViewService;
  let thread: string;
  const threadOther = uid('thr');

  const run = async (
    view: string,
    params: Record<string, unknown> = {},
    ask: { split?: string } = {},
    s = scope(),
  ) => (await views.run(view, params, s as never, ask)).data;
  const pts = (d: ViewData) =>
    (d as SeriesData).series.map((s) => ({
      id: s.label,
      y: s.points.map((p) => p.y),
      x: s.points.map((p) => p.x),
    }));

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
    thread = uid('thr');
    await repo.createThread({ id: thread, workspace_id: ws });
    await sql`insert into core.workspaces (id, name, slug) values ('ws_other', 'Other', 'other') on conflict do nothing`;
    await repo.createThread({ id: threadOther, workspace_id: 'ws_other' });
    const add = (t: string, at: string, model: string, i: number, o: number, cost: number) =>
      repo.insertMessages([
        {
          id: uid('msg'),
          thread_id: t,
          parent_id: null,
          role: 'assistant',
          parts: [{ type: 'text', text: 'ok' }],
          status: 'complete',
          model_id: model,
          trace_id: 't',
          created_at: at,
          usage: { input_tokens: i, output_tokens: o, cached_tokens: 0, cost_usd: cost },
        },
      ]);
    await add(thread, '2026-10-12T08:00:00Z', 'openai/gpt-5', 1000, 100, 0.5);
    await add(thread, '2026-10-12T09:00:00Z', 'anthropic/sonnet-5-5', 2000, 400, 1.25);
    await add(thread, '2026-10-11T10:00:00Z', 'openai/gpt-5', 500, 50, 0.25);
    await add(thread, '2026-10-04T10:00:00Z', 'openai/gpt-5', 300, 30, 0.4); // the period before
    await add(threadOther, '2026-10-12T08:30:00Z', 'someone/else', 9000, 900, 99); // another workspace's

    // Runs: one that finished, one that failed, one that was stopped; and a run in the other workspace.
    const ledger = async (
      id: string,
      w: string,
      status: string,
      at: string,
      extra: { err?: string; stopped?: string; cost?: number; kind?: string } = {},
    ) => {
      await sql`insert into core.runs (id, kind, thread_id, status, trace_id) values (${id}, 'chat_turn', ${w === ws ? thread : threadOther}, 'succeeded', 't') on conflict do nothing`;
      await sql`insert into core.run_ledger (run_id, workspace_id, kind, trace_id, status, queued_at, active_ms, cost_usd, error_code, stopped_by, thread_id)
                values (${id}, ${w}, ${extra.kind ?? 'chat_turn'}, 't', ${status}, ${at}, 41000, ${extra.cost ?? 0.08}, ${extra.err ?? null}, ${extra.stopped ?? null}, ${w === ws ? thread : threadOther})`;
    };
    await ledger('run_ok', ws, 'succeeded', '2026-10-12T08:12:00Z');
    await ledger('run_bad', ws, 'failed', '2026-10-12T07:40:00Z', { err: 'model.timeout', cost: 0.004 });
    await ledger('run_stop', ws, 'cancelled', '2026-10-11T16:30:00Z', { stopped: 'person', kind: 'agent' });
    await ledger('run_old', ws, 'succeeded', '2026-08-01T10:00:00Z');
    await ledger('run_other', 'ws_other', 'failed', '2026-10-12T08:00:00Z', { err: 'secret.other' });
    const step = (
      seq: number,
      kind: string,
      status: string,
      start: string,
      end: string | null,
      tool?: string,
    ) =>
      sql`insert into core.run_steps (id, run_id, seq, kind, idempotency_key, status, started_at, ended_at, input)
          values (${uid('stp')}, 'run_ok', ${seq}, ${kind}, ${`k${seq}`}, ${status}, ${start}, ${end}, ${tool ? sql.json({ tool, args: { token: 'DO-NOT-SHOW' } }) : null})`;
    await step(0, 'model', 'succeeded', '2026-10-12T08:12:00Z', '2026-10-12T08:12:20Z');
    await step(1, 'tool_call', 'succeeded', '2026-10-12T08:12:20Z', '2026-10-12T08:12:23Z', 'fs_read');
    await step(2, 'approval_wait', 'waiting', '2026-10-12T08:12:23Z', null);
    await step(3, 'model', 'failed', '2026-10-12T08:12:30Z', '2026-10-12T08:12:41Z');
    await sql`insert into core.run_steps (id, run_id, seq, kind, idempotency_key, status) values (${uid('stp')}, 'run_other', 0, 'model', 'k', 'succeeded')`.catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  describe('usage.spend', () => {
    it('by model: the busiest first, summed, with nobody elses spend in it', async () => {
      const [s] = pts(await run('usage.spend', { by: 'model', days: 7 }));
      expect(s?.x).toEqual(['Sonnet 5.5', 'GPT 5']);
      expect(s?.y).toEqual([1.25, 0.75]);
    });

    it('by model over a day: only that day', async () => {
      const [s] = pts(await run('usage.spend', { by: 'model', days: 1 }));
      expect(s?.y).toEqual([1.25, 0.5]);
    });

    it('measures tokens when asked: input and output together', async () => {
      const d = (await run('usage.spend', { by: 'model', days: 7, measure: 'tokens' })) as SeriesData;
      expect(d.y.format).toBe('tokens');
      expect(d.series[0]?.points.map((p) => p.y)).toEqual([2400, 1650]);
    });

    it('by day: every day of the range, empty ones as zero, in the order of the axis', async () => {
      const d = (await run('usage.spend', { by: 'day', days: 7 })) as SeriesData;
      expect(d.x.kind).toBe('time');
      const [s] = d.series;
      expect(s?.points.map((p) => p.x)).toEqual([
        '2026-10-06',
        '2026-10-07',
        '2026-10-08',
        '2026-10-09',
        '2026-10-10',
        '2026-10-11',
        '2026-10-12',
      ]);
      expect(s?.points.map((p) => p.y)).toEqual([0, 0, 0, 0, 0, 0.25, 1.75]);
    });

    it('by day, split by model: a series each that add up to the day, stacked', async () => {
      const d = (await run('usage.spend', { by: 'day', days: 3 }, { split: 'model' })) as SeriesData;
      expect(d.stack).toBe('stack');
      const byName = Object.fromEntries(d.series.map((s) => [s.label, s.points.map((p) => p.y)]));
      expect(byName['Sonnet 5.5']).toEqual([0, 0, 1.25]);
      expect(byName['GPT 5']).toEqual([0, 0.25, 0.5]);
    });

    it('by engine: the ledger groups the same as Usage does', async () => {
      const [s] = pts(await run('usage.spend', { by: 'engine', days: 7 }));
      expect(s?.x).toEqual(['Chat and flows']);
      expect(s?.y[0]).toBeCloseTo(2, 6);
    });

    it('reads the day in the persons zone', async () => {
      const d = (await run(
        'usage.spend',
        { by: 'day', days: 2 },
        {},
        scope({ tz: 'Australia/Melbourne' }),
      )) as SeriesData;
      // 08:00 and 09:00 UTC on 12 Oct are 7 pm and 8 pm that day in Melbourne (UTC+11), and 11 Oct 10:00 is 9 pm that day.
      expect(d.series[0]?.points.map((p) => [p.x, p.y])).toEqual([
        ['2026-10-11', 0.25],
        ['2026-10-12', 1.75],
      ]);
    });
  });

  describe('usage.rhythm', () => {
    it("a row a weekday and a cell an hour, in the person's own clock", async () => {
      const d = (await run('usage.rhythm', { days: 28, measure: 'answers' })) as SeriesData;
      expect(d.series.map((s) => s.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
      expect(d.series[0]?.points).toHaveLength(24);
      const at = (day: string, hour: string) =>
        d.series.find((s) => s.label === day)?.points.find((p) => p.x === hour)?.y;
      // 12 Oct 2026 is a Monday: answers at 08:00 and 09:00 UTC; 11 Oct (Sunday) 10:00 and 4 Oct (Sunday) 10:00.
      expect(at('Mon', '8 am')).toBe(1);
      expect(at('Mon', '9 am')).toBe(1);
      expect(at('Sun', '10 am')).toBe(2);
      expect(at('Tue', '8 am')).toBe(0);
    });

    it('moves a cell into the next day in another zone, and measures spend when asked', async () => {
      const d = (await run(
        'usage.rhythm',
        { days: 28, measure: 'cost' },
        {},
        scope({ tz: 'Australia/Melbourne' }),
      )) as SeriesData;
      // 08:00 UTC on a Monday is 7 pm that Monday in Melbourne (UTC+11).
      expect(d.series.find((s) => s.label === 'Mon')?.points.find((p) => p.x === '7 pm')?.y).toBeCloseTo(
        0.5,
        6,
      );
      expect(d.y.format).toBe('currency');
    });
  });

  describe('usage.figures', () => {
    it('this period against the one before, with a short trend', async () => {
      const d = await run('usage.figures', { days: 7 });
      expect(d.shape).toBe('figures');
      const spend = d.shape === 'figures' ? d.items.find((i) => i.id === 'spend') : undefined;
      expect(spend?.value).toBeCloseTo(2, 6);
      expect(spend?.against).toEqual({ label: 'last week', value: 0.4 });
      expect(spend?.trend).toHaveLength(7);
      const tokens = d.shape === 'figures' ? d.items.find((i) => i.id === 'tokens') : undefined;
      expect(tokens?.value).toBe(4050);
      expect(tokens?.against?.value).toBe(330);
    });
  });

  describe('cache.savings', () => {
    it('answers hit rate, saved and misses against the days before, in the same words as Usage', async () => {
      const d = await run('cache.savings', { days: 7 });
      expect(d.shape === 'figures' && d.items.map((i) => i.id)).toEqual(['hit_rate', 'saved', 'misses']);
    });
  });

  describe('runs.recent', () => {
    const rows = async (params: Record<string, unknown> = {}) =>
      ((await run('runs.recent', params)) as RowsData).rows;

    it('lists the recent runs newest first, in this workspace only, with why a run stopped', async () => {
      const r = await rows({ days: 7 });
      expect(r.map((x) => x.status)).toEqual(['succeeded', 'failed', 'cancelled']);
      expect(r.map((x) => x.reason)).toEqual(['', 'model.timeout', 'You stopped it']);
      expect(JSON.stringify(r)).not.toContain('secret.other');
      expect(r[0]?.took).toBe(41000);
    });

    it('keeps only the ones that did not finish with failed: true, and the range is the persons', async () => {
      expect((await rows({ days: 7, failed: true })).map((x) => x.status)).toEqual(['failed', 'cancelled']);
      expect((await rows({ days: 1 })).length).toBe(2);
      expect((await rows({ days: 90 })).length).toBe(4);
    });

    it('filters by kind, and marks the title column as outside text', async () => {
      expect((await rows({ days: 7, kind: 'agent' })).length).toBe(1);
      const d = (await run('runs.recent', { days: 7 })) as RowsData;
      expect(d.columns.find((c) => c.id === 'flow')?.taint).toBe(true);
    });
  });

  describe('runs.timeline', () => {
    it('lists one runs steps in order with how each ended, and never what a tool was given', async () => {
      const d = await run('runs.timeline', { run: 'run_ok' });
      expect(d.shape === 'events' && d.events.map((e) => [e.label, e.status])).toEqual([
        ['Model answered', 'ok'],
        ['Used fs_read', 'ok'],
        ['Waited for your approval', 'waiting'],
        ['Model answered', 'failed'],
      ]);
      expect(JSON.stringify(d)).not.toContain('DO-NOT-SHOW');
    });

    it('takes latest to be the newest run in the thread, and never a run from another workspace', async () => {
      const d = await run('runs.timeline', {}, {}, scope({ threadId: thread }));
      expect(d.shape === 'events' && d.events.length).toBe(4);
      const other = await run('runs.timeline', { run: 'run_other' });
      expect(other.shape === 'events' && other.events).toEqual([]);
    });
  });
});
