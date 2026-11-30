/**
 * ------------------------------------------------------------------
 *  Title    |  DI3b: views, the data kinds and their checks
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §3.3, §3.4, §4
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every view declares what a build needs (params, row
 *           |  cap, private rule, phrases, sample, text form); every
 *           |  rule for the four data kinds fires on the spec that
 *           |  breaks it, with a sentence that says what to do; a
 *           |  chart's guide, example and tokens stay in budget.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  estimateTokens,
  SURFACE_CATALOG,
  SURFACE_GUIDE_MAX_TOKENS,
  surfaceGuide,
} from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';
import { checkViewData } from '../src/surface-check-views';
import { surfaceLine, surfaceText } from '../src/surface-text';
import {
  changeWords,
  compact,
  dateWords,
  duration,
  formatValue,
  VIEW_FORMATS,
  ViewData,
} from '../src/surface-view';
import { SURFACE_VIEW_DEFS, surfaceViews, VIEW_KINDS, viewGuideLines } from '../src/surface-views';

describe('the view registry contract', () => {
  it('names every view once, in area.name form', () => {
    const ids = SURFACE_VIEW_DEFS.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+\.[a-z]+$/);
  });

  it.each(SURFACE_VIEW_DEFS.map((v) => [v.id, v] as const))(
    '%s has params, a cap, a private rule, phrases, a sample and a text form',
    (_id, v) => {
      expect(v.params.safeParse({}).success, 'params accept the empty object (defaults fill the rest)').toBe(
        true,
      );
      expect(v.params.safeParse({ nonsense: 1 }).success, 'params are strict').toBe(false);
      expect(v.rowCap).toBeGreaterThan(0);
      expect(v.rowCap).toBeLessThanOrEqual(10_000);
      expect(['digest_local_only', 'never']).toContain(v.privateRule);
      expect(v.phrases.length).toBeGreaterThanOrEqual(3);
      expect(v.kinds.length).toBeGreaterThan(0);
      expect(ViewData.safeParse(v.sample).success, 'the sample is a valid answer').toBe(true);
      expect(v.sample.shape).toBe(v.shape);
      const words = v.describe(v.params.parse({}));
      expect(words.length).toBeGreaterThan(8);
      expect(words).not.toMatch(/undefined|NaN|\[object/);
      expect(v.paramsGuide.startsWith(v.id)).toBe(true);
      if (v.shape === 'rows') {
        expect(v.columns?.length).toBeGreaterThan(1);
        for (const c of v.defaultColumns ?? []) expect(v.columns?.map((x) => x.id)).toContain(c);
        for (const c of v.columns ?? []) expect(VIEW_FORMATS).toContain(c.format);
      }
      if (v.shape === 'series') expect(v.marks.length).toBeGreaterThan(0);
    },
  );

  it('maps each shape to the kind that draws it', () => {
    for (const v of SURFACE_VIEW_DEFS) {
      for (const k of v.kinds) expect(VIEW_KINDS).toContain(k);
      const want = { series: 'chart', rows: 'table', events: 'timeline', figures: 'figures' }[v.shape];
      expect(v.kinds).toContain(want);
    }
  });

  it('lists the views a kind can draw in its guide, and keeps every guide in budget', () => {
    expect(viewGuideLines('chart').join('\n')).toContain('usage.spend');
    for (const k of VIEW_KINDS) {
      const g = surfaceGuide(k);
      expect(g).toContain('Views:');
      expect(estimateTokens(g), `${k} is ${estimateTokens(g)} tokens`).toBeLessThanOrEqual(
        SURFACE_GUIDE_MAX_TOKENS,
      );
      expect(SURFACE_CATALOG[k].available).toBe(true);
    }
  });
});

const chart = (spec: Record<string, unknown> = {}) => ({
  kind: 'chart',
  spec: { view: 'usage.spend', params: { by: 'model', days: 30 }, lead: 'largest', ...spec },
});

describe('the data kinds pass the checker when they are right', () => {
  it('passes the example of each kind', () => {
    for (const k of VIEW_KINDS) {
      const ex = SURFACE_CATALOG[k].example;
      const r = checkSurface(ex);
      expect(r.ok, `${k}: ${JSON.stringify(r.ok ? '' : r.problems)}`).toBe(true);
    }
  });

  it('holds no row: a bound chart is a few dozen tokens', () => {
    const call = JSON.stringify(chart());
    expect(estimateTokens(call)).toBeLessThanOrEqual(45);
  });

  it('accepts a split only where the view can split, and a question the view can answer', () => {
    expect(
      checkSurface(chart({ params: { by: 'day', days: 7 }, split: 'model', question: 'trend' })).ok,
    ).toBe(true);
  });
});

describe('every refusal for the data kinds', () => {
  const sentence = (r: ReturnType<typeof checkSurface>) =>
    r.ok ? '' : r.problems.map((p) => p.message).join(' | ');

  it('refuses a view that does not exist and names the ones that do', () => {
    const r = checkSurface({ kind: 'chart', spec: { view: 'usage.cost' } });
    expect(r.ok).toBe(false);
    expect(sentence(r)).toMatch(/not a view/);
    expect(sentence(r)).toContain('usage.spend');
  });

  it('refuses a view drawn by another kind and names the kind', () => {
    const r = checkSurface({ kind: 'table', spec: { view: 'usage.spend' } });
    expect(sentence(r)).toMatch(/usage\.spend is drawn as a chart/);
  });

  it('refuses a param the view does not take, and a value out of range, naming what it takes', () => {
    expect(sentence(checkSurface(chart({ params: { colour: 'red' } })))).toMatch(/takes no param "colour"/);
    const r = checkSurface(chart({ params: { days: 400 } }));
    expect(r.ok).toBe(false);
    expect(sentence(r)).toContain('days');
    expect(sentence(r)).toContain('usage.spend {by:');
  });

  it('refuses a mark the view does not suit, and says which do', () => {
    const r = checkSurface(chart({ mark: 'rect' }));
    expect(sentence(r)).toMatch(/does not suit usage\.spend\. Use bar, line, area, dot/);
  });

  it('refuses a question the view cannot answer, and the ones drawn later with where to go', () => {
    expect(sentence(checkSurface(chart({ question: 'distribution' })))).toMatch(/cannot answer it\. Ask/);
    expect(sentence(checkSurface(chart({ question: 'flow' })))).toMatch(/Sankey/);
    expect(sentence(checkSurface(chart({ question: 'sequence' })))).toMatch(/timeline/);
  });

  it('refuses a finding the view cannot compute, and a split it does not have', () => {
    expect(sentence(checkSurface({ kind: 'figures', spec: { view: 'usage.figures', note: 'ok' } }))).toBe('');
    expect(sentence(checkSurface(chart({ lead: 'median' })))).toMatch(/shape|lead/);
    expect(sentence(checkSurface(chart({ split: 'colour' })))).toMatch(/can split by model, engine/);
  });

  it('refuses a table column the view does not have, a table of one column, and a sort by a column that is not there', () => {
    const t = (spec: Record<string, unknown>) =>
      checkSurface({ kind: 'table', spec: { view: 'runs.recent', ...spec } });
    expect(sentence(t({ columns: ['started', 'colour'] }))).toMatch(/not a column of runs\.recent/);
    expect(sentence(t({ columns: ['started'] }))).toMatch(/short list/);
    expect(sentence(t({ sort: { by: 'nope' } }))).toMatch(/sort\.by "nope"/);
    expect(t({ columns: ['started', 'flow'], sort: { by: 'took', dir: 'desc' } }).ok).toBe(true);
  });

  it('refuses a field the catalogue has not got, markup in the note, and one more surface in the answer', () => {
    expect(sentence(checkSurface(chart({ colour: 'blue' })))).toMatch(/no field "colour"/);
    expect(sentence(checkSurface(chart({ note: 'see **this**' })))).toMatch(/plain text/);
    expect(
      sentence(checkSurface(chart(), { earlier: [{ kind: 'table' }, { kind: 'chart' }, { kind: 'form' }] })),
    ).toMatch(/3 cards an answer at most/);
  });

  it('is the same answer every time', () => {
    const a = JSON.stringify(checkSurface(chart({ mark: 'rect', lead: 'median' })));
    for (let i = 0; i < 3; i++)
      expect(JSON.stringify(checkSurface(chart({ mark: 'rect', lead: 'median' })))).toBe(a);
  });
});

describe('the rules that need the data', () => {
  const def = surfaceViews.get('usage.spend');
  const series = (...ys: number[]): ViewData => ({
    shape: 'series',
    x: { label: 'Model', kind: 'category' },
    y: { label: 'Spend', format: 'currency' },
    series: [{ id: 's', label: 'Spend', points: ys.map((y, i) => ({ x: `m${i}`, y })) }],
  });
  if (!def) throw new Error('usage.spend is missing');
  const run = (
    data: Parameters<typeof checkViewData>[2],
    kind: 'chart' | 'table' | 'timeline' | 'figures' = 'chart',
    minPoints?: number,
  ) => checkViewData(def, kind, data, minPoints === undefined ? {} : { minPoints }).map((p) => p.message);

  it('says there is nothing to chart when there is no data', () => {
    expect(run(series())[0]).toMatch(/no data/);
  });

  it('says one number is a sentence', () => {
    expect(run(series(4))[0]).toMatch(/One number is a sentence/);
  });

  it('refuses every value equal', () => {
    expect(run(series(2, 2, 2, 2, 2)).join()).toMatch(/same/);
  });

  it('draws a handful from a view (a few models are the answer) but holds the design five when asked to', () => {
    expect(run(series(4, 3, 1))).toEqual([]);
    expect(run(series(4, 3, 1), 'chart', 5).join()).toMatch(/read faster as a sentence/);
    expect(run(series(5, 4, 3, 2, 1), 'chart', 5)).toEqual([]);
  });

  it('refuses a table of two rows and figures with nothing to compare, and draws a timeline of two events (PX4)', () => {
    const rows: ViewData = { shape: 'rows', columns: [], rows: [{}, {}], total: 2 };
    expect(run(rows, 'table').join()).toMatch(/short list/);
    const ev: ViewData = {
      shape: 'events',
      events: [
        { id: 'a', at: 'x', label: 'a' },
        { id: 'b', at: 'x', label: 'b' },
      ],
    };
    expect(run(ev, 'timeline')).toEqual([]);
    expect(
      run(
        { shape: 'events', events: [], empty: 'No finished run yet. Runs that exist: run_a.' },
        'timeline',
      ).join(),
    ).toMatch(/Runs that exist: run_a/);
    const fig: ViewData = {
      shape: 'figures',
      items: [
        { id: 'a', label: 'A', value: 1, format: 'number' },
        { id: 'b', label: 'B', value: 1, format: 'number', against: { label: 'x', value: 1 } },
      ],
    };
    expect(run(fig, 'figures').join()).toMatch(/nothing to compare it with/);
  });
});

describe('numbers become words in one place', () => {
  it('formats the closed list of formats', () => {
    expect(formatValue('currency', 4.8213)).toBe('$4.82');
    expect(formatValue('currency', 0.0042)).toBe('$0.0042');
    expect(formatValue('currency', 1240)).toBe('$1,240');
    expect(formatValue('percent', 0.714)).toBe('71.4%');
    expect(formatValue('tokens', 1_840_000)).toBe('1.8M tokens');
    expect(formatValue('duration', 212_000)).toBe('3 min 32 s');
    expect(formatValue('bytes', 2_400_000)).toBe('2.4 MB');
    expect(formatValue('date', '2026-11-24')).toBe('24 Nov');
    expect(formatValue('date', '2026-11-24T15:00')).toBe('3 pm');
    expect(formatValue('text', 'Sonnet 5.5')).toBe('Sonnet 5.5');
    expect(formatValue('text', '')).toBe('');
    // A full instant is read in the reader's own clock, with the day: never the day alone, never the hour alone.
    expect(formatValue('date', '2026-11-24T08:12:00.000Z')).toMatch(/^\d{1,2} Nov, \d{1,2}:12 (am|pm)$/);
    expect(formatValue('number', null)).toBe('n/a');
    expect(compact(940)).toBe('940');
    expect(duration(240)).toBe('240 ms');
    expect(dateWords('2026-11-24T00:00')).toBe('12 am');
  });

  it('says a change in words, never a bare sign', () => {
    expect(changeWords(7.36, 5.9)).toBe('up 25%');
    expect(changeWords(1, 2)).toBe('down 50%');
    expect(changeWords(1, 1)).toBe('no change');
    expect(changeWords(1, 0)).toBe('new');
  });
});

describe('the text form of a data kind never carries the data', () => {
  it('writes one short line for history and a sentence for a client that cannot draw', () => {
    const r = checkSurface(chart());
    if (!r.ok) throw new Error('should pass');
    const line = surfaceLine(r.call, '24 Nov');
    expect(line).toBe('Chart: Spend by model, last 30 days, as shown on 24 Nov');
    expect(estimateTokens(line)).toBeLessThanOrEqual(60);
    expect(surfaceText(r.call)).toBe('Chart: Spend by model, last 30 days.');
  });

  it('gives a table, a timeline and figures their own words', () => {
    for (const [k, want] of [
      ['table', /^Table: Runs that did not finish, last 7 days/],
      ['timeline', /^Timeline: What the latest run did/],
      ['figures', /^Figures: Spend, tokens and answers/],
    ] as const) {
      const r = checkSurface(SURFACE_CATALOG[k].example);
      if (!r.ok) throw new Error(`${k} should pass`);
      expect(surfaceText(r.call), k).toMatch(want);
    }
  });
});
