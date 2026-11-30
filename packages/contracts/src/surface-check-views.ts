/**
 * ------------------------------------------------------------------
 *  Title    |  Surface checker: the data kinds
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §3.3, §3.4, §4
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Hold a chart, table, timeline or figures spec to its
 *           |  rules before Core stores it and before the Cockpit
 *           |  draws it, and hold the data a view answers with to the
 *           |  rules that need the data (a chart of one number is a
 *           |  sentence), each refusal one sentence that says what to
 *           |  do instead.
 *  How      |  checkDataKind(kind, spec, ctx, textRule) is called by
 *           |  checkSurface (surface-check.ts) for the four kinds: the
 *           |  view must exist and draw this kind, its params must pass
 *           |  the view's own strict schema, a mark, question, finding,
 *           |  split, column or sort must be one the view supports.
 *           |  checkViewData(def, kind, spec, data) is the second half,
 *           |  run by Core's tool after the view answered (it needs the
 *           |  data): no data, one value, every value equal, too many
 *           |  series, a table of fewer than 3 rows, a timeline of
 *           |  no events, figures with nothing to compare.
 *  Note     |  Both are pure. The text rule is passed in so this file
 *           |  stays small and does not import the checker back.
 * ------------------------------------------------------------------
 */

import type { z } from 'zod';
import type { SurfaceCheckContext, SurfaceProblem } from './surface-check';
import {
  CHART_QUESTIONS_LATER,
  ChartSpec,
  FiguresSpec,
  QUESTION_MARK,
  TableSpec,
  TimelineSpec,
  VIEW_LIMITS,
  type ViewData,
} from './surface-view';
import { surfaceViews, type ViewDef, type ViewKind } from './surface-views';

type Out = SurfaceProblem[];
/** The checker's own text rule, handed in. */
export type TextRule = (
  out: Out,
  value: string | undefined,
  where: string,
  limit: number,
  label?: boolean,
) => void;

const SPECS: Record<ViewKind, z.ZodType> = {
  chart: ChartSpec,
  table: TableSpec,
  timeline: TimelineSpec,
  figures: FiguresSpec,
};

export const isViewKind = (k: string): k is ViewKind => k in SPECS;
export const specFor = (k: ViewKind): z.ZodType => SPECS[k];

const q = (s: string) => `"${s.length > 40 ? `${s.slice(0, 37)}...` : s}"`;
const list = (xs: readonly string[]) => xs.join(', ');

/** A question's picture is a mark the view supports (a trend may also be an area). */
export function questionFits(def: ViewDef, question: string): boolean {
  if (question === 'trend') return def.marks.includes('line') || def.marks.includes('area');
  const mark = (QUESTION_MARK as Record<string, string | undefined>)[question];
  return mark !== undefined && (def.marks as readonly string[]).includes(mark);
}

/** The questions a view can answer, for a sentence that says which fit. */
function questionsOf(def: ViewDef): string[] {
  return Object.keys(QUESTION_MARK).filter((k) => questionFits(def, k));
}

/** Check the spec of a data kind against its view. Returns the number of parts (1: the surface is one view). */
export function checkDataKind(
  kind: ViewKind,
  spec: Record<string, unknown>,
  ctx: SurfaceCheckContext,
  out: Out,
  textRule: TextRule,
): { parts: number; def?: ViewDef; params?: Record<string, unknown> } {
  const s = spec as { view?: string; params?: Record<string, unknown>; note?: string };
  const views = ctx.views ?? surfaceViews;
  const def = views.get(s.view ?? '');
  textRule(out, s.note, 'note', 140);
  if (!def) {
    const fit = views
      .list()
      .filter((v) => v.kinds.includes(kind))
      .map((v) => v.id);
    out.push({
      code: 'view_unknown',
      where: 'view',
      message: `view ${q(String(s.view))} is not a view. Views a ${kind} can draw: ${list(fit)}. Send the kind alone to read the guide.`,
    });
    return { parts: 1 };
  }
  if (!def.kinds.includes(kind)) {
    out.push({
      code: 'view_kind',
      where: 'view',
      message: `${def.id} is drawn as ${def.kinds.length > 1 ? `one of ${list(def.kinds)}` : `a ${def.kinds[0]}`}, not a ${kind}. Send kind ${q(def.kinds[0] ?? 'table')} instead.`,
    });
    return { parts: 1, def };
  }
  const params = def.params.safeParse(s.params ?? {});
  if (!params.success) {
    for (const i of params.error.issues.slice(0, 4)) {
      const where = ['params', ...i.path].join('.');
      const keys =
        i.code === 'unrecognized_keys' ? (i as unknown as { keys: string[] }).keys.map(q).join(', ') : '';
      out.push({
        code: 'param_invalid',
        where,
        message:
          i.code === 'unrecognized_keys'
            ? `${def.id} takes no param ${keys}. It takes ${def.paramsGuide}.`
            : `${where}: ${i.message}. ${def.id} takes ${def.paramsGuide}.`,
      });
    }
    return { parts: 1, def };
  }
  if (kind === 'chart') chartRules(def, spec as ChartSpec, out);
  if (kind === 'table') tableRules(def, spec as TableSpec, out);
  return { parts: 1, def, params: params.data };
}

function chartRules(def: ViewDef, s: ChartSpec, out: Out): void {
  if (s.question !== undefined) {
    const later = CHART_QUESTIONS_LATER[s.question];
    if (later) out.push({ code: 'question_later', where: 'question', message: `question: ${later}` });
    else if (!questionFits(def, s.question))
      out.push({
        code: 'question_unfit',
        where: 'question',
        message: `question ${q(s.question)}: ${def.id} cannot answer it. Ask ${list(questionsOf(def))}, or leave question out.`,
      });
  }
  if (s.mark !== undefined && !(def.marks as readonly string[]).includes(s.mark))
    out.push({
      code: 'mark_unfit',
      where: 'mark',
      message: `mark ${q(s.mark)} does not suit ${def.id}. Use ${list(def.marks)}, or leave mark out and NVX Ancile picks one.`,
    });
  if (s.lead !== undefined && !(def.findings as readonly string[]).includes(s.lead))
    out.push({
      code: 'lead_unknown',
      where: 'lead',
      message: `lead ${q(s.lead)}: ${def.id} can lead with ${list(def.findings)}.`,
    });
  if (s.split !== undefined && !(def.splits ?? []).includes(s.split))
    out.push({
      code: 'split_unknown',
      where: 'split',
      message: def.splits?.length
        ? `split ${q(s.split)}: ${def.id} can split by ${list(def.splits)}.`
        : `split: ${def.id} has nothing to split by. Leave it out.`,
    });
}

function tableRules(def: ViewDef, s: TableSpec, out: Out): void {
  const known = (def.columns ?? []).map((c) => c.id);
  if (s.columns !== undefined) {
    const n = s.columns.length;
    if (n < VIEW_LIMITS.tableMinColumns || n > VIEW_LIMITS.columns)
      out.push({
        code: 'columns_count',
        where: 'columns',
        message: `columns: ${n} given, and a table shows ${VIEW_LIMITS.tableMinColumns} to ${VIEW_LIMITS.columns}. ${n < VIEW_LIMITS.tableMinColumns ? 'This is a short list. Write it as one.' : 'Keep the ones that matter.'}`,
      });
    s.columns.forEach((c, i) => {
      if (!known.includes(c))
        out.push({
          code: 'column_unknown',
          where: `columns[${i}]`,
          message: `columns[${i}] ${q(c)} is not a column of ${def.id}. Its columns: ${list(known)}.`,
        });
    });
  }
  if (s.sort && !known.includes(s.sort.by))
    out.push({
      code: 'sort_unknown',
      where: 'sort.by',
      message: `sort.by ${q(s.sort.by)} is not a column of ${def.id}. Its columns: ${list(known)}.`,
    });
}

const distinct = (xs: number[]) => new Set(xs).size;

/**
 * The rules that need the data. `minPoints` is how few points a chart may draw: the design's 5 holds for a
 * model that wrote the numbers itself, but a view the person asked about draws from 2 (their own data is the
 * answer, even when it is three models). A single value is always a sentence.
 */
export function checkViewData(
  def: ViewDef,
  kind: ViewKind,
  data: ViewData,
  opts: { minPoints?: number } = {},
): Out {
  const out: Out = [];
  const none = (m: string): Out => [{ code: 'no_data', where: 'view', message: m }];
  if (kind === 'chart' && data.shape === 'series') {
    const xs = Math.max(0, ...data.series.map((s) => s.points.length));
    const all = data.series.flatMap((s) => s.points.map((p) => p.y));
    if (xs === 0) return none('There is no data for that, so there is nothing to chart. Say so in words.');
    if (data.series.length > VIEW_LIMITS.series)
      out.push({
        code: 'too_many_series',
        message: `${data.series.length} series is more than a chart holds (${VIEW_LIMITS.series}). Use a table, or leave split out.`,
      });
    if (xs === 1 && data.series.length === 1)
      return [
        ...out,
        {
          code: 'one_value',
          message: 'One number is a sentence. Write it, or ask for something to compare it with.',
        },
      ];
    if (xs < (opts.minPoints ?? 2))
      out.push({
        code: 'few_points',
        message: 'A few numbers read faster as a sentence. Write them.',
      });
    if (distinct(all) === 1)
      out.push({
        code: 'all_equal',
        message: 'Every value is the same, so a chart shows nothing. Say so in a sentence.',
      });
  } else if (kind === 'table' && data.shape === 'rows') {
    if (data.total === 0)
      return none('There are no rows for that, so there is nothing to tabulate. Say so in words.');
    if (data.rows.length < VIEW_LIMITS.tableMinRows)
      out.push({ code: 'few_points', message: 'This is a short list. Write it as one.' });
  } else if (kind === 'timeline' && data.shape === 'events') {
    if (data.events.length === 0)
      return none(data.empty ?? 'Nothing happened in that, so there is no timeline. Say so in words.');
    if (data.events.length < VIEW_LIMITS.timelineMin)
      out.push({ code: 'few_points', message: 'A timeline needs at least one step. Write it.' });
  } else if (kind === 'figures' && data.shape === 'figures') {
    if (data.items.length === 0) return none('There are no figures for that. Say so in words.');
    if (data.items.length < VIEW_LIMITS.figuresMin)
      out.push({
        code: 'one_value',
        message: 'One number is a sentence. Write it, or give what it should be compared with.',
      });
    // A live lookup (the weather: now, high, low, rain) is a set of facts as they stand, not a comparison.
    if (!def.live && data.items.some((i) => i.against === undefined && (i.trend?.length ?? 0) < 2))
      out.push({
        code: 'nothing_to_compare',
        message:
          'A figure with nothing to compare it with is a sentence. Write it, or use a view that compares.',
      });
  }
  return out;
}
