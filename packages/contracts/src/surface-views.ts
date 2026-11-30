/**
 * ------------------------------------------------------------------
 *  Title    |  The views a surface can name
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §3.3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say, in one place both Core and the Cockpit read, what
 *           |  each view is: its params, its shape, the findings and
 *           |  marks it supports, its columns, how much it may return,
 *           |  who may be given a digest of it, the phrases that name
 *           |  it, and a sample for the gallery and the tests.
 *  How      |  A ViewDef is declarative: no query lives here. Core
 *           |  attaches the query (`registerView(def, run)` in
 *           |  services/core/src/surfaces/views), and refuses a def with
 *           |  no params schema, row cap, private rule, sample or text
 *           |  form. The checker reads the same defs, so a spec naming a
 *           |  view that does not exist, a param it does not take, a
 *           |  mark the shape does not suit or a finding the view cannot
 *           |  compute is refused with the sentence that fixes it.
 *  Note     |  The first views read what features already keep: the
 *           |  usage ledger, the run ledger and its steps, and the
 *           |  cache ledger. Names are the design's, confirmed against
 *           |  each store in the build.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import {
  type ChartMark,
  VIEW_LIMITS,
  type ViewColumn,
  type ViewData,
  type ViewFinding,
  type ViewShape,
} from './surface-view';

/** The four data kinds that draw a view. */
export const VIEW_KINDS = ['chart', 'table', 'timeline', 'figures'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export interface ViewDef {
  /** `area.name`, lower case: the name a model writes. */
  id: string;
  title: string;
  shape: ViewShape;
  /** The kinds that can draw it (a series draws as a chart; rows as a table; events as a timeline). */
  kinds: readonly ViewKind[];
  /** The params, strict: a param it does not take is named. Defaults fill what a model leaves out. */
  params: z.ZodType<Record<string, unknown>>;
  /** One line for the guide: the id and what it takes. */
  paramsGuide: string;
  /** The findings Core can write a sentence for, from this view's data. */
  findings: readonly ViewFinding[];
  /** The marks that suit a series view (first is the default for a chart with no question). */
  marks: readonly ChartMark[];
  /** How a chart of this view may split its series, when it can. */
  splits?: readonly string[];
  /** A series view whose series are the rows of a grid and whose points are its columns (a heatmap): findings read cells. */
  cells?: boolean;
  /** The mark when the person (or model) has not chosen: from the params. */
  defaultMark?: (params: Record<string, unknown>) => ChartMark;
  /** A rows view's columns, and which show by default. */
  columns?: readonly ViewColumn[];
  defaultColumns?: readonly string[];
  /** The most rows or points it returns. */
  rowCap: number;
  /** What a private notebook allows: a digest only for a model that runs on this computer, or never. */
  privateRule: 'digest_local_only' | 'never';
  /**
   * A live lookup (the weather, a stock's prices): the answer is a set of facts as they stand, so a figure needs nothing
   * to compare it with. Ancile's own bar draws these with no such rule; the thread's tool holds them to the same.
   */
  live?: boolean;
  /** Words a person types that name this view (Keystone matches them, with no model). */
  phrases: readonly string[];
  /** What it is, in words, for a given params: the text form and the history line. */
  describe(params: Record<string, unknown>): string;
  /** Drawn in the gallery and read by the tests: a small, real-looking answer. */
  sample: ViewData;
}

const days = (max: number, def = 7) => z.number().int().min(1).max(max).default(def);
const last = (n: number) => (n === 1 ? 'today' : `last ${n} days`);

const p = <T extends z.ZodType>(s: T) => s as unknown as z.ZodType<Record<string, unknown>>;

const USAGE_SPEND: ViewDef = {
  id: 'usage.spend',
  title: 'Spend and tokens from the usage ledger',
  shape: 'series',
  kinds: ['chart'],
  params: p(
    z
      .object({
        by: z.enum(['model', 'day', 'engine']).default('model'),
        days: days(90),
        measure: z.enum(['cost', 'tokens']).default('cost'),
      })
      .strict(),
  ),
  paramsGuide:
    'usage.spend {by: model|day|engine, days: 1-90, measure: cost|tokens}; split: model|engine with by day',
  findings: ['largest', 'smallest', 'share', 'trend', 'change', 'outliers'],
  marks: ['bar', 'line', 'area', 'dot'],
  splits: ['model', 'engine'],
  defaultMark: (q) => (q.by === 'day' ? 'line' : 'bar'),
  rowCap: 600,
  privateRule: 'digest_local_only',
  phrases: [
    'what did this cost',
    'what have i spent',
    'how much have i spent',
    'spend by model',
    'cost by model',
    'usage this week',
    'usage this month',
    'token usage',
    'spend this week',
    'spend this month',
  ],
  describe: (q) =>
    `${q.measure === 'tokens' ? 'Tokens' : 'Spend'} by ${String(q.by ?? 'model')}, ${last(Number(q.days ?? 7))}`,
  sample: {
    shape: 'series',
    x: { label: 'Model', kind: 'category' },
    y: { label: 'Spend', format: 'currency' },
    series: [
      {
        id: 'spend',
        label: 'Spend',
        points: [
          { x: 'Sonnet 5.5', y: 4.82 },
          { x: 'Haiku 4.6', y: 1.31 },
          { x: 'Qwen3 32B', y: 0.64 },
          { x: 'Gemini 3 Flash', y: 0.38 },
          { x: 'Other models', y: 0.21 },
        ],
      },
    ],
  },
};

const USAGE_FIGURES: ViewDef = {
  id: 'usage.figures',
  title: 'This period against the one before',
  shape: 'figures',
  kinds: ['figures'],
  params: p(z.object({ days: days(30) }).strict()),
  paramsGuide:
    'usage.figures {days: 1-30}: spend, tokens and answers over the last days, against the same number before (days 7 is this week against last; it always compares, so send no compare param)',
  findings: ['change'],
  marks: [],
  rowCap: 4,
  privateRule: 'digest_local_only',
  phrases: [
    'this week against last',
    'this week compared with last',
    'spend this week against last week',
    'how does this week compare',
  ],
  describe: (q) => `Spend, tokens and answers, ${last(Number(q.days ?? 7))} against the days before`,
  sample: {
    shape: 'figures',
    items: [
      {
        id: 'spend',
        label: 'Spend',
        value: 7.36,
        format: 'currency',
        against: { label: 'last week', value: 5.9 },
        trend: [0.4, 0.9, 1.2, 0.7, 1.4, 1.6, 1.16],
      },
      {
        id: 'tokens',
        label: 'Tokens',
        value: 1_840_000,
        format: 'tokens',
        against: { label: 'last week', value: 1_990_000 },
      },
      {
        id: 'answers',
        label: 'Answers',
        value: 212,
        format: 'number',
        against: { label: 'last week', value: 188 },
      },
    ],
  },
};

const RUN_COLUMNS: readonly ViewColumn[] = [
  { id: 'started', label: 'Started', format: 'date' },
  { id: 'flow', label: 'What', format: 'text', taint: true },
  { id: 'step', label: 'Kind', format: 'text' },
  { id: 'status', label: 'Status', format: 'text' },
  { id: 'took', label: 'Took', format: 'duration', align: 'end' },
  { id: 'cost', label: 'Cost', format: 'currency', align: 'end' },
  { id: 'reason', label: 'Why', format: 'text' },
];

const RUNS_RECENT: ViewDef = {
  id: 'runs.recent',
  title: 'Recent runs from the run ledger',
  shape: 'rows',
  kinds: ['table'],
  params: p(
    z
      .object({
        days: days(90),
        failed: z.boolean().default(false),
        kind: z.string().max(24).optional(),
      })
      .strict(),
  ),
  paramsGuide: 'runs.recent {days: 1-90, failed: true, kind}: failed keeps only the runs that did not finish',
  findings: [],
  marks: [],
  columns: RUN_COLUMNS,
  defaultColumns: ['started', 'flow', 'status', 'took', 'reason'],
  rowCap: 500,
  privateRule: 'never',
  phrases: [
    'recent runs',
    'what ran',
    'what happened while i was away',
    'which runs failed',
    'failed runs',
    'runs that failed',
    'last runs',
  ],
  describe: (q) => `${q.failed ? 'Runs that did not finish' : 'Recent runs'}, ${last(Number(q.days ?? 7))}`,
  sample: {
    shape: 'rows',
    columns: [...RUN_COLUMNS],
    total: 4,
    rows: [
      {
        started: '2026-11-24T08:12:00.000Z',
        flow: 'Summarise the board pack',
        step: 'chat_turn',
        status: 'succeeded',
        took: 41_000,
        cost: 0.083,
        reason: '',
      },
      {
        started: '2026-11-24T07:40:00.000Z',
        flow: 'Nightly source check',
        step: 'automation',
        status: 'failed',
        took: 9_000,
        cost: 0.004,
        reason: 'The model timed out',
      },
      {
        started: '2026-11-23T21:05:00.000Z',
        flow: 'Draft the weekly note',
        step: 'agent',
        status: 'succeeded',
        took: 212_000,
        cost: 0.41,
        reason: '',
      },
      {
        started: '2026-11-23T16:30:00.000Z',
        flow: 'Check the draft against sources',
        step: 'factcheck',
        status: 'cancelled',
        took: 3_000,
        cost: 0,
        reason: 'You stopped it',
      },
    ],
  },
};

const RUNS_TIMELINE: ViewDef = {
  id: 'runs.timeline',
  title: 'What one run did, step by step',
  shape: 'events',
  kinds: ['timeline'],
  params: p(z.object({ run: z.string().max(80).default('latest') }).strict()),
  paramsGuide: 'runs.timeline {run: id or latest}: a run id, or latest for the newest in this thread',
  findings: [],
  marks: [],
  rowCap: VIEW_LIMITS.events,
  privateRule: 'never',
  phrases: [
    'what did the last run do',
    'timeline of the last run',
    'show the last run',
    'what happened in that run',
    'steps of the last run',
  ],
  describe: (q) => `What ${q.run && q.run !== 'latest' ? 'that run' : 'the latest run'} did, step by step`,
  sample: {
    shape: 'events',
    events: [
      {
        id: 'e1',
        at: '2026-11-24T08:12:00',
        end: '2026-11-24T08:12:02',
        label: 'Read the notes',
        kind: 'context',
        status: 'ok',
      },
      {
        id: 'e2',
        at: '2026-11-24T08:12:02',
        end: '2026-11-24T08:12:30',
        label: 'Model answered',
        kind: 'model',
        status: 'ok',
        detail: 'Sonnet 5.5',
      },
      {
        id: 'e3',
        at: '2026-11-24T08:12:30',
        end: '2026-11-24T08:12:33',
        label: 'Searched the sources',
        kind: 'tool',
        status: 'ok',
      },
      {
        id: 'e4',
        at: '2026-11-24T08:12:33',
        end: '2026-11-24T08:12:41',
        label: 'Wrote the summary',
        kind: 'model',
        status: 'ok',
      },
    ],
  },
};

const CACHE_SAVINGS: ViewDef = {
  id: 'cache.savings',
  title: 'Whether prompt caching is working',
  shape: 'figures',
  kinds: ['figures'],
  params: p(z.object({ days: days(30) }).strict()),
  paramsGuide: 'cache.savings {days: 1-30}: hit rate, money saved and misses against the days before',
  findings: ['change'],
  marks: [],
  rowCap: 4,
  privateRule: 'digest_local_only',
  phrases: ['is caching working', 'cache savings', 'how much has caching saved', 'cache hit rate'],
  describe: (q) =>
    `Cache hit rate, money saved and misses, ${last(Number(q.days ?? 7))} against the days before`,
  sample: {
    shape: 'figures',
    items: [
      {
        id: 'hit_rate',
        label: 'Cache hit rate',
        value: 0.74,
        format: 'percent',
        against: { label: 'last week', value: 0.61 },
      },
      {
        id: 'saved',
        label: 'Saved',
        value: 3.12,
        format: 'currency',
        against: { label: 'last week', value: 2.05 },
      },
      {
        id: 'misses',
        label: 'Calls that missed',
        value: 18,
        format: 'number',
        against: { label: 'last week', value: 33 },
      },
    ],
  },
};

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

const USAGE_RHYTHM: ViewDef = {
  id: 'usage.rhythm',
  title: 'When NVX Ancile is used, by weekday and hour',
  shape: 'series',
  kinds: ['chart'],
  params: p(
    z
      .object({
        days: z.number().int().min(7).max(90).default(28),
        measure: z.enum(['answers', 'cost', 'tokens']).default('answers'),
      })
      .strict(),
  ),
  paramsGuide:
    'usage.rhythm {days: 7-90, measure: answers|cost|tokens}: when you use NVX Ancile, by weekday and hour',
  findings: ['largest'],
  marks: ['rect'],
  cells: true,
  defaultMark: () => 'rect',
  rowCap: 168,
  privateRule: 'digest_local_only',
  phrases: [
    'when do i use it most',
    'when am i busiest',
    'busiest hour',
    'usage by hour',
    'usage by weekday',
    'heatmap of usage',
    'when do i work',
  ],
  describe: (q) =>
    `When NVX Ancile is used (${q.measure === 'cost' ? 'spend' : q.measure === 'tokens' ? 'tokens' : 'answers'}), ${last(Number(q.days ?? 28))}, by weekday and hour`,
  sample: {
    shape: 'series',
    x: { label: 'Hour', kind: 'category' },
    y: { label: 'Answers', format: 'number' },
    series: WEEKDAYS.map((day, d) => ({
      id: day,
      label: day,
      points: Array.from({ length: 24 }, (_, h) => ({
        x: hourLabel(h),
        y:
          d < 5 && h >= 8 && h <= 18
            ? Math.round(2 + 6 * Math.abs(Math.sin((h + d) / 2.5)))
            : h >= 20 && h <= 22
              ? 1
              : 0,
      })),
    })),
  },
};

/** The views built so far, in the order the guide lists them. */
export const SURFACE_VIEW_DEFS: readonly ViewDef[] = [
  USAGE_SPEND,
  USAGE_FIGURES,
  RUNS_RECENT,
  RUNS_TIMELINE,
  CACHE_SAVINGS,
  USAGE_RHYTHM,
];

/** Where the checker (and the Cockpit) looks a view up. An extension's views join through the same shape. */
export interface ViewLookup {
  get(id: string): ViewDef | undefined;
  list(): readonly ViewDef[];
}

export const surfaceViews: ViewLookup = {
  get: (id) => SURFACE_VIEW_DEFS.find((v) => v.id === id),
  list: () => SURFACE_VIEW_DEFS,
};

/** The guide's lines for a kind: each view that kind can draw, with what it takes. */
export function viewGuideLines(kind: ViewKind, views: ViewLookup = surfaceViews): string[] {
  return views
    .list()
    .filter((v) => v.kinds.includes(kind))
    .map((v) => `- ${v.paramsGuide}`);
}

/** A view's name and what it takes, as short as it can be said: `usage.spend {by model|day|engine, days 1-90}`. */
export const viewShape = (v: ViewDef): string =>
  /^[^{]*\{[^}]*\}/.exec(v.paramsGuide)?.[0].replace(/: /g, ' ') ?? v.id;

/** The views a kind can draw, in the one line a tool description carries so a model needs no guide read. */
export function viewShapes(kind: ViewKind, views: ViewLookup = surfaceViews): string {
  return views
    .list()
    .filter((v) => v.kinds.includes(kind))
    .map(viewShape)
    .join('; ');
}

/** A view's data as plain words, for a client that cannot draw it. At most a short list; never every row. */
export function viewDataText(def: ViewDef, data: ViewData, headline: string): string {
  const out = [headline];
  if (data.shape === 'series')
    for (const s of data.series.slice(0, 4)) {
      const last3 = s.points.slice(0, 5).map((pt) => `${pt.x}: ${pt.y}`);
      out.push(`${s.label}: ${last3.join(', ')}${s.points.length > 5 ? ', ...' : ''}`);
    }
  else if (data.shape === 'rows')
    out.push(`${data.total} ${data.total === 1 ? 'row' : 'rows'} (${def.title}).`);
  else if (data.shape === 'events') out.push(`${data.events.length} steps.`);
  else out.push(data.items.map((i) => `${i.label}: ${i.value}`).join('; '));
  return out.join('\n');
}
