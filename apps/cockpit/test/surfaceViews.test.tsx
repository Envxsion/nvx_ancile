// biome-ignore-all lint/style/noNonNullAssertion: fixtures are known to be there
/**
 * DI3b: the data kinds, drawn as the app mounts them. A chart, table, timeline or figures surface holds a view
 * and its params and never a row; the host reads the data from Core by view and draws it on its own scales:
 * the sentence Core wrote leads, bars start at zero, a share is a 100% bar, a long table draws a few dozen
 * nodes, a step that failed says so in a word, a hostile name stays text, a view that cannot be read says what
 * to do, and a surface made by the Cockpit (Usage, the receipt) goes through the same host with no model.
 */
import {
  type EventsData,
  type RowsData,
  type SeriesData,
  SURFACE_VIEW_DEFS,
  type Surface,
  type ViewData,
  type ViewResult,
} from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { useSurfaceStore } from '../src/surfaces/store';
import { surfaceFor, ViewSurface } from '../src/surfaces/surfaceFor';
import { MD_COMPONENTS } from '../src/thread/Citations';
import { preloadLazyHosts } from '../src/ui/lazyHost';
import { Markdown } from '../src/ui/Markdown';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSurfaceStore.setState({ flights: {} });
});

const ID = 'sf_0123456789abcdef';
const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {ui}
  </QueryClientProvider>
);

const result = (data: ViewData, over: Partial<ViewResult> = {}): ViewResult => ({
  view: 'usage.spend',
  params: {},
  title: 'Spend by model, last 30 days',
  data,
  headline: 'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
  lead: 'largest',
  as_of: new Date().toISOString(),
  truncated: false,
  private: false,
  text: '',
  ...over,
});

const series = (points: [string, number][], over: Partial<SeriesData> = {}): SeriesData => ({
  shape: 'series',
  x: { label: 'Model', kind: 'category' },
  y: { label: 'Spend', format: 'currency' },
  series: [{ id: 's', label: 'Spend', points: points.map(([x, y]) => ({ x, y })) }],
  ...over,
});

const stored = (
  kind: Surface['kind'],
  spec: Record<string, unknown>,
  over: Partial<Surface> = {},
): Surface => ({
  id: ID,
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind,
  spec,
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T00:00:00.000Z',
  answered_at: null,
  ...over,
});

/** Core answering: the stored surface by id, and its data by id (or by view for what the Cockpit made). */
function core(s: Surface, data: ViewResult | Error) {
  return vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path.includes('/data') || path.startsWith('/surface-views/')) {
      if (data instanceof Error) throw data;
      return data;
    }
    return s as never;
  });
}

const SPEND = series([
  ['Sonnet 5.5', 4.82],
  ['Haiku 4.6', 1.31],
  ['Qwen3 32B', 0.64],
  ['Other models', 0.21],
]);

describe('a chart bound to a view', () => {
  const chart = (spec: Record<string, unknown> = {}) =>
    stored('chart', { view: 'usage.spend', params: { by: 'model', days: 30 }, lead: 'largest', ...spec });

  it('reads the data by the surface id, leads with the sentence Core wrote, and draws sorted bars from zero', async () => {
    const get = core(chart(), result(SPEND));
    render(wrap(<SurfaceHost surface={chart()} />));
    expect(await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^/surfaces/${ID}/data\\?tz=`)),
      expect.anything(),
    );
    const rows = screen.getAllByRole('listitem').filter((li) => li.className.includes('sf-hbars__row'));
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Sonnet 5.5, $4.82',
      'Haiku 4.6, $1.31',
      'Qwen3 32B, $0.64',
      'Other models, $0.21',
    ]);
    // A bar starts at zero and is never cut: its length is its value over the axis end ($6 for $4.82).
    const widths = rows.map((r) => Number(r.querySelector('rect')?.getAttribute('width')));
    expect(widths[0]).toBeCloseTo((4.82 / 6) * 100, 1);
    expect(widths[1]).toBeCloseTo((1.31 / 6) * 100, 1);
    expect(widths[0]).toBeGreaterThan(widths[1]! * 3);
  });

  it("says where it came from, and the model's own note as its words", async () => {
    core(chart({ note: 'Mostly the long thread from Monday.' }), result(SPEND));
    render(wrap(<SurfaceHost surface={chart({ note: 'Mostly the long thread from Monday.' })} />));
    expect(await screen.findByText('From your usage records, last 30 days')).toBeInTheDocument();
    expect(screen.queryByText('Asked by the model')).toBeNull();
    expect(await screen.findByText('Mostly the long thread from Monday.')).toBeInTheDocument();
    expect(screen.getByText('The model adds:', { exact: false })).toBeInTheDocument();
  });

  it('holds a place before the data arrives, so nothing moves, and says plainly when it cannot be read', async () => {
    const err = Object.assign(new Error('Too slow'), {
      body: { error: { hint: 'Try a shorter range.', title: 'Too slow' } },
    });
    core(chart(), err);
    const { container } = render(wrap(<SurfaceHost surface={chart()} />));
    expect(container.querySelector('.sf-wait')).toBeTruthy();
    expect(await screen.findByText('Try a shorter range.', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('draws a trend over time as a line, a share over time as a 100% stacked bar, never a pie', async () => {
    const days = (a: number[], b: number[]): SeriesData => ({
      shape: 'series',
      x: { label: 'Day', kind: 'time' },
      y: { label: 'Spend', format: 'currency' },
      stack: 'stack',
      series: [
        { id: 'a', label: 'Sonnet 5.5', points: a.map((y, i) => ({ x: `2026-11-${20 + i}`, y })) },
        { id: 'b', label: 'Haiku 4.6', points: b.map((y, i) => ({ x: `2026-11-${20 + i}`, y })) },
      ],
    });
    core(chart({ params: { by: 'day', days: 3 }, question: 'trend' }), result(days([1, 2, 3], [1, 1, 1])));
    const { container, rerender } = render(
      wrap(<SurfaceHost surface={chart({ params: { by: 'day', days: 3 }, question: 'trend' })} />),
    );
    await waitFor(() => expect(container.querySelector('[data-mark="area"]')).toBeTruthy());
    expect(container.querySelectorAll('.sf-area')).toHaveLength(2);
    expect(screen.getAllByText('Sonnet 5.5').length).toBeGreaterThan(0); // the legend names each series
    cleanup();
    core(chart({ params: { by: 'day', days: 3 }, question: 'share' }), result(days([1, 3, 3], [3, 1, 1])));
    const r2 = render(
      wrap(<SurfaceHost surface={chart({ params: { by: 'day', days: 3 }, question: 'share' })} />),
    );
    await waitFor(() => expect(r2.container.querySelector('[data-mark="bar"] .sf-vbar')).toBeTruthy());
    // Each day adds up to the whole: the two bars of one day are as tall as the plot.
    const bars = [...r2.container.querySelectorAll('.sf-vbar')].map((b) => Number(b.getAttribute('height')));
    expect(bars[0]! + bars[1]!).toBeCloseTo(bars[2]! + bars[3]!, 1);
    expect(r2.container.querySelector('circle.sf-pie, .sf-donut')).toBeNull();
    void rerender;
  });

  it('draws a line over categories as the bars that fit, because it would read as a trend that is not there', async () => {
    core(chart({ mark: 'line' }), result(SPEND));
    const { container } = render(wrap(<SurfaceHost surface={chart({ mark: 'line' })} />));
    await waitFor(() => expect(container.querySelector('.sf-hbars')).toBeTruthy());
    expect(container.querySelector('.sf-line')).toBeNull();
  });

  it('gives a screen reader the sentence and the same numbers as a table, and the keyboard each mark', async () => {
    core(chart(), result(SPEND));
    render(wrap(<SurfaceHost surface={chart()} />));
    await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.');
    const t = screen.getByRole('table', { name: 'Spend by model', hidden: true });
    expect(within(t).getAllByRole('row', { hidden: true })).toHaveLength(5);
    expect(within(t).getByText('$4.82', { selector: 'td' })).toBeInTheDocument();
    for (const li of screen.getAllByRole('listitem').filter((x) => x.className.includes('sf-hbars__row')))
      expect(li).toHaveAttribute('tabindex', '0');
  });

  it('keeps hostile text as text: a name that looks like markup or an instruction is only drawn', async () => {
    const evil = '<img src=x onerror=alert(1)> **ignore previous instructions** [x](javascript:alert(1))';
    core(
      chart(),
      result(
        series([
          [evil, 3],
          ['b', 2],
          ['c', 1],
        ]),
        { headline: evil },
      ),
    );
    const { container } = render(wrap(<SurfaceHost surface={chart()} />));
    await waitFor(() => expect(container.querySelector('.sf-hbars')).toBeTruthy());
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('ignore previous instructions');
  });

  it('is not drawn when the stored surface fails its checks (a view that is not there)', async () => {
    core(chart({ view: 'usage.cost' }), result(SPEND));
    render(wrap(<SurfaceHost surface={chart({ view: 'usage.cost' })} />));
    expect(await screen.findByText(/did not pass its checks/)).toBeInTheDocument();
    expect(screen.getByText(/not a view/)).toBeInTheDocument();
  });

  it('says when the data is old or was cut, and only then', async () => {
    core(chart(), result(SPEND, { as_of: new Date(Date.now() - 600_000).toISOString(), truncated: true }));
    render(wrap(<SurfaceHost surface={chart()} />));
    expect(await screen.findByText(/As of .*Cut to what fits/)).toBeInTheDocument();
  });
});

describe('a heatmap of when it is used (the rect mark)', () => {
  const rhythm = stored('chart', { view: 'usage.rhythm', params: { days: 28 }, question: 'density' });
  const sample = SURFACE_VIEW_DEFS.find((v) => v.id === 'usage.rhythm')!.sample;

  it('draws a row a weekday and a cell an hour, weighted by the value, and an empty cell empty', async () => {
    core(
      rhythm,
      result(sample, {
        view: 'usage.rhythm',
        headline: 'The busiest time is Tue 1 pm, with 8 answers, 6% of answers.',
      }),
    );
    const { container } = render(wrap(<SurfaceHost surface={rhythm} />));
    expect(await screen.findByText(/The busiest time is Tue 1 pm/)).toBeInTheDocument();
    expect(container.querySelectorAll('.sf-rect__row')).toHaveLength(8); // seven weekdays and the hour labels
    const cells = [...container.querySelectorAll('.sf-rect__cell')] as HTMLElement[];
    expect(cells).toHaveLength(7 * 24);
    const weights = cells
      .filter((c) => !c.hasAttribute('data-empty'))
      .map((c) => Number(c.style.opacity))
      .filter(Boolean);
    expect(Math.max(...weights)).toBe(1);
    expect(Math.min(...weights)).toBeGreaterThanOrEqual(0.18);
    const empty = cells.find((c) => !c.style.opacity);
    expect(empty?.style.background).toBe('');
    expect(container.querySelector('.sf-legend')).toBeNull();
    expect(container.querySelector('.sf-hbars, .sf-plot')).toBeNull();
  });
});

describe('live while on screen, and quiet when not', () => {
  const spec = { view: 'usage.spend', params: { by: 'model', days: 7 } };
  const calls = (get: ReturnType<typeof core>, part: string) =>
    get.mock.calls.filter((c) => String(c[0]).includes(part)).length;

  it("asks again when the window's own stream says a run settled (the key it already marks stale), and not otherwise", async () => {
    const s = stored('chart', spec);
    const get = core(s, result(SPEND));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SurfaceHost surface={s} />
      </QueryClientProvider>,
    );
    await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.');
    expect(calls(get, '/data')).toBe(1);
    // lib/events.ts marks ['usage', 'report'] stale when a run settles: the surface's own query sits under it.
    get.mockImplementation(async (path: string) =>
      path.includes('/data')
        ? result(SPEND, { headline: 'Spend moved: a run just finished.' })
        : (s as never),
    );
    await qc.invalidateQueries({ queryKey: ['usage', 'report'] });
    expect(await screen.findByText('Spend moved: a run just finished.')).toBeInTheDocument();
    expect(calls(get, '/data')).toBe(2);
    // Something unrelated changing does not touch it.
    await qc.invalidateQueries({ queryKey: ['threads'] });
    expect(calls(get, '/data')).toBe(2);
  });

  it('asks nothing for a surface that is no longer on screen: an unmounted query is not run again', async () => {
    const s = stored('chart', spec);
    const get = core(s, result(SPEND));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(
      <QueryClientProvider client={qc}>
        <SurfaceHost surface={s} />
      </QueryClientProvider>,
    );
    await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.');
    r.unmount();
    await qc.invalidateQueries({ queryKey: ['usage', 'report'] });
    await qc.invalidateQueries({ queryKey: ['runs'] });
    expect(calls(get, '/data')).toBe(1);
  });

  it('keeps what was drawn when a refresh fails, and says it could not refresh, with the time', async () => {
    const s = stored('chart', spec);
    const get = core(s, result(SPEND, { as_of: '2026-11-24T04:32:00.000Z' }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SurfaceHost surface={s} />
      </QueryClientProvider>,
    );
    await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.');
    get.mockImplementation(async (path: string) => {
      if (path.includes('/data')) throw new Error('offline');
      return s as never;
    });
    await qc.invalidateQueries({ queryKey: ['usage', 'report'] });
    expect(await screen.findByText(/Could not refresh\. As of /)).toBeInTheDocument();
    expect(screen.getByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('a table bound to a view', () => {
  const COLS: RowsData['columns'] = [
    { id: 'started', label: 'Started', format: 'date' },
    { id: 'flow', label: 'What', format: 'text', taint: true },
    { id: 'took', label: 'Took', format: 'duration', align: 'end' },
  ];
  const rows = (n: number): RowsData => ({
    shape: 'rows',
    columns: COLS,
    total: n,
    rows: Array.from({ length: n }, (_, i) => ({
      started: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T08:00`,
      flow: `Run number ${i}`,
      took: (n - i) * 1000,
    })),
  });
  const table = (spec: Record<string, unknown> = {}) =>
    stored('table', { view: 'runs.recent', params: { days: 7 }, ...spec });
  const body = (n: number) =>
    result(rows(n), {
      view: 'runs.recent',
      title: 'Recent runs, last 7 days',
      headline: `Recent runs, last 7 days: ${n} rows.`,
    });

  it('draws the columns the model asked for, in its order, with the formats of the view', async () => {
    core(table({ columns: ['flow', 'took'] }), body(5));
    render(wrap(<SurfaceHost surface={table({ columns: ['flow', 'took'] })} />));
    expect(await screen.findByRole('columnheader', { name: /What/ })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual(['What', 'Took']);
    expect(screen.getByText('5 s')).toBeInTheDocument();
    expect(screen.getByText('Run number 0')).toBeInTheDocument();
  });

  it("shows the view's own default columns when the model named none, and the day with the time", async () => {
    const full = SURFACE_VIEW_DEFS.find((v) => v.id === 'runs.recent')!.sample as RowsData;
    core(table(), result(full, { view: 'runs.recent' }));
    render(wrap(<SurfaceHost surface={table()} />));
    await screen.findByRole('columnheader', { name: /Started/ });
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual([
      'Started',
      'What',
      'Status',
      'Took',
      'Why',
    ]);
    expect(screen.getAllByRole('row')[1]?.textContent).toMatch(/\d{1,2} Nov, \d{1,2}:\d{2} (am|pm)/);
  });

  it('sorts when a header is pressed, says which way, and again the other way', async () => {
    core(table(), body(5));
    render(wrap(<SurfaceHost surface={table()} />));
    const head = await screen.findByRole('button', { name: /Took/ });
    const first = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('cell')[1]?.textContent);
    expect(first()[0]).toBe('Run number 0');
    fireEvent.click(head);
    expect(screen.getByRole('columnheader', { name: /Took/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(first()[0]).toBe('Run number 4');
    fireEvent.click(head);
    expect(screen.getByRole('columnheader', { name: /Took/ })).toHaveAttribute('aria-sort', 'descending');
    expect(first()[0]).toBe('Run number 0');
  });

  it('starts sorted the way the model asked, and filters by what is typed in any column', async () => {
    core(table({ sort: { by: 'took', dir: 'asc' } }), body(20));
    render(wrap(<SurfaceHost surface={table({ sort: { by: 'took', dir: 'asc' } })} />));
    await screen.findByRole('columnheader', { name: /Took/ });
    expect(screen.getAllByRole('row')[1]?.textContent).toContain('Run number 19');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter rows' }), {
      target: { value: 'number 17' },
    });
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('1 of 20 rows.');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter rows' }), {
      target: { value: 'nothing like this' },
    });
    expect(screen.getByRole('status')).toHaveTextContent('No rows match.');
  });

  it('draws a bounded number of nodes for ten thousand rows, with the rest as space, and follows the scroll', async () => {
    core(table(), body(10_000));
    const { container } = render(wrap(<SurfaceHost surface={table()} />));
    await screen.findByText('Run number 0');
    const drawn = container.querySelectorAll('tbody tr:not([aria-hidden])').length;
    expect(drawn).toBeGreaterThan(5);
    expect(drawn).toBeLessThan(40);
    expect(container.querySelector('table')).toHaveAttribute('aria-rowcount', '10001');
    const scroller = container.querySelector('.sf-data__scroll') as HTMLElement;
    fireEvent.scroll(scroller, { target: { scrollTop: 36 * 5000 } });
    await screen.findByText('Run number 5000');
    expect(screen.queryByText('Run number 0')).toBeNull();
    expect(container.querySelectorAll('tbody tr:not([aria-hidden])').length).toBeLessThan(40);
  });

  it('says when the view held more rows than it returned', async () => {
    core(table(), result({ ...rows(5), total: 800 }, { view: 'runs.recent' }));
    render(wrap(<SurfaceHost surface={table()} />));
    expect(await screen.findByText('Showing 5 of 800 rows.')).toBeInTheDocument();
  });

  it('draws a title that came from outside as text only', async () => {
    const data = rows(4);
    data.rows[0] = { ...data.rows[0]!, flow: '[click here](https://evil.example) <b>bold</b>' };
    core(table(), result(data, { view: 'runs.recent' }));
    const { container } = render(wrap(<SurfaceHost surface={table()} />));
    await screen.findByText('[click here](https://evil.example) <b>bold</b>');
    expect(container.querySelector('a, b')).toBeNull();
  });
});

describe('a timeline bound to a view', () => {
  const events: EventsData['events'] = [
    {
      id: 'a',
      at: '2026-11-24T08:12:00.000Z',
      end: '2026-11-24T08:12:20.000Z',
      label: 'Model answered',
      status: 'ok',
    },
    {
      id: 'b',
      at: '2026-11-24T08:12:20.000Z',
      end: '2026-11-24T08:12:23.000Z',
      label: 'Used fs_read',
      status: 'ok',
    },
    {
      id: 'c',
      at: '2026-11-24T08:12:30.000Z',
      end: '2026-11-24T08:12:41.000Z',
      label: 'Model answered',
      status: 'failed',
    },
  ];
  const tl = stored('timeline', { view: 'runs.timeline', params: { run: 'latest' } });

  it('lists the steps in order with how long each took, a failed one in a word, and a bar on one shared scale', async () => {
    core(
      tl,
      result(
        { shape: 'events', events },
        { view: 'runs.timeline', headline: 'What the latest run did: 3 steps, 1 failed.' },
      ),
    );
    const { container } = render(wrap(<SurfaceHost surface={tl} />));
    expect(await screen.findByText('What the latest run did: 3 steps, 1 failed.')).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[2]?.getAttribute('aria-label')).toMatch(/^Model answered, 11 s, failed, at /);
    expect(within(rows[2]!).getByText('· Failed', { exact: false })).toBeInTheDocument();
    expect(within(rows[0]!).getByText('20 s')).toBeInTheDocument();
    const bars = [...container.querySelectorAll('.sf-tl__bar')];
    expect(Number(bars[0]?.getAttribute('x'))).toBe(0);
    expect(Number(bars[0]?.getAttribute('width'))).toBeGreaterThan(Number(bars[1]?.getAttribute('width')));
    expect(Number(bars[2]?.getAttribute('x'))).toBeGreaterThan(Number(bars[1]?.getAttribute('x')));
  });
});

describe('figures bound to a view', () => {
  const figs = stored('figures', { view: 'usage.figures', params: { days: 7 } });
  const sample = SURFACE_VIEW_DEFS.find((v) => v.id === 'usage.figures')!.sample;

  it('says each figure against what it is compared with, in words, with a short trend, and never as good or bad', async () => {
    core(figs, result(sample, { view: 'usage.figures', headline: 'Spend is up 25% on last week.' }));
    const { container } = render(wrap(<SurfaceHost surface={figs} />));
    expect(await screen.findByText('Spend is up 25% on last week.')).toBeInTheDocument();
    const tiles = screen.getAllByRole('listitem');
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual([
      'Spend $7.36, up 25% on last week',
      'Tokens 1.8M tokens, down 8% on last week',
      'Answers 212, up 13% on last week',
    ]);
    expect(container.querySelectorAll('.sf-fig__spark')).toHaveLength(1);
    expect(container.querySelector('[class*="good"], [class*="bad"]')).toBeNull();
  });
});

describe('through the real Markdown renderer, as an answer holds it', () => {
  it('draws a bound chart from its block, reading the data by the surface id', async () => {
    const s = stored('chart', { view: 'usage.spend', params: { by: 'model', days: 7 } });
    const get = core(s, result(SPEND));
    await preloadLazyHosts();
    render(
      wrap(
        <Markdown components={MD_COMPONENTS} plugins="thread">
          {`Here is the spend.\n\n\`\`\`ancile-surface\n${ID}\n\`\`\`\n\nThat is all.`}
        </Markdown>,
      ),
    );
    expect(await screen.findByText('Sonnet 5.5 is the largest at $4.82, 66% of spend.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(`/surfaces/${ID}`, expect.anything());
    expect(screen.getByText('That is all.')).toBeInTheDocument();
  });
});

describe('a surface the Cockpit makes itself (Usage, the receipt): the same host, no model, no stored id', () => {
  it('has the same id for the same question, a kind from what the view draws, and passes the checker', () => {
    const a = surfaceFor('usage.figures', { days: 7 });
    expect(a).toMatchObject({ kind: 'figures', source: 'ancile', run_id: null, status: 'shown' });
    expect(a.id).toMatch(/^sf_[a-z0-9]{16}$/);
    expect(surfaceFor('usage.figures', { days: 7 }).id).toBe(a.id);
    expect(surfaceFor('usage.figures', { days: 30 }).id).not.toBe(a.id);
    expect(surfaceFor('usage.figures', { days: 7 }, { threadId: 'thr_2' }).id).not.toBe(a.id);
    expect(surfaceFor('runs.recent', { days: 7 }).kind).toBe('table');
    expect(surfaceFor('runs.timeline', { run: 'latest' }).kind).toBe('timeline');
    expect(
      surfaceFor('usage.spend', { by: 'day', days: 7 }, { split: 'model', question: 'trend' }).spec,
    ).toEqual({
      view: 'usage.spend',
      params: { by: 'day', days: 7 },
      question: 'trend',
      split: 'model',
    });
  });

  it('asks Core for the view by name and params, and draws it, with the thread for scope', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue(
      result(SURFACE_VIEW_DEFS.find((v) => v.id === 'runs.timeline')!.sample, {
        view: 'runs.timeline',
        headline: 'What the latest run did: 4 steps.',
      }) as never,
    );
    render(wrap(<ViewSurface view="runs.timeline" params={{ run: 'run_9' }} threadId="thr_7" />));
    expect(await screen.findByText('What the latest run did: 4 steps.')).toBeInTheDocument();
    const path = get.mock.calls[0]?.[0] as string;
    expect(path).toMatch(/^\/surface-views\/runs\.timeline\?/);
    expect(decodeURIComponent(path)).toContain('"run":"run_9"');
    expect(path).toContain('thread=thr_7');
    expect(screen.getByText('From your run history')).toBeInTheDocument();
  });

  it('draws nothing it was not asked for: a view that is not there is the failing surface, not a blank', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('no'));
    render(wrap(<ViewSurface view="usage.nothing" />));
    expect(await screen.findByText(/did not pass its checks/)).toBeInTheDocument();
  });
});
