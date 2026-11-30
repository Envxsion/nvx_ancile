/**
 * ------------------------------------------------------------------
 *  Title    |  DI3b: the view registry, findings and the digest
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §2.4, §3.3, §9.2
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A view is a named, typed query a feature registers:
 *           |  every built-in view has its query and its contract
 *           |  (params, cap, private rule, sample, text form), a view
 *           |  is cached, held to a deadline and capped, its failures
 *           |  say what to do and never leak the query's text, Core
 *           |  writes the headline from the data, and the digest a
 *           |  model may ask for stays in budget and never reaches a
 *           |  private notebook's model.
 * ------------------------------------------------------------------
 */

import {
  estimateTokens,
  type SeriesData,
  SURFACE_VIEW_DEFS,
  type ViewData,
  type ViewDef,
} from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { registerBuiltinViews, VIEW_RUNNERS } from '../../src/surfaces/views';
import { downsample } from '../../src/surfaces/views/downsample';
import { headlineFor } from '../../src/surfaces/views/findings';
import { digestAllowed, digestOf } from '../../src/surfaces/views/peek';
import { assertComplete, ViewRegistry } from '../../src/surfaces/views/registry';

const scope = { tz: 'UTC', threadId: null, notebookId: null, private: false };
const def = (id: string): ViewDef => SURFACE_VIEW_DEFS.find((v) => v.id === id) as ViewDef;
const sql = {} as never;

const series = (
  label: string,
  points: [string | number, number][],
  over: Partial<SeriesData> = {},
): SeriesData => ({
  shape: 'series',
  x: { label: 'Model', kind: 'category' },
  y: { label: 'Spend', format: 'currency' },
  series: [{ id: 's', label, points: points.map(([x, y]) => ({ x, y })) }],
  ...over,
});

describe('every built-in view has its contract and its query', () => {
  it('has a query for each def in contracts and a def for each query', () => {
    expect(Object.keys(VIEW_RUNNERS).sort()).toEqual(SURFACE_VIEW_DEFS.map((v) => v.id).sort());
    const r = new ViewRegistry();
    registerBuiltinViews(r);
    expect(r.list()).toHaveLength(SURFACE_VIEW_DEFS.length);
  });

  it('refuses a def with no query', () => {
    expect(() =>
      registerBuiltinViews(new ViewRegistry(), [{ ...def('usage.spend'), id: 'usage.nothing' }]),
    ).toThrow(/no query/);
  });

  it.each([
    ['params schema', { params: undefined }],
    ['row cap', { rowCap: 0 }],
    ['private rule', { privateRule: undefined }],
    ['phrases', { phrases: [] }],
    ['gallery sample', { sample: { shape: 'rows', columns: [], rows: [], total: 'x' } }],
    ['text form', { describe: () => '  ' }],
    ['sample of its own shape', { sample: def('runs.recent').sample }],
  ])('refuses a def with no %s', (what, broken) => {
    expect(() => assertComplete({ ...def('usage.spend'), ...broken } as unknown as ViewDef)).toThrow(
      new RegExp(`no ${what}`),
    );
  });

  it('refuses a view registered twice', () => {
    const r = new ViewRegistry();
    r.register(def('usage.spend'), async () => def('usage.spend').sample);
    expect(() => r.register(def('usage.spend'), async () => def('usage.spend').sample)).toThrow(/twice/);
  });
});

describe('running a view', () => {
  const make = (
    run: (p: Record<string, unknown>) => Promise<ViewData>,
    o: { now?: () => number; deadlineMs?: number } = {},
  ) => {
    const r = new ViewRegistry(o);
    r.register(def('usage.spend'), async (p) => run(p));
    return r;
  };

  it('fills the params the model left out, and answers data with the sentence Core wrote and when it is as of', async () => {
    const seen: Record<string, unknown>[] = [];
    const r = make(async (p) => {
      seen.push(p);
      return def('usage.spend').sample;
    });
    const out = await r.run('usage.spend', {}, scope, 'ws', sql, { lead: 'largest' });
    expect(seen[0]).toEqual({ by: 'model', days: 7, measure: 'cost' });
    expect(out.headline).toBe('Sonnet 5.5 is the largest at $4.82, 65% of spend.');
    expect(out.lead).toBe('largest');
    expect(out.title).toBe('Spend by model, last 7 days');
    expect(Date.parse(out.as_of)).not.toBeNaN();
    expect(out.private).toBe(false);
    expect(out.text).toContain('Sonnet 5.5');
  });

  it('refuses params the view does not take, naming what is wrong, and a view that does not exist', async () => {
    const r = make(async () => def('usage.spend').sample);
    await expect(r.run('usage.spend', { days: 400 }, scope, 'ws', sql)).rejects.toMatchObject({
      code: 'surface.view_params',
    });
    await expect(r.run('usage.spend', { colour: 'red' }, scope, 'ws', sql)).rejects.toMatchObject({
      code: 'surface.view_params',
    });
    await expect(r.run('usage.nothing', {}, scope, 'ws', sql)).rejects.toMatchObject({
      code: 'surface.view_unknown',
      status: 404,
    });
  });

  it('answers from a 30 second cache by view and params, and asks the query again when it has run out', async () => {
    let t = 1_000_000;
    const run = vi.fn(async () => def('usage.spend').sample);
    const r = make(run, { now: () => t });
    await r.run('usage.spend', { days: 7 }, scope, 'ws', sql);
    await r.run('usage.spend', { days: 7 }, scope, 'ws', sql);
    expect(run).toHaveBeenCalledTimes(1);
    await r.run('usage.spend', { days: 30 }, scope, 'ws', sql);
    expect(run).toHaveBeenCalledTimes(2);
    t += 31_000;
    const again = await r.run('usage.spend', { days: 7 }, scope, 'ws', sql);
    expect(run).toHaveBeenCalledTimes(3);
    expect(again.as_of).toBe(new Date(t).toISOString());
    r.invalidate('usage.spend');
    await r.run('usage.spend', { days: 7 }, scope, 'ws', sql);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('keeps one workspace and one thread from reading another answer out of the cache', async () => {
    const run = vi.fn(async () => def('usage.spend').sample);
    const r = make(run);
    await r.run('usage.spend', {}, scope, 'ws_a', sql);
    await r.run('usage.spend', {}, scope, 'ws_b', sql);
    await r.run('usage.spend', {}, { ...scope, threadId: 'thr_1' }, 'ws_a', sql);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('gives up at the deadline with what to do, and a failing query is never shown as its own words', async () => {
    const slow = make(() => new Promise(() => undefined), { deadlineMs: 20 });
    await expect(slow.run('usage.spend', {}, scope, 'ws', sql)).rejects.toMatchObject({
      code: 'surface.view_slow',
      status: 504,
    });
    const broken = make(async () => {
      throw new Error('select * from core.messages where secret = hunter2');
    });
    const err = await broken
      .run('usage.spend', {}, scope, 'ws', sql)
      .catch((e: unknown) => e as Error & { hint?: string });
    expect((err as { code?: string }).code).toBe('surface.view_failed');
    expect(JSON.stringify(err)).not.toContain('hunter2');
    expect((err as { hint?: string }).hint).toMatch(/Try again/);
  });

  it('cuts rows at the view cap and says it did, and downsamples a long series to the width it is drawn at', async () => {
    const rows = Array.from({ length: 900 }, (_, i) => ({ n: i }));
    const r = new ViewRegistry();
    r.register(def('runs.recent'), async () => ({
      shape: 'rows',
      columns: [{ id: 'n', label: 'N', format: 'number' }],
      rows,
      total: 900,
    }));
    const out = await r.run('runs.recent', {}, scope, 'ws', sql);
    expect(out.data.shape === 'rows' && out.data.rows.length).toBe(500);
    expect(out.truncated).toBe(true);
    const long = Array.from({ length: 5000 }, (_, i) => ({
      x: `d${i}`,
      y: Math.sin(i / 50) * 10 + (i === 2500 ? 40 : 0),
    }));
    const c = new ViewRegistry();
    c.register(def('usage.spend'), async () => ({
      ...(def('usage.spend').sample as SeriesData),
      x: { label: 'Day', kind: 'time' as const },
      series: [{ id: 's', label: 'Spend', points: long }],
    }));
    const o = await c.run('usage.spend', { by: 'day', days: 90 }, scope, 'ws', sql);
    const pts = o.data.shape === 'series' ? o.data.series[0]?.points : [];
    expect(pts?.length).toBeLessThanOrEqual(600);
    expect(o.truncated).toBe(true);
    expect(pts?.some((p) => p.y === 40 + Math.sin(2500 / 50) * 10)).toBe(true);
  });

  it('marks the answer private for a notebook that keeps its data here', async () => {
    const r = make(async () => def('usage.spend').sample);
    expect((await r.run('usage.spend', {}, { ...scope, private: true }, 'ws', sql)).private).toBe(true);
  });
});

describe('downsampling', () => {
  const wave = Array.from({ length: 1000 }, (_, i) => ({ x: i, y: i === 400 ? 99 : Math.sin(i / 30) }));
  it('keeps the first, the last and a peak, in order, and is the same every time', () => {
    const a = downsample(wave, 100);
    expect(a).toHaveLength(100);
    expect(a[0]).toBe(wave[0]);
    expect(a.at(-1)).toBe(wave.at(-1));
    expect(a.some((p) => p.y === 99)).toBe(true);
    const xs = a.map((p) => Number(p.x));
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(downsample(wave, 100)).toEqual(a);
  });
  it('leaves a short series alone', () => {
    expect(downsample(wave.slice(0, 50), 100)).toHaveLength(50);
  });
});

describe('the headline Core writes', () => {
  const spend = def('usage.spend');
  const model = series('Spend', [
    ['Sonnet 5.5', 6],
    ['Haiku 4.6', 3],
    ['Qwen3 32B', 1],
    ['Other models', 0.5],
  ]);
  const days = (ys: number[]): SeriesData =>
    series(
      'Spend',
      ys.map((y, i) => [`2026-11-${String(10 + i).padStart(2, '0')}`, y]),
      {
        x: { label: 'Day', kind: 'time' },
      },
    );
  const h = (d: SeriesData, lead: Parameters<typeof headlineFor>[3]) =>
    headlineFor(spend, 'Spend by model', d, lead);

  it('says the largest with its share, the smallest, and the top few', () => {
    expect(h(model, 'largest').text).toBe('Sonnet 5.5 is the largest at $6.00, 57% of spend.');
    expect(h(model, 'smallest').text).toBe('Other models is the smallest at $0.50.');
    expect(h(model, 'share').text).toBe('The top 3 models are 95% of spend.');
  });

  it('says the highest day for a time axis, a change on the day before, and a trend over the halves', () => {
    expect(h(days([1, 2, 5, 3]), 'largest').text).toBe('The highest day was 12 Nov at $5.00.');
    expect(h(days([1, 2, 5, 3]), 'change').text).toBe('Spend on 13 Nov was down 40% on 12 Nov.');
    expect(h(days([1, 1, 2, 2]), 'trend').text).toBe(
      'Spend is up 100% from the first half of the period to the second.',
    );
    expect(h(days([2, 2, 2, 2]), 'trend').text).toBe('Spend is steady across the period.');
  });

  it('finds the day that stands out, and says when none does', () => {
    expect(h(days([2, 2, 2, 2, 2, 2, 2, 2, 20]), 'outliers').text).toMatch(
      /^18 Nov stands out at \$20\.00, about 10 times the typical \$2\.00\.$/,
    );
    expect(h(days([2, 3, 2, 3, 2]), 'outliers').text).toBe(
      'Nothing stands out: every day is within the usual range.',
    );
  });

  it('never claims a finding it did not compute: a trend over categories is the title', () => {
    const t = h(model, 'trend');
    expect(t).toEqual({ text: 'Spend by model', lead: null });
    expect(h(model, undefined).lead).toBeNull();
    // A finding the view does not list is ignored, as the checker would have refused it.
    expect(headlineFor(def('usage.figures'), 'T', model, 'largest').lead).toBeNull();
  });

  it('adds the split series up, and leads with the series that is largest', () => {
    const two: SeriesData = {
      ...model,
      series: [
        {
          id: 'a',
          label: 'Sonnet 5.5',
          points: [
            { x: 'd1', y: 2 },
            { x: 'd2', y: 4 },
          ],
        },
        {
          id: 'b',
          label: 'Haiku 4.6',
          points: [
            { x: 'd1', y: 1 },
            { x: 'd2', y: 1 },
          ],
        },
      ],
      x: { label: 'Day', kind: 'time' },
    };
    expect(h(two, 'largest').text).toBe('Sonnet 5.5 is the largest at $6.00, 75% of spend.');
  });

  it('names the busiest cell of a heatmap, and says nothing it did not compute', () => {
    const rhythm = def('usage.rhythm');
    const grid = (rhythm.sample as SeriesData).series;
    const top = grid
      .flatMap((s) => s.points.map((p) => ({ row: s.label, x: p.x, y: p.y })))
      .sort((a, b) => b.y - a.y)[0];
    const h = headlineFor(rhythm, 'When it is used', rhythm.sample, 'largest');
    expect(h.text).toMatch(
      new RegExp(`^The busiest time is ${top?.row} ${top?.x}, with ${top?.y} answers, \\d+% of answers\\.$`),
    );
    expect(headlineFor(rhythm, 'When it is used', rhythm.sample)).toEqual({
      text: 'When it is used',
      lead: null,
    });
  });

  it('leads figures with the biggest move, and says when nothing moved', () => {
    const f = def('usage.figures').sample;
    expect(headlineFor(def('usage.figures'), 'T', f).text).toBe('Spend is up 25% on last week.');
    const flat: ViewData = {
      shape: 'figures',
      items: [
        { id: 'a', label: 'Spend', value: 5, format: 'currency', against: { label: 'last week', value: 5 } },
      ],
    };
    expect(headlineFor(def('usage.figures'), 'T', flat).text).toBe('Spend is the same as last week.');
  });

  it('counts rows and failed steps', () => {
    expect(headlineFor(def('runs.recent'), 'Recent runs, last 7 days', def('runs.recent').sample).text).toBe(
      'Recent runs, last 7 days: 4 rows.',
    );
    expect(
      headlineFor(def('runs.timeline'), 'What the latest run did', {
        shape: 'events',
        events: [
          { id: 'a', at: 'x', label: 'a', status: 'failed' },
          { id: 'b', at: 'x', label: 'b' },
          { id: 'c', at: 'x', label: 'c' },
        ],
      }).text,
    ).toBe('What the latest run did: 3 steps, 1 failed.');
  });
});

describe('the digest a model may ask for', () => {
  it('stays inside 120 tokens, holds figures and never the rows', () => {
    const big = series(
      'Spend',
      Array.from({ length: 400 }, (_, i) => [`Model number ${i}`, 400 - i]),
    );
    const d = digestOf(big);
    expect(estimateTokens(d)).toBeLessThanOrEqual(120);
    expect(d).toMatch(/^400 points; range \$1\.00 to \$400; median/);
    expect(d).not.toContain('Model number 399');
    expect(digestOf(def('usage.figures').sample)).toMatch(/Spend \$7\.36 \(up 25% on last week\)/);
    expect(digestOf(def('runs.recent').sample)).toBe('4 rows.');
  });

  it('is refused in a notebook that keeps its data on this computer, for either private rule', () => {
    for (const v of SURFACE_VIEW_DEFS) {
      expect(digestAllowed(v, { keepsLocal: true }), v.id).toBe(false);
      expect(digestAllowed(v, { keepsLocal: false }), v.id).toBe(true);
    }
  });
});
