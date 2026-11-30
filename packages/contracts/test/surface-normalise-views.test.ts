/**
 * ------------------------------------------------------------------
 *  Title    |  DI3b: the data kinds in the words models already use
 *  Ref      |  spec DI3 §3.3
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  The first spec a model writes for a chart, table,
 *           |  timeline or figures is the one charts and tables have
 *           |  everywhere (title, chart_type, source, range, group_by,
 *           |  sort_by, data) and it must draw. Each case here is such
 *           |  a first try, run through the normaliser and the real
 *           |  checker; what was read differently is told, nothing the
 *           |  checker guards is widened, and a spec that is already
 *           |  right is left as it is.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { drawableViews } from '../src/lookup-views';
import { checkSurface } from '../src/surface-check';
import { daysFrom, normaliseViewCall } from '../src/surface-normalise-views';

type Call = { kind: string; spec: Record<string, unknown> };
const run = (raw: unknown) => {
  const { call, notes } = normaliseViewCall(raw);
  const checked = checkSurface(call);
  return { call: call as Call, notes, checked, spec: (call as Call).spec };
};
const passes = (raw: unknown) => {
  const r = run(raw);
  expect(r.checked.ok, JSON.stringify(r.checked.ok ? '' : r.checked.problems)).toBe(true);
  return r;
};

describe('a chart, written the way a model usually writes one', () => {
  it('draws a title, a chart_type, a source, a range in words, a group_by, colours and inline data', () => {
    const r = passes({
      kind: 'chart',
      spec: {
        title: 'Spend by model',
        chart_type: 'bar',
        source: 'usage_spend',
        range: 'last 30 days',
        group_by: 'models',
        data: [{ model: 'Sonnet', cost: 4.8 }],
        colors: ['#ff0000'],
        legend: true,
        width: 600,
      },
    });
    expect(r.spec).toEqual({ view: 'usage.spend', params: { days: 30, by: 'model' }, mark: 'bar' });
    expect(r.notes.join(' | ')).toMatch(/source read as view/);
    expect(r.notes.join(' | ')).toMatch(/range read as params\.days/);
    expect(r.notes.join(' | ')).toMatch(/data left out: a chart names a view and NVX Ancile reads the data/);
    expect(r.notes.join(' | ')).toMatch(/colors, legend, width, title left out|title.*left out/);
  });

  it('lifts params written beside the view, and reads x and y as what to group and what to measure', () => {
    const r = passes({
      kind: 'chart',
      spec: { view: 'usage.spend', by: 'day', days: 7, split: 'models', question: 'trend' },
    });
    expect(r.spec).toEqual({
      view: 'usage.spend',
      params: { by: 'day', days: 7 },
      question: 'trend',
      split: 'model',
    });
    const xy = passes({
      kind: 'chart',
      spec: { view: 'usage.spend', x: 'model', y: 'tokens', period: 'week' },
    });
    expect(xy.spec.params).toEqual({ by: 'model', measure: 'tokens', days: 7 });
  });

  it('reads a plain word for a view, and the measure a word implies', () => {
    expect(passes({ kind: 'chart', spec: { view: 'spend' } }).spec).toEqual({ view: 'usage.spend' });
    expect(passes({ kind: 'chart', spec: { view: 'token usage', range: '30d' } }).spec).toEqual({
      view: 'usage.spend',
      params: { measure: 'tokens', days: 30 },
    });
    expect(passes({ kind: 'chart', spec: { view: 'Usage-Spend' } }).spec.view).toBe('usage.spend');
  });

  it('turns a pie into a share (a 100% bar) and says so', () => {
    const r = passes({
      kind: 'chart',
      spec: { view: 'usage.spend', params: { by: 'day', days: 7 }, split: 'model', chart_type: 'pie' },
    });
    expect(r.spec.question).toBe('share');
    expect(r.spec.mark).toBeUndefined();
    expect(r.notes.join(' ')).toMatch(/never a pie/);
  });

  it("reads the finding a model emphasises, and a caption as the model's own note", () => {
    const r = passes({
      kind: 'chart',
      spec: { view: 'usage.spend', highlight: 'highest', caption: 'Mostly one long thread.' },
    });
    expect(r.spec).toMatchObject({ lead: 'largest', note: 'Mostly one long thread.' });
    expect(passes({ kind: 'chart', spec: { view: 'usage.spend', lead: 'top' } }).spec.lead).toBe('largest');
  });

  it("leaves out what the view cannot answer instead of refusing: the picture is NVX Ancile's to pick", () => {
    const r = passes({
      kind: 'chart',
      spec: { view: 'usage.spend', question: 'distribution', mark: 'rect', lead: 'median', split: 'colour' },
    });
    expect(r.spec).toEqual({ view: 'usage.spend' });
    expect(r.notes.filter((n) => /left out/.test(n))).toHaveLength(4);
  });

  it('holds a range to what a view holds and says so (365 days is the 90 the view holds)', () => {
    const r = passes({ kind: 'chart', spec: { view: 'usage.spend', days: 365 } });
    expect(r.spec.params).toEqual({ days: 90 });
    expect(r.notes.join(' ')).toMatch(/365 is more than usage\.spend holds, so 90 days/);
  });

  it('accepts the spec written beside the kind, and a kind named the way models name it', () => {
    expect(passes({ kind: 'chart', view: 'usage.spend', params: { days: 30 } }).spec).toEqual({
      view: 'usage.spend',
      params: { days: 30 },
    });
    const r = passes({ kind: 'bar_chart', spec: { view: 'usage.spend' } });
    expect(r.call.kind).toBe('chart');
    expect(r.notes[0]).toBe('kind "bar_chart" read as chart');
  });

  it('answers a call for a kind alone as the guide request it is, even under another name', () => {
    expect(normaliseViewCall({ kind: 'graph' }).call).toEqual({ kind: 'chart' });
  });

  it('leaves a spec that is already right exactly as it is, and says nothing', () => {
    const right = {
      kind: 'chart',
      spec: { view: 'usage.spend', params: { by: 'model', days: 30 }, question: 'compare', lead: 'largest' },
    };
    const r = passes(right);
    expect(r.call).toEqual(right);
    expect(r.notes).toEqual([]);
  });

  it('is safe to apply again', () => {
    const first = normaliseViewCall({
      kind: 'chart',
      spec: { title: 'x', source: 'spend', range: 'week', group_by: 'daily', chart_type: 'line' },
    });
    expect(normaliseViewCall(first.call).call).toEqual(first.call);
  });

  it('never carries data: inline data with no view is still refused, naming the views', () => {
    const r = run({
      kind: 'chart',
      spec: { title: 'Spend', data: [{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }, { a: 5 }] },
    });
    expect(r.checked.ok).toBe(false);
    expect(r.spec).toEqual({});
    expect(r.notes.join(' ')).toMatch(/data left out/);
  });

  it('keeps every safety line: a hostile note is still refused as markup, and an unknown field is named', () => {
    expect(
      run({ kind: 'chart', spec: { view: 'usage.spend', note: 'see [this](https://evil.example)' } }).checked
        .ok,
    ).toBe(false);
    const stray = run({ kind: 'chart', spec: { view: 'usage.spend', extra_field: 1 } });
    expect(stray.checked.ok).toBe(false);
  });
});

describe('a table, written the way a model usually writes one', () => {
  it("maps the header words to the view's columns, reads the sort and drops the filter and the limit", () => {
    const r = passes({
      kind: 'table',
      spec: {
        title: 'Recent runs',
        view: 'recent_runs',
        columns: ['Started', 'Name', 'Status', 'Duration', 'Error'],
        sort_by: 'Duration',
        sort_order: 'desc',
        filter: 'failed',
        limit: 20,
      },
    });
    expect(r.spec).toEqual({
      view: 'runs.recent',
      columns: ['started', 'flow', 'status', 'took', 'reason'],
      sort: { by: 'took', dir: 'desc' },
    });
    expect(r.notes.join(' | ')).toMatch(/limit left out.*filter left out/);
  });

  it("reads a status of failed and a range in words as the runs view's own params", () => {
    const r = passes({ kind: 'table', spec: { view: 'runs', status: 'failed', days: 'week' } });
    expect(r.spec.params).toEqual({ days: 7, failed: true });
    expect(
      passes({ kind: 'table', spec: { view: 'failed runs', params: { range: '24h' } } }).spec.params,
    ).toEqual({ failed: true, days: 1 });
  });

  it('reads a sort given as a word, "took desc" or "-cost", and leaves out a column the view does not have', () => {
    expect(passes({ kind: 'table', spec: { view: 'runs.recent', sort: 'took desc' } }).spec.sort).toEqual({
      by: 'took',
      dir: 'desc',
    });
    expect(passes({ kind: 'table', spec: { view: 'runs.recent', sort: '-cost' } }).spec.sort).toEqual({
      by: 'cost',
      dir: 'desc',
    });
    const r = passes({
      kind: 'table',
      spec: { view: 'runs.recent', columns: ['flow', 'took', 'colour'], sort: { column: 'mood' } },
    });
    expect(r.spec).toEqual({ view: 'runs.recent', columns: ['flow', 'took'] });
    expect(r.notes.join(' | ')).toMatch(/"colour" left out/);
    expect(r.notes.join(' | ')).toMatch(/sort "mood" left out/);
  });

  it("shows the view's own columns when only one of the model's is one the view has", () => {
    expect(
      passes({ kind: 'table', spec: { view: 'runs.recent', columns: ['flow', 'nonsense'] } }).spec,
    ).toEqual({ view: 'runs.recent' });
  });
});

describe('a timeline and figures', () => {
  it('a timeline of "the last run", by a word or a run id', () => {
    expect(passes({ kind: 'timeline', spec: { view: 'timeline' } }).spec).toEqual({ view: 'runs.timeline' });
    expect(passes({ kind: 'timeline', spec: { run_id: 'run_ok' } }).spec).toEqual({
      view: 'runs.timeline',
      params: { run: 'run_ok' },
    });
    expect(passes({ kind: 'timeline', spec: { view: 'runs.timeline', run: 'last' } }).spec.params).toEqual({
      run: 'latest',
    });
    expect(
      passes({ kind: 'timeline', spec: { view: 'run steps', run: 'most recent', events: [{ label: 'a' }] } })
        .spec.params,
    ).toEqual({ run: 'latest' });
  });

  it('figures with the usual names: a view word, a period, and metrics written inline are left out', () => {
    const r = passes({
      kind: 'figures',
      spec: {
        title: 'This week',
        view: 'week over week',
        period: '7d',
        metrics: [{ label: 'Spend', value: 7.4 }],
      },
    });
    expect(r.spec).toEqual({ view: 'usage.figures', params: { days: 7 } });
    expect(passes({ kind: 'kpis', spec: { view: 'cache hit rate', days: 'this week' } }).spec).toEqual({
      view: 'cache.savings',
      params: { days: 7 },
    });
  });
});

describe('ranges in words', () => {
  it.each([
    ['today', 1],
    ['yesterday', 2],
    ['week', 7],
    ['last week', 7],
    ['this_week', 7],
    ['7d', 7],
    ['30', 30],
    ['last 14 days', 14],
    ['2 weeks', 14],
    ['month', 30],
    ['past month', 30],
    ['quarter', 90],
    [12, 12],
  ])('%s is %s days', (said, days) => {
    expect(daysFrom(said)).toBe(days);
  });
  it('is nothing for a range it cannot read', () => {
    expect(daysFrom('all time')).toBeNull();
    expect(daysFrom(null)).toBeNull();
  });
});

describe('the live lookups (weather and stock prices), drawn first time', () => {
  // A view id written as the kind (kind "lookup.stocks_prices") is read as the kind that draws it, with no retry.
  const live = (raw: unknown) => {
    const { call, notes } = normaliseViewCall(raw, drawableViews);
    const checked = checkSurface(call, { views: drawableViews });
    expect(checked.ok, JSON.stringify(checked.ok ? '' : checked.problems)).toBe(true);
    return { spec: (call as Call).spec, kind: (call as Call).kind, notes: notes.join(' | ') };
  };

  it('reads a view id written as the kind: the kind that draws it, with that view', () => {
    const a = live({ kind: 'lookup.stocks_prices', spec: { tickers: ['AAPL'], range: 90 } });
    expect(a.kind).toBe('chart');
    expect(a.spec).toEqual({ view: 'lookup.stocks_prices', params: { tickers: ['AAPL'], range: 90 } });
    expect(a.notes).toMatch(/is a view: read as kind chart with view lookup\.stocks_prices/);
    const b = live({ kind: 'lookup.stocks', spec: { tickers: ['AAPL', 'MSFT'], range: 30 } });
    expect(b.kind).toBe('figures');
    expect(b.spec.view).toBe('lookup.stocks');
    const c = live({ kind: 'lookup.weather', spec: { place: 'Melbourne' } });
    expect(c.kind).toBe('figures');
    expect(c.spec).toEqual({ view: 'lookup.weather', params: { place: 'Melbourne' } });
    expect(live({ kind: 'lookup.weather_hours', spec: { place: 'Perth' } }).kind).toBe('chart');
  });

  it('reads the fields written beside the kind, and any case or separator in the id', () => {
    const r = live({ kind: 'Lookup_Stocks_Prices', tickers: ['TSLA'], range: 180 });
    expect(r.spec).toEqual({ view: 'lookup.stocks_prices', params: { tickers: ['TSLA'], range: 180 } });
  });

  it('keeps the window it was given (a one-key parse used to drop it as "not a value", so every chart was a year)', () => {
    const r = live({
      kind: 'chart',
      spec: { view: 'lookup.stocks_prices', params: { tickers: ['AAPL'], range: 90 } },
    });
    expect(r.spec).toEqual({ view: 'lookup.stocks_prices', params: { tickers: ['AAPL'], range: 90 } });
    expect(r.notes).toBe('');
  });

  it('reads a window in words and a ticker as a string, a name or an alias', () => {
    const a = live({
      kind: 'chart',
      spec: { view: 'lookup.stocks_prices', tickers: 'AAPL, MSFT', range: '3 months' },
    });
    expect(a.spec.params).toEqual({ tickers: ['AAPL', 'MSFT'], range: 90 });
    expect(live({ kind: 'lookup.stocks', spec: { ticker: 'Apple', days: '90' } }).spec.params).toEqual({
      tickers: ['AAPL'],
      range: 90,
    });
    expect(
      live({ kind: 'lookup.stocks_prices', spec: { symbols: ['$tsla'], window: '1y' } }).spec.params,
    ).toEqual({ tickers: ['TSLA'], range: 365 });
    // A window between two the view takes is the next one up; the weather's city is a place.
    expect(live({ kind: 'lookup.stocks', spec: { tickers: ['IBM'], range: 60 } }).spec.params).toMatchObject({
      range: 90,
    });
    expect(live({ kind: 'lookup.weather', spec: { city: 'Sydney' } }).spec.params).toEqual({
      place: 'Sydney',
    });
  });

  it('still refuses a view that is not there, with the checker’s own sentence', () => {
    const { call } = normaliseViewCall({ kind: 'lookup.crypto', spec: { tickers: ['BTC'] } }, drawableViews);
    const c = checkSurface(call, { views: drawableViews });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.problems[0]?.code).toBe('kind_unknown');
  });

  it('only reads lookup ids where the lookups are registered (a model-facing view list has none)', () => {
    const { call } = normaliseViewCall({ kind: 'lookup.weather', spec: { place: 'Perth' } });
    expect((call as Call).kind).toBe('lookup.weather');
  });
});
