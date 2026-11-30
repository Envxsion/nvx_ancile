/**
 * ------------------------------------------------------------------
 *  Title    |  PX4: the data kinds, written the way a model writes them first
 *  Ref      |  DI3b
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A figures call written the way a model writes it first
 *           |  (a comparison, a measure, a finding asked for) draws;
 *           |  a timeline of one or two steps is drawn and one of none
 *           |  says why; the guides tell a model that Core writes the
 *           |  headline; and the tool description names each view once
 *           |  and keeps every shape a model needs to pick one.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { drawableViews } from '../src/lookup-views';
import {
  estimateTokens,
  SURFACE_CATALOG,
  surfaceGuide,
  surfaceToolDescription,
  surfaceViewsLine,
} from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';
import { checkViewData } from '../src/surface-check-views';
import { normaliseViewCall } from '../src/surface-normalise-views';
import { surfaceViews } from '../src/surface-views';

const draws = (raw: unknown) => {
  const { call, notes } = normaliseViewCall(raw);
  const checked = checkSurface(call);
  expect(checked.ok, JSON.stringify(checked.ok ? '' : checked.problems)).toBe(true);
  return { spec: (call as { spec: Record<string, unknown> }).spec, notes };
};
const fig = (params: unknown, extra: Record<string, unknown> = {}) => ({
  kind: 'figures',
  spec: { view: 'usage.figures', params, ...extra },
});

describe('"how does my usage this week compare with last week?" draws on the first try', () => {
  it.each([
    ['compare_to', { days: 7, compare_to: 'previous_period' }],
    ['compare', { days: 7, compare: true }],
    ['comparison and a period in words', { period: 'this_week', comparison: 'last_week' }],
    ['metrics', { metrics: ['cost', 'tokens'], days: 7 }],
    ['measure', { days: 7, measure: 'cost' }],
    ['current and compare periods', { current_period: 'this_week', compare_period: 'last_week' }],
    ['against and baseline', { days: 7, against: 'last_week', baseline: 'previous_period' }],
  ])('params with %s', (_name, params) => {
    const { spec, notes } = draws(fig(params));
    expect(spec).toEqual({ view: 'usage.figures', params: { days: 7 } });
    expect(notes.join(' | ')).toMatch(/already sets the period against the one before|read as params\.days/);
  });

  it.each([
    ['a lead', { lead: 'change' }],
    ['a question', { question: 'compare' }],
    ['a comparison beside the view', { comparison: 'previous_period', metrics: ['cost'] }],
    ['a measure', { measure: 'cost' }],
  ])('a spec with %s beside the view', (_name, extra) => {
    expect(draws(fig({ days: 7 }, extra)).spec).toEqual({ view: 'usage.figures', params: { days: 7 } });
  });

  it('still refuses what is not a comparison word: a param the view does not take', () => {
    const { call } = normaliseViewCall(fig({ days: 7, colour: 'red' }));
    const checked = checkSurface(call);
    expect(checked.ok).toBe(false);
  });

  it('leaves the other data kinds alone: a chart still refuses a comparison param', () => {
    const { call } = normaliseViewCall({
      kind: 'chart',
      spec: { view: 'usage.spend', params: { days: 7, compare_to: 'last_week' } },
    });
    expect(checkSurface(call).ok).toBe(false);
  });
});

describe('a timeline of a run with a few steps', () => {
  const def = surfaceViews.get('runs.timeline');
  if (!def) throw new Error('runs.timeline missing');
  const ev = (n: number) => ({
    shape: 'events' as const,
    events: Array.from({ length: n }, (_, i) => ({
      id: `r:${i}`,
      at: '2026-11-24T10:00:00Z',
      label: 'Model answered',
    })),
  });

  it.each([1, 2, 3])('is drawn with %s step(s)', (n) => {
    expect(checkViewData(def, 'timeline', ev(n))).toEqual([]);
  });

  it('says why there is nothing, and which runs exist, when Core wrote it', () => {
    const sentence =
      'There is no finished run to show yet. Runs that exist, newest first: run_a (Chat answer, running).';
    const out = checkViewData(def, 'timeline', { shape: 'events', events: [], empty: sentence });
    expect(out.map((p) => p.message)).toEqual([sentence]);
    expect(checkViewData(def, 'timeline', { shape: 'events', events: [] })[0]?.message).toMatch(
      /no timeline/,
    );
  });
});

describe('the data kinds tell a model that Core writes the headline', () => {
  it.each(['chart', 'table', 'timeline', 'figures'] as const)(
    '%s: in the guide and after it is drawn',
    (kind) => {
      expect(surfaceGuide(kind)).toMatch(
        /Core writes the headline from the data under it, so never say you cannot see the numbers/,
      );
      expect(SURFACE_CATALOG[kind].after).toMatch(/do not say you cannot see the numbers/);
    },
  );
});

describe('the tool description names each view once and keeps every shape', () => {
  const d = surfaceToolDescription();

  it('is under the budget (745 estimated tokens before, 665 now)', () => {
    expect(estimateTokens(d)).toBeLessThanOrEqual(940); // CMP1: compose adds one line (707). 25 Nov: the live weather and stock views (765), so chat draws them instead of fetching pages; then the whole call for each (831), because a view id written as a kind cost two tries in a real thread; then the canvas line and a bolder opening (924), so a model draws without being pushed. Ceiling 950
  });

  it('names every view exactly once, with every param and value it takes', () => {
    for (const v of surfaceViews.list()) {
      expect(d.split(v.id).length - 1, `${v.id} is named once`).toBe(1);
    }
    for (const shape of [
      'usage.spend {by model|day|engine, days 1-90, measure cost|tokens}',
      'usage.rhythm {days 7-90, measure answers|cost|tokens}',
      'usage.figures {days 1-30}',
      'cache.savings {days 1-30}',
      'runs.recent {days 1-90, failed true, kind}',
      'runs.timeline {run id or latest}',
    ])
      expect(d, shape).toContain(shape);
    expect(d).toContain(surfaceViewsLine());
  });

  it('keeps what each kind is for, so a model picks without a guide', () => {
    for (const must of [
      'never a numbered list of questions',
      'not a Markdown table',
      'when asked for your plan',
      'after you changed files',
      'when they ask for something regularly',
      'remember',
      'a trend, ranking or share, never the data',
      'rows to scan and sort',
      'steps in order with durations',
      'numbers beside a comparison',
    ])
      expect(d, must).toContain(must);
  });
});

describe('the live weather and stock views are shown as whole calls', () => {
  // A model may write a view id as the kind; the description says the id is never the kind.
  const d = surfaceToolDescription();

  it('names each lookup once, as the view of a call with its params, and says the id is never the kind', () => {
    for (const [id, kind] of [
      ['lookup.weather', 'figures'],
      ['lookup.weather_hours', 'chart'],
      ['lookup.stocks', 'figures'],
      ['lookup.stocks_prices', 'chart'],
    ] as const) {
      expect(d, id).toContain(`${kind} {view:"${id}", params:{`);
      expect(d.split(`"${id}"`).length - 1, `${id} is named once`).toBe(1);
    }
    expect(d).toContain('range:90');
    expect(d).toContain('range 30|90|180|365');
    expect(d).toMatch(/A view id goes in view, never in kind/);
  });

  it('a live figure needs nothing to compare it with (the weather’s high, low and rain have none), a usage figure still does', () => {
    for (const id of ['lookup.weather', 'lookup.stocks'] as const) {
      const def = drawableViews.get(id);
      if (!def) throw new Error(`${id} missing`);
      expect(checkViewData(def, 'figures', def.sample), id).toEqual([]);
    }
    const usage = surfaceViews.get('usage.figures');
    if (!usage) throw new Error('usage.figures missing');
    const bare = {
      shape: 'figures' as const,
      items: [
        { id: 'a', label: 'A', value: 1, format: 'number' as const },
        { id: 'b', label: 'B', value: 2, format: 'number' as const },
      ],
    };
    expect(checkViewData(usage, 'figures', bare)[0]?.code).toBe('nothing_to_compare');
  });

  it('every call the line shows is one the checker draws', () => {
    const calls = [
      { kind: 'figures', spec: { view: 'lookup.weather', params: { place: 'Melbourne' } } },
      { kind: 'chart', spec: { view: 'lookup.weather_hours', params: { place: 'Melbourne' } } },
      { kind: 'figures', spec: { view: 'lookup.stocks', params: { tickers: ['AAPL'], range: 90 } } },
      {
        kind: 'chart',
        spec: { view: 'lookup.stocks_prices', params: { tickers: ['AAPL', 'MSFT'], range: 90 } },
      },
    ];
    for (const c of calls) {
      const r = checkSurface(c, { views: drawableViews });
      expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
    }
  });
});
