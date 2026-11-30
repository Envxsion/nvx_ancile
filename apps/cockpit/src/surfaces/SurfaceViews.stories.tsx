/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the data kinds of a surface
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §11 Part B
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every mark (sorted bars, a dot plot, a bar a day, a
 *           |  stack, a 100% share, a line with a rule, an area); a
 *           |  chart of one series and of seven; one with long and
 *           |  awkward names; one with no data, loading, stale after a
 *           |  failed refresh and failed; a table of 3, 300 and 10,000
 *           |  rows; a timeline whole and with a step that failed;
 *           |  figures that rose, fell and stayed; right to left; high
 *           |  contrast and Still. Night and Day come from the
 *           |  gallery, which draws every state in both.
 *  How      |  The real SurfaceHost with the data handed in (`seed`),
 *           |  so no story asks Core for anything. The hard data set
 *           |  puts the gallery's awkward strings in the names: the
 *           |  frame must hold them and nothing may leave it.
 * ------------------------------------------------------------------
 */

import {
  type RowsData,
  type SeriesData,
  SURFACE_VIEW_DEFS,
  type Surface,
  type ViewData,
  type ViewResult,
} from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Strings } from '../../testbed/gallery/types';
import { SurfaceHost } from './SurfaceHost';
import type { ViewSeed } from './useViewData';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const frame = (children: ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{children}</div>;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const NOW = '2026-11-24T04:32:00.000Z';

const surface = (kind: string, spec: Record<string, unknown>, over: Partial<Surface> = {}): Surface => ({
  id: 'sf_0123456789abcdef',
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
  created_at: NOW,
  answered_at: null,
  ...over,
});

const result = (
  view: string,
  data: ViewData,
  headline: string,
  over: Partial<ViewResult> = {},
): ViewResult => ({
  view,
  params: {},
  title: headline,
  data,
  headline,
  lead: null,
  as_of: NOW,
  truncated: false,
  private: false,
  text: '',
  ...over,
});

const host = (s: Surface, seed: ViewSeed) => frame(<SurfaceHost surface={s} seed={seed} />);

const MODELS = [
  'Sonnet 5.5',
  'Haiku 4.6',
  'Qwen3 32B',
  'Gemini 3 Flash',
  'Llama 4 Scout',
  'Mistral Large',
  'Other models',
];
const names = (hard: boolean, s: Strings) =>
  hard
    ? [cut(s.unbroken, 40), cut(s.model, 40), cut(s.german, 40), cut(s.marks, 40), 'Haiku 4.6', 'Qwen3 32B']
    : MODELS.slice(0, 5);

const spend = (hard: boolean, s: Strings): SeriesData => ({
  shape: 'series',
  x: { label: 'Model', kind: 'category' },
  y: { label: 'Spend', format: 'currency' },
  series: [
    {
      id: 'spend',
      label: 'Spend',
      points: names(hard, s).map((x, i) => ({ x, y: [4.82, 1.31, 0.64, 0.38, 0.21, 0.09][i] ?? 0.05 })),
    },
  ],
});

const days = (
  n: number,
  series: { label: string; at: (i: number) => number }[],
  stack?: 'stack',
): SeriesData => ({
  shape: 'series',
  x: { label: 'Day', kind: 'time', format: 'date' },
  y: { label: 'Spend', format: 'currency' },
  ...(stack && { stack }),
  series: series.map((s) => ({
    id: s.label,
    label: s.label,
    points: Array.from({ length: n }, (_, i) => ({
      x: `2026-11-${String(1 + i).padStart(2, '0')}`,
      y: Math.round(s.at(i) * 100) / 100,
    })),
  })),
});

const wave = (i: number) => 1.2 + Math.sin(i / 2.2) * 0.8 + (i === 9 ? 2.4 : 0);

const chart = (over: Record<string, unknown> = {}) => ({
  view: 'usage.spend',
  params: { by: 'model', days: 30 },
  ...over,
});
const byDay = (over: Record<string, unknown> = {}) => chart({ params: { by: 'day', days: 14 }, ...over });

const COLS: RowsData['columns'] = [
  { id: 'started', label: 'Started', format: 'date' },
  { id: 'flow', label: 'What', format: 'text', taint: true },
  { id: 'status', label: 'Status', format: 'text' },
  { id: 'took', label: 'Took', format: 'duration', align: 'end' },
  { id: 'cost', label: 'Cost', format: 'currency', align: 'end' },
];
const STATUS = ['succeeded', 'failed', 'succeeded', 'cancelled'];
const rows = (n: number, hard: boolean, s: Strings): RowsData => ({
  shape: 'rows',
  columns: COLS,
  total: n,
  rows: Array.from({ length: Math.min(n, 10_000) }, (_, i) => ({
    started: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T${String(8 + (i % 10)).padStart(2, '0')}:00`,
    flow: hard && i % 3 === 0 ? cut(s.unbroken, 60) : `Run number ${i}`,
    status: STATUS[i % 4] ?? 'succeeded',
    took: 1000 + ((i * 7919) % 90_000),
    cost: Math.round((i * 31) % 100) / 1000,
  })),
});
const runsSpec = { view: 'runs.recent', params: { days: 7 } };
const runsResult = (n: number, hard: boolean, s: Strings) =>
  result('runs.recent', rows(n, hard, s), `Recent runs, last 7 days: ${n} rows.`);

const T = (m: number) => `2026-11-24T08:12:${String(m).padStart(2, '0')}.000Z`;
const steps = (failed: boolean): ViewData => ({
  shape: 'events',
  events: [
    { id: 'a', at: T(0), end: T(2), label: 'Read the context', status: 'ok' },
    { id: 'b', at: T(2), end: T(30), label: 'Model answered', status: 'ok' },
    { id: 'c', at: T(30), end: T(33), label: 'Used fs_read', status: 'ok' },
    { id: 'd', at: T(33), end: T(41), label: 'Model answered', status: failed ? 'failed' : 'ok' },
    { id: 'e', at: T(41), label: 'Waited for your approval', status: 'waiting' },
  ],
});

const figs = (sign: 1 | -1 | 0, hard: boolean, s: Strings): ViewData => ({
  shape: 'figures',
  items: [
    {
      id: 'spend',
      label: hard ? cut(s.model, 30) : 'Spend',
      value: 7.36,
      format: 'currency',
      against: { label: 'last week', value: sign === 0 ? 7.36 : sign > 0 ? 5.9 : 9.1 },
      trend: [0.4, 0.9, 1.2, 0.7, 1.4, 1.6, 1.16],
    },
    {
      id: 'tokens',
      label: 'Tokens',
      value: 1_840_000,
      format: 'tokens',
      against: { label: 'last week', value: sign === 0 ? 1_840_000 : sign > 0 ? 1_400_000 : 2_300_000 },
    },
    {
      id: 'answers',
      label: 'Answers',
      value: 212,
      format: 'number',
      against: { label: 'last week', value: sign === 0 ? 212 : sign > 0 ? 188 : 260 },
    },
  ],
});

export default defineStories({
  id: 'surfaces.views',
  title: 'Surface views',
  minTile: [300, 640],
  maturity: 'draft',
  meta: { layer: 1, intent: 'read', attention: 'low', loaded: 'small' },
  states: {
    loading: () => host(surface('chart', chart()), { state: 'loading' }),
    empty: () =>
      host(surface('chart', chart()), {
        result: result(
          'usage.spend',
          { ...spend(false, {} as Strings), series: [{ id: 'spend', label: 'Spend', points: [] }] },
          'Spend by model, last 30 days',
        ),
      }),
    error: () =>
      host(surface('chart', chart()), {
        state: 'error',
        error: 'usage.spend did not answer in 4 seconds. Try a shorter range, or try again in a moment.',
      }),
    partial: (ctx) =>
      host(surface('chart', chart()), {
        result: result(
          'usage.spend',
          spend(ctx.hard, ctx.str),
          'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
          { as_of: '2026-11-24T03:10:00.000Z' },
        ),
        state: 'error',
        error: 'Core is not answering.',
      }),
    cancelled: na('A view is read, not run: there is nothing to stop part way.'),
    offline: () =>
      host(surface('chart', chart()), {
        state: 'error',
        error: 'NVX Ancile is not running, so this cannot be read. Start it, then try again.',
      }),
    private: (ctx) =>
      host(surface('chart', chart(), { private: true }), {
        result: result(
          'usage.spend',
          spend(ctx.hard, ctx.str),
          'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
          { private: true },
        ),
      }),
    noKey: na('Reading a view calls no model, so there is no key to be missing.'),
    overBudget: na('Reading a view calls no model, so it spends nothing.'),
    modelUnavailable: na('Reading a view calls no model, so no model can be unavailable.'),

    'bars-sorted': (ctx) =>
      host(surface('chart', chart({ lead: 'largest' })), {
        result: result(
          'usage.spend',
          spend(ctx.hard, ctx.str),
          'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
          { lead: 'largest' },
        ),
      }),
    'dot-plot': (ctx) =>
      host(surface('chart', chart({ mark: 'dot' })), {
        result: result(
          'usage.spend',
          spend(ctx.hard, ctx.str),
          'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
        ),
      }),
    heatmap: () =>
      host(surface('chart', { view: 'usage.rhythm', params: { days: 28 }, question: 'density' }), {
        result: result(
          'usage.rhythm',
          SURFACE_VIEW_DEFS.find((v) => v.id === 'usage.rhythm')?.sample as ViewData,
          'The busiest time is Tue 1 pm, with 8 answers, 6% of answers.',
        ),
      }),
    'bars-by-day': () =>
      host(surface('chart', byDay({ mark: 'bar' })), {
        result: result(
          'usage.spend',
          days(14, [{ label: 'Spend', at: wave }]),
          'The highest day was 10 Nov at $4.36.',
        ),
      }),
    'bars-stacked': () =>
      host(surface('chart', byDay({ mark: 'bar', split: 'model' })), {
        result: result(
          'usage.spend',
          days(
            14,
            [
              { label: 'Sonnet 5.5', at: (i) => wave(i) * 0.6 },
              { label: 'Haiku 4.6', at: (i) => wave(i) * 0.3 },
              { label: 'Other models', at: () => 0.2 },
            ],
            'stack',
          ),
          'Spend by day, split by model.',
        ),
      }),
    'share-100': () =>
      host(surface('chart', byDay({ question: 'share', split: 'model' })), {
        result: result(
          'usage.spend',
          days(
            10,
            [
              { label: 'Sonnet 5.5', at: (i) => 1 + (i % 4) },
              { label: 'Haiku 4.6', at: (i) => 2 - (i % 3) * 0.4 },
              { label: 'Other models', at: () => 0.5 },
            ],
            'stack',
          ),
          'The top 2 models are 87% of spend.',
        ),
      }),
    line: () =>
      host(surface('chart', byDay({ question: 'trend' })), {
        result: result(
          'usage.spend',
          days(14, [{ label: 'Spend', at: wave }]),
          'Spend is up 18% from the first half of the period to the second.',
        ),
      }),
    'line-with-rule': () =>
      host(surface('chart', byDay({ question: 'trend' })), {
        result: result(
          'usage.spend',
          { ...days(14, [{ label: 'Spend', at: wave }]), rules: [{ label: 'Budget', y: 3 }] },
          'Spend is up 18% from the first half of the period to the second.',
        ),
      }),
    area: () =>
      host(surface('chart', byDay({ mark: 'area', split: 'model' })), {
        result: result(
          'usage.spend',
          days(
            14,
            [
              { label: 'Sonnet 5.5', at: (i) => wave(i) * 0.6 },
              { label: 'Haiku 4.6', at: (i) => wave(i) * 0.3 },
            ],
            'stack',
          ),
          'Spend by day, split by model.',
        ),
      }),
    'one-series': () =>
      host(surface('chart', byDay({ question: 'trend' })), {
        result: result(
          'usage.spend',
          days(7, [{ label: 'Spend', at: (i) => 1 + i * 0.2 }]),
          'Spend is up 30% from the first half of the period to the second.',
        ),
      }),
    'seven-series': () =>
      host(surface('chart', byDay({ mark: 'bar', split: 'model' })), {
        result: result(
          'usage.spend',
          days(
            8,
            MODELS.map((label, k) => ({ label, at: (i: number) => 0.4 + ((i + k) % 4) * 0.3 })),
            'stack',
          ),
          'Spend by day, split by model.',
        ),
      }),
    'long-names': (ctx) =>
      host(surface('chart', chart()), {
        result: result('usage.spend', spend(true, ctx.str), cut(ctx.str.sentence, 120)),
      }),
    'with-note': (ctx) =>
      host(
        surface(
          'chart',
          chart({ note: cut(ctx.hard ? ctx.str.sentence : 'Mostly the long thread from Monday.', 130) }),
        ),
        {
          result: result(
            'usage.spend',
            spend(ctx.hard, ctx.str),
            'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
          ),
        },
      ),

    'table-3': (ctx) => host(surface('table', runsSpec), { result: runsResult(3, ctx.hard, ctx.str) }),
    'table-300': (ctx) => host(surface('table', runsSpec), { result: runsResult(300, ctx.hard, ctx.str) }),
    'table-10000': (ctx) =>
      host(surface('table', runsSpec), { result: runsResult(10_000, ctx.hard, ctx.str) }),
    'table-cut': (ctx) =>
      host(surface('table', runsSpec), {
        result: {
          ...runsResult(500, ctx.hard, ctx.str),
          truncated: true,
          data: { ...rows(500, ctx.hard, ctx.str), total: 820 },
        },
      }),
    'table-empty': () =>
      host(surface('table', runsSpec), {
        result: result(
          'runs.recent',
          { shape: 'rows', columns: COLS, rows: [], total: 0 },
          'Recent runs, last 7 days: 0 rows.',
        ),
      }),

    timeline: () =>
      host(surface('timeline', { view: 'runs.timeline', params: { run: 'latest' } }), {
        result: result('runs.timeline', steps(false), 'What the latest run did: 5 steps.'),
      }),
    'timeline-failed': () =>
      host(surface('timeline', { view: 'runs.timeline', params: { run: 'latest' } }), {
        result: result('runs.timeline', steps(true), 'What the latest run did: 5 steps, 1 failed.'),
      }),
    'timeline-empty': () =>
      host(surface('timeline', { view: 'runs.timeline', params: { run: 'latest' } }), {
        result: result('runs.timeline', { shape: 'events', events: [] }, 'What the latest run did: 0 steps.'),
      }),

    'figures-up': (ctx) =>
      host(surface('figures', { view: 'usage.figures', params: { days: 7 } }), {
        result: result('usage.figures', figs(1, ctx.hard, ctx.str), 'Spend is up 25% on last week.'),
      }),
    'figures-down': (ctx) =>
      host(surface('figures', { view: 'usage.figures', params: { days: 7 } }), {
        result: result('usage.figures', figs(-1, ctx.hard, ctx.str), 'Spend is down 19% on last week.'),
      }),
    'figures-same': (ctx) =>
      host(surface('figures', { view: 'usage.figures', params: { days: 7 } }), {
        result: result('usage.figures', figs(0, ctx.hard, ctx.str), 'Spend is the same as last week.'),
      }),

    'right-to-left': () =>
      frame(
        <div dir="rtl">
          <SurfaceHost
            surface={surface('chart', chart())}
            seed={{
              result: result(
                'usage.spend',
                {
                  ...spend(false, {} as Strings),
                  series: [
                    {
                      id: 's',
                      label: 'الإنفاق',
                      points: [
                        { x: 'نموذج كبير', y: 4.8 },
                        { x: 'نموذج صغير', y: 1.3 },
                        { x: 'نموذج آخر', y: 0.6 },
                      ],
                    },
                  ],
                },
                'النموذج الكبير هو الأكبر.',
              ),
            }}
          />
        </div>,
      ),
    'high-contrast': () =>
      frame(
        <Attr name="data-contrast" value="high">
          <SurfaceHost
            surface={surface('chart', byDay())}
            seed={{
              result: result(
                'usage.spend',
                days(14, [{ label: 'Spend', at: wave }]),
                'The highest day was 10 Nov at $4.36.',
              ),
            }}
          />
        </Attr>,
      ),
    'reduced-motion': () =>
      frame(
        <Attr name="data-motion" value="reduced">
          <SurfaceHost
            surface={surface('chart', chart())}
            seed={{
              result: result(
                'usage.spend',
                spend(false, {} as Strings),
                'Sonnet 5.5 is the largest at $4.82, 66% of spend.',
              ),
            }}
          />
        </Attr>,
      ),
  },
});
