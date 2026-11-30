/**
 * ------------------------------------------------------------------
 *  Title    |  Surface views: data a model names and never carries
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §3.3, §3.4
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Give the four data kinds (chart, table, timeline,
 *           |  figures) their spec shapes and the shapes of the data a
 *           |  view answers with, so a model writes about 35 tokens
 *           |  ("view": "usage.spend", "params": {...}), Core fills the
 *           |  data when the surface is drawn, and the Cockpit draws it
 *           |  on its own scales with no library.
 *  How      |  A spec names a `view` and its `params`; it never holds a
 *           |  row. A view answers one of four shapes: series (marks
 *           |  over an axis), rows (a table), events (a timeline) or
 *           |  figures (numbers beside a comparison). Formats are a
 *           |  closed list (number, percent, currency, bytes, duration,
 *           |  date, tokens): there is no format string and no
 *           |  expression from a model. `formatValue` is the one place
 *           |  a number becomes words, used by Core's headline and the
 *           |  Cockpit alike. A finding (`lead`) is picked from a
 *           |  closed list and its sentence is written by Core from the
 *           |  data, never by the model.
 *  Note     |  The views themselves (their params, columns, samples and
 *           |  findings) are in surface-views.ts; Core attaches the
 *           |  queries (services/core/src/surfaces/views).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

const text = (max: number) => z.string().max(max * 8);

export const VIEW_SHAPES = ['series', 'rows', 'events', 'figures'] as const;
export type ViewShape = (typeof VIEW_SHAPES)[number];

/** How a number or a date becomes words. A closed list: no format string comes from a model. */
export const VIEW_FORMATS = [
  'text',
  'number',
  'percent',
  'currency',
  /** A price in a currency the label names (no symbol), to the places a price has: 41.37, 2,843.2, 70,500. */
  'price',
  'bytes',
  'duration',
  'date',
  'tokens',
] as const;
export type ViewFormat = (typeof VIEW_FORMATS)[number];

/** Which finding leads a chart: Core writes the sentence from the data. */
export const VIEW_FINDINGS = ['largest', 'smallest', 'trend', 'change', 'outliers', 'share'] as const;
export type ViewFinding = (typeof VIEW_FINDINGS)[number];

/** The marks drawn today (strip and rect follow). Each is a small SVG module on our own scales. */
export const CHART_MARKS = ['bar', 'line', 'area', 'dot', 'rule', 'strip', 'rect'] as const;
export type ChartMark = (typeof CHART_MARKS)[number];

/** The question a chart answers; NVX Ancile picks the picture from the question and the view's shape. */
export const CHART_QUESTIONS = [
  'trend',
  'compare',
  'share',
  'distribution',
  'relation',
  'density',
  'flow',
  'hierarchy',
  'sequence',
] as const;
export type ChartQuestion = (typeof CHART_QUESTIONS)[number];

/** Questions the renderer cannot answer yet, with where they go instead. */
export const CHART_QUESTIONS_LATER: Partial<Record<ChartQuestion, string>> = {
  flow: 'A flow (Sankey) is not drawn yet. Ask for the compare question (sorted bars), or use a table.',
  hierarchy:
    'A hierarchy (treemap) is not drawn yet. Ask for the compare question (sorted bars), or use a table.',
  sequence: 'A sequence is a timeline. Send kind "timeline" with a view that has events.',
};

/** The mark each question draws, over a series view. */
export const QUESTION_MARK: Record<
  'trend' | 'compare' | 'share' | 'distribution' | 'relation' | 'density',
  ChartMark
> = {
  trend: 'line',
  compare: 'bar',
  share: 'bar',
  distribution: 'strip',
  relation: 'dot',
  density: 'rect',
};

export const VIEW_LIMITS = {
  /** Series a chart draws; more are folded into "Other" by the view. */
  series: 7,
  /** Points a series holds after Core's downsampling (the width it will be drawn at). */
  points: 600,
  /** Rows one page of a table holds. */
  page: 500,
  /** Rows one view returns, whatever the question. */
  rows: 10_000,
  columns: 8,
  /** A chart of fewer points is a sentence. */
  chartMinPoints: 5,
  /** Cells and events a view may hold. */
  events: 400,
  figuresMin: 2,
  figuresMax: 4,
  /** One step is still worth drawing: a run of one or two steps is a timeline too. */
  timelineMin: 1,
  tableMinRows: 3,
  tableMinColumns: 2,
  /** What the digest for `peek` costs the model at most (tokens, an estimate by characters). */
  peekTokens: 120,
  /** How long Core may spend on one view. */
  deadlineMs: 4000,
  /** Core caches a view for this long, by view, parameters and the data's version. */
  cacheMs: 30_000,
} as const;

/* ---- the four specs a model writes ---------------------------------------- */

const viewName = z.string().max(60);
const viewParams = z.record(z.string(), z.unknown());

export const ChartSpec = z
  .object({
    view: viewName,
    params: viewParams.optional(),
    /** What the person wants to see; NVX Ancile picks the picture. */
    question: z.enum(CHART_QUESTIONS).optional(),
    /** An override of the picture. The checker may refuse it with the mark that fits. */
    mark: z.enum(CHART_MARKS).optional(),
    /** Which finding leads: Core writes the sentence. */
    lead: z.enum(VIEW_FINDINGS).optional(),
    /** How a view that can split its series does so (the view lists its choices). */
    split: z.string().max(40).optional(),
    /** One note, drawn as the model's own words. */
    note: text(140).optional(),
    /** Ask for a digest (at most 120 tokens) with the tool result; never the rows. */
    peek: z.boolean().optional(),
  })
  .strict();
export type ChartSpec = z.infer<typeof ChartSpec>;

export const TableSpec = z
  .object({
    view: viewName,
    params: viewParams.optional(),
    /** The view's own column ids to show, in this order (up to 8). Absent: the view's own default. */
    columns: z.array(z.string().max(40)).max(50).optional(),
    /** How it starts out. The person can sort by any column afterwards. */
    sort: z
      .object({ by: z.string().max(40), dir: z.enum(['asc', 'desc']).optional() })
      .strict()
      .optional(),
    note: text(140).optional(),
    peek: z.boolean().optional(),
  })
  .strict();
export type TableSpec = z.infer<typeof TableSpec>;

export const TimelineSpec = z
  .object({
    view: viewName,
    params: viewParams.optional(),
    note: text(140).optional(),
    peek: z.boolean().optional(),
  })
  .strict();
export type TimelineSpec = z.infer<typeof TimelineSpec>;

export const FiguresSpec = z
  .object({
    view: viewName,
    params: viewParams.optional(),
    note: text(140).optional(),
    peek: z.boolean().optional(),
  })
  .strict();
export type FiguresSpec = z.infer<typeof FiguresSpec>;

/* ---- the data a view answers with ------------------------------------------- */

export const ViewColumn = z
  .object({
    id: z.string().max(40),
    label: z.string().max(40),
    format: z.enum(VIEW_FORMATS),
    align: z.enum(['start', 'end']).optional(),
    /** Its text came from outside content (a title, a name a person typed): drawn as a text node, never read as anything. */
    taint: z.boolean().optional(),
  })
  .strict();
export type ViewColumn = z.infer<typeof ViewColumn>;

const Cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type ViewCell = z.infer<typeof Cell>;

export const SeriesData = z
  .object({
    shape: z.literal('series'),
    /** `time`: points are ISO dates or hours in order; `category`: things to compare; `number`: a measure (scatter). */
    x: z.object({
      label: z.string(),
      kind: z.enum(['category', 'time', 'number']),
      format: z.enum(VIEW_FORMATS).optional(),
    }),
    y: z.object({ label: z.string(), format: z.enum(VIEW_FORMATS) }),
    series: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        points: z.array(z.object({ x: z.union([z.string(), z.number()]), y: z.number() })),
      }),
    ),
    /** Reference lines (a target, a limit): drawn as rules. */
    rules: z.array(z.object({ label: z.string(), y: z.number() })).optional(),
    /** `stack`: series add up (a stacked bar or area); `none`: they sit side by side or overlap. */
    stack: z.enum(['none', 'stack']).optional(),
  })
  .strict();
export type SeriesData = z.infer<typeof SeriesData>;

export const RowsData = z
  .object({
    shape: z.literal('rows'),
    columns: z.array(ViewColumn),
    rows: z.array(z.record(z.string(), Cell)),
    /** Rows the view found, before its cap. */
    total: z.number().int().nonnegative(),
  })
  .strict();
export type RowsData = z.infer<typeof RowsData>;

export const EVENT_STATUS = ['ok', 'failed', 'waiting', 'skipped', 'running'] as const;
export const EventsData = z
  .object({
    shape: z.literal('events'),
    events: z.array(
      z.object({
        id: z.string(),
        at: z.string(),
        /** When it ended; absent for a moment. A range is drawn as a bar. */
        end: z.string().nullable().optional(),
        label: z.string(),
        kind: z.string().optional(),
        status: z.enum(EVENT_STATUS).optional(),
        detail: z.string().optional(),
      }),
    ),
    /** Core's sentence for an empty timeline: why there is nothing, and which runs exist. Never carries a step. */
    empty: z.string().max(600).optional(),
  })
  .strict();
export type EventsData = z.infer<typeof EventsData>;

export const FiguresData = z
  .object({
    shape: z.literal('figures'),
    items: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        value: z.number(),
        format: z.enum(VIEW_FORMATS),
        /** What it is compared with: the previous period, a target. */
        against: z.object({ label: z.string(), value: z.number() }).optional(),
        /** A short trend, oldest first (a sparkline). */
        trend: z.array(z.number()).max(60).optional(),
      }),
    ),
  })
  .strict();
export type FiguresData = z.infer<typeof FiguresData>;

export const ViewData = z.discriminatedUnion('shape', [SeriesData, RowsData, EventsData, FiguresData]);
export type ViewData = z.infer<typeof ViewData>;

/** What Core answers for a view: the data, the sentence it wrote from it, and when. */
export const ViewResult = z.object({
  view: z.string(),
  params: z.record(z.string(), z.unknown()),
  /** What the view is, in a few words ("Spend by model, last 7 days"). */
  title: z.string(),
  data: ViewData,
  /** Written by Core from the data with a fixed template (the finding that leads), or the title. */
  headline: z.string(),
  lead: z.enum(VIEW_FINDINGS).nullable(),
  /** The data's own time ("as of"): an ISO instant. */
  as_of: z.string(),
  /** Rows or points were cut at a cap or downsampled to the width they are drawn at. */
  truncated: z.boolean(),
  /** The view came from a notebook that keeps its data on this computer. */
  private: z.boolean(),
  /** The whole result as plain words, for a client that cannot draw it and for history. */
  text: z.string(),
});
export type ViewResult = z.infer<typeof ViewResult>;

/** The list of views the Cockpit can ask about (GET /surface-views). */
export const ViewListing = z.object({
  views: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      shape: z.enum(VIEW_SHAPES),
      phrases: z.array(z.string()),
      params: z.string(),
    }),
  ),
});
export type ViewListing = z.infer<typeof ViewListing>;

/* ---- numbers become words in one place ---------------------------------------- */

const NF = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const NF0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const PRICE = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A compact count: 940, 1.2k, 3.4M. */
export function compact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${NF.format(n / 1e9)}B`;
  if (a >= 1e6) return `${NF.format(n / 1e6)}M`;
  if (a >= 1e4) return `${NF.format(n / 1e3)}k`;
  return NF0.format(n);
}

/** Dollars with the places that matter: $0.0042, $0.42, $12.50, $1,240. */
export function money(n: number): string {
  const a = Math.abs(n);
  if (a === 0) return '$0';
  if (a < 0.01) return `$${n.toFixed(4)}`;
  if (a < 100) return `$${n.toFixed(2)}`;
  return `$${NF0.format(n)}`;
}

/** An amount with no currency symbol, to the places that matter: 0.0042, 41.37, 2,843.2, 70,500. */
export function price(n: number): string {
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a < 0.01) return n.toFixed(4);
  if (a < 1000) return n.toFixed(2);
  return a < 10_000 ? PRICE.format(n) : NF0.format(n);
}

/** A length of time in milliseconds: 240 ms, 2.4 s, 3 min 5 s, 2 h 10 min. */
export function duration(ms: number): string {
  const a = Math.abs(ms);
  if (a < 1000) return `${NF0.format(ms)} ms`;
  if (a < 60_000) return `${NF.format(ms / 1000)} s`;
  const s = Math.round(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** A date or an hour as the person reads it: 24 Nov, or 3 pm for an hour bucket. */
export function dateWords(v: string | number): string {
  const s = String(v);
  const hour = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (hour && s.length <= 16) {
    const h = Number(hour[4]);
    return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (day) return `${Number(day[3])} ${MONTHS[Number(day[2]) - 1] ?? ''}`.trim();
  return s;
}

/** An instant (with seconds, and a zone) in the reader's own clock: "24 Nov, 8:12 am". */
export function instantWords(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()] ?? ''}, ${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** Bytes as KB, MB, GB (1,000 to the step: what a disk says). */
export function bytes(n: number): string {
  const a = Math.abs(n);
  if (a < 1000) return `${NF0.format(n)} B`;
  if (a < 1e6) return `${NF.format(n / 1e3)} KB`;
  if (a < 1e9) return `${NF.format(n / 1e6)} MB`;
  return `${NF.format(n / 1e9)} GB`;
}

/** One value in its format. Anything that is not the shape its format needs is shown as it is. */
export function formatValue(format: ViewFormat, v: ViewCell | undefined): string {
  if (v === '' && format === 'text') return '';
  if (v === null || v === undefined || v === '') return 'n/a';
  if (format === 'text') return String(v);
  if (format === 'date') {
    const s = typeof v === 'boolean' ? String(v) : v;
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)
      ? instantWords(s)
      : dateWords(s);
  }
  if (typeof v !== 'number') return String(v);
  switch (format) {
    case 'percent':
      return `${NF.format(v * 100)}%`;
    case 'currency':
      return money(v);
    case 'price':
      return price(v);
    case 'bytes':
      return bytes(v);
    case 'duration':
      return duration(v);
    case 'tokens':
      return `${compact(v)} tokens`;
    default:
      return compact(v);
  }
}

/** A change against a previous value: "up 18%", "down 4%", "no change". */
export function changeWords(now: number, before: number): string {
  if (before === 0) return now === 0 ? 'no change' : 'new';
  const p = ((now - before) / Math.abs(before)) * 100;
  if (Math.abs(p) < 0.5) return 'no change';
  return `${p > 0 ? 'up' : 'down'} ${NF0.format(Math.abs(p))}%`;
}
