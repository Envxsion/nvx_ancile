/**
 * ------------------------------------------------------------------
 *  Title    |  The data kinds in the words models already use
 *  Ref      |  DESIGN.md §13.24 · spec DI3 §2.6, §3.3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A model that is asked for a chart writes what charts
 *           |  look like everywhere else: a `title`, a `chart_type` of
 *           |  "pie", `x` and `y`, a `range` of "last week", `columns`
 *           |  as the words in the header, `sort` as "took desc". A
 *           |  refusal for any of that turns a picture into a Markdown
 *           |  table. This reads the usual names as ours before the
 *           |  checker runs, so a first try draws.
 *  How      |  Four pure functions, one a kind, each (spec, notes) =>
 *           |  spec, for the BY_KIND table in surface-normalise.ts.
 *           |  They find the view (its id in any case or separator, or
 *           |  a plain word such as "spend" or "failed runs"), lift the
 *           |  params a model flattened into the spec ("days": 30 beside
 *           |  "view"), read a range in words ("last week", "30d") as
 *           |  days, rename the obvious aliases (chart_type, group_by,
 *           |  caption, sort_by), turn a pie into a share (a 100% bar),
 *           |  map column words to the view's column ids and drop what
 *           |  only styles (colours, legend, width). A question, mark,
 *           |  finding or split the view cannot answer is left out
 *           |  (NVX Ancile picks the picture) and the note says so.
 *           |  Every change is pushed to `notes`, so the answer says
 *           |  what was read differently ("read_as").
 *  Note     |  It only renames, fills and leaves out. It never widens
 *           |  what a spec may say and never invents data: inline data
 *           |  (`data`, `rows`, `events`, `values`) is left out with a
 *           |  note, because a surface names a view and never carries a
 *           |  row. Every limit and safety rule stays the checker's.
 * ------------------------------------------------------------------
 */

import { readStockWords } from './keystone-stocks';
import { STOCK_RANGES, STOCK_TICKER } from './lookup-views';
import { questionFits } from './surface-check-views';
import {
  COLUMN_WORDS,
  ENUM_WORDS,
  FIGURES_STRAYS,
  INLINE,
  LEAD_WORDS,
  MARK_WORDS,
  OWN,
  PARAM_ALIASES,
  QUESTION_WORDS,
  STYLE,
  VIEW_KIND_ALIASES,
  VIEW_WORDS,
} from './surface-normalise-words';
import { CHART_QUESTIONS_LATER } from './surface-view';
import { surfaceViews, type ViewDef, type ViewLookup } from './surface-views';

export { VIEW_KIND_ALIASES } from './surface-normalise-words';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const snake = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** "last week", "30d", "7 days", "month", 14 -> a number of days; null when it is not a range. */
export function daysFrom(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  if (typeof v !== 'string') return null;
  const s = snake(v);
  const n = /^(?:last_|past_|previous_)?(\d+)_?(?:d|day|days)?$/.exec(s);
  if (n) return Number(n[1]);
  const w = /^(?:last_|past_)?(\d+)_?(?:w|week|weeks)$/.exec(s);
  if (w) return Number(w[1]) * 7;
  const m = /^(?:last_|past_)?(\d+)_?(?:m|month|months)$/.exec(s);
  if (m) return Number(m[1]) * 30;
  if (/^(today|day|1d|24h|24_hours?|now|hourly)$/.test(s)) return 1;
  if (/^(yesterday)$/.test(s)) return 2;
  if (/(week|weekly|7d)/.test(s)) return 7;
  if (/(fortnight|two_weeks|14d)/.test(s)) return 14;
  if (/(month|monthly|30d)/.test(s)) return 30;
  if (/(quarter|90d)/.test(s)) return 90;
  return null;
}

const paramKeys = (def: ViewDef): string[] =>
  Object.keys((def.params as unknown as { shape?: Record<string, unknown> }).shape ?? {});

/** The view a model means: its id (any case or separator), or a plain word for it. */
function resolveView(raw: unknown, views: ViewLookup): { id: string; params?: Obj } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const k = snake(raw);
  const direct = views.list().find((v) => snake(v.id) === k);
  if (direct) return { id: direct.id };
  const w = VIEW_WORDS[k];
  if (w && views.get(w.view)) return { id: w.view, ...(w.params && { params: w.params }) };
  return null;
}

/** "1y", "year", "6 months" and the like, as days: what daysFrom has no word for, for a stock's window. */
function stockWindow(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const s = snake(v);
  if (/^(?:last_|past_)?(?:\d+_?)?(?:y|yr|year|years|ytd|max|all)$/.test(s)) return 365;
  const m = /^(?:last_|past_)?(\d+)_?(?:m|mo|month|months)$/.exec(s);
  return m ? Number(m[1]) * 30 : daysFrom(v);
}

/** Tickers as a model writes them (a string, "AAPL, MSFT", a company name, "$AAPL", "brk.b") read as ["AAPL", "MSFT"]. */
function tickersFrom(raw: unknown): string[] {
  const out: string[] = [];
  const add = (t: string) => out.includes(t) || out.push(t);
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    if (typeof item !== 'string') continue;
    for (const piece of item.split(/\s*(?:,|;|&|\band\b|\bvs\.?\b)\s*/i)) {
      const t = piece.trim().replace(/^\$/, '');
      const named = readStockWords(t)?.tickers;
      if (named) for (const n of named) add(n);
      else if (STOCK_TICKER.test(t)) add(t);
    }
  }
  return out.slice(0, 2);
}

/** One param value, read as the schema wants it, or null when nothing fits. */
function fitParam(def: ViewDef, key: string, raw: unknown, notes: string[]): unknown {
  // A view with a required param (a lookup's place or tickers) fails a one-key parse for the key that was not given:
  // only what it says about this key counts.
  const ok = (v: unknown) => {
    const r = def.params.safeParse({ [key]: v });
    return r.success || !r.error.issues.some((i) => i.path[0] === key);
  };
  if (ok(raw)) return raw;
  if (key === 'tickers') {
    const t = tickersFrom(raw);
    if (!t.length || !ok(t)) return undefined;
    notes.push(`params.tickers: ${JSON.stringify(raw)} read as ${JSON.stringify(t)}`);
    return t;
  }
  if (key === 'range') {
    const n = stockWindow(raw);
    if (n === null) return undefined;
    const c = STOCK_RANGES.find((r) => r >= n && ok(r)) ?? STOCK_RANGES.findLast((r) => ok(r));
    if (c === undefined) return undefined;
    notes.push(`params.range: ${JSON.stringify(raw)} read as ${c}`);
    return c;
  }
  if (key === 'days') {
    const n = daysFrom(raw);
    if (n === null) return undefined;
    if (ok(n)) {
      notes.push(`params.days: ${JSON.stringify(raw)} read as ${n}`);
      return n;
    }
    for (const c of [Math.max(1, n), Math.min(n, 90), Math.min(n, 30)]) {
      if (ok(c)) {
        notes.push(`params.days: ${n} is more than ${def.id} holds, so ${c} days`);
        return c;
      }
    }
    return undefined;
  }
  if (typeof raw === 'string') {
    const s = snake(raw);
    for (const c of [raw.toLowerCase(), s, ENUM_WORDS[s], s.replace(/s$/, '')]) {
      if (c !== undefined && ok(c)) {
        notes.push(`params.${key}: ${JSON.stringify(raw)} read as ${JSON.stringify(c)}`);
        return c;
      }
    }
    if (key === 'failed' && /^(true|yes|failed|failure|error|errored|cancelled|canceled)$/.test(s))
      return true;
  }
  if (key === 'failed' && typeof raw === 'string') return /^(true|yes)$/i.test(raw) ? true : undefined;
  return undefined;
}

/** The part every data kind shares: the view, the params (lifted, renamed, fitted), the strays dropped. */
function common(
  spec: Obj,
  notes: string[],
  views: ViewLookup,
  kind: string,
): { o: Obj; def: ViewDef | undefined } {
  const o: Obj = { ...spec };
  // The view: its own name, or the word a model used for it ("source", "dataset", "metric" when it holds a view).
  let viewRaw = o.view;
  for (const alt of ['source', 'dataset', 'query', 'metric', 'report', 'data_source', 'dataSource', 'name']) {
    if (viewRaw === undefined && resolveView(o[alt], views)) {
      viewRaw = o[alt];
      notes.push(`${alt} read as view`);
      delete o[alt];
    }
  }
  const hit = resolveView(viewRaw, views);
  const extra: Obj = {};
  if (hit) {
    if (viewRaw !== hit.id) notes.push(`view ${JSON.stringify(viewRaw)} read as ${hit.id}`);
    o.view = hit.id;
    if (hit.params) Object.assign(extra, hit.params);
  } else if (viewRaw === undefined) {
    // A timeline asked about a run by its id means the run timeline.
    const runId = o.run ?? o.run_id ?? o.runId;
    if (kind === 'timeline' && typeof runId === 'string') o.view = 'runs.timeline';
  }
  const def = typeof o.view === 'string' ? views.get(o.view) : undefined;

  // Params: under their own name or an alias, inside `params` (or what a model calls it) or flattened beside the view.
  const holder = ['params', 'parameters', 'args', 'arguments', 'filters', 'config', 'settings'].find((k) =>
    isObj(o[k]),
  );
  const params: Obj = holder ? { ...(o[holder] as Obj) } : {};
  if (holder && holder !== 'params') notes.push(`${holder} read as params`);
  for (const k of ['parameters', 'args', 'arguments', 'filters', 'config', 'settings']) delete o[k];
  for (const [k, v] of Object.entries(extra)) if (params[k] === undefined) params[k] = v;
  if (def) {
    const keys = paramKeys(def);
    // `top` is the spec's own level; `inside` is params. A param written beside the view moves in; an alias is renamed.
    const place = (from: Obj, inside: boolean) => {
      for (const key of keys) {
        for (const name of [key, ...(PARAM_ALIASES[key] ?? [])]) {
          if (inside && name === key) continue;
          if (from[name] === undefined || params[key] !== undefined) continue;
          params[key] = from[name];
          delete from[name];
          notes.push(
            inside
              ? `params.${name} read as params.${key}`
              : name === key
                ? `${name} moved into params`
                : `${name} read as params.${key}`,
          );
        }
      }
    };
    place(o, false);
    place(params, true);
    // x and y as a chart library has them: x is what it groups by, y what it measures.
    if (params.by === undefined && keys.includes('by') && typeof o.x === 'string') {
      const by = fitParam(def, 'by', o.x, []);
      if (by !== undefined) {
        params.by = by;
        notes.push('x read as params.by');
      }
    }
    if (params.measure === undefined && keys.includes('measure') && typeof o.y === 'string') {
      const m = fitParam(def, 'measure', o.y, []);
      if (m !== undefined) {
        params.measure = m;
        notes.push('y read as params.measure');
      }
    }
    // A status of "failed" is the runs view's `failed`.
    if (keys.includes('failed') && params.failed === undefined) {
      const st = String(o.status ?? params.status ?? '').toLowerCase();
      if (/^(failed|failure|error|errored|cancelled|canceled)$/.test(st)) {
        params.failed = true;
        notes.push('status read as params.failed');
      }
    }
    delete params.status;
    delete o.status;
    // Each value in the form the schema wants (a range in words as days, a plural as its singular).
    for (const k of Object.keys(params)) {
      if (!keys.includes(k)) continue;
      const fit = fitParam(def, k, params[k], notes);
      if (fit === undefined) {
        notes.push(
          `params.${k} ${JSON.stringify(params[k])} left out: it is not a value ${def.id} takes (${def.paramsGuide})`,
        );
        delete params[k];
      } else params[k] = fit;
    }
    // A param the view does not take is the checker's to name ("takes no param"), except an obvious stray.
    if (def.id === 'runs.timeline' && params.run === undefined) {
      const r = o.run ?? o.id;
      if (typeof r === 'string') {
        params.run = ENUM_WORDS[snake(r)] ?? r;
        delete o.run;
      }
    }
    // "last", "most recent", "current" name the newest run: the view's own word for it is "latest".
    if (
      def.id === 'runs.timeline' &&
      typeof params.run === 'string' &&
      ENUM_WORDS[snake(params.run)] === 'latest'
    ) {
      notes.push(`params.run ${JSON.stringify(params.run)} read as "latest"`);
      params.run = 'latest';
    }
  }
  if (Object.keys(params).length) o.params = params;
  else if (holder || 'params' in o) delete o.params;
  if (holder && holder !== 'params') delete o[holder];

  // Notes: a caption or description is the model's own word under the picture; a title is Core's to write.
  if (o.note === undefined) {
    const n = ['caption', 'description', 'comment', 'annotation', 'subtitle', 'explanation'].find(
      (k) => typeof o[k] === 'string',
    );
    if (n) {
      o.note = o[n];
      notes.push(`${n} read as note`);
      delete o[n];
    }
  }
  if (
    o.peek === undefined &&
    (o.digest !== undefined || o.summarise !== undefined || o.summarize !== undefined)
  ) {
    o.peek = Boolean(o.digest ?? o.summarise ?? o.summarize);
    notes.push('digest read as peek');
  }
  const dropped: string[] = [];
  for (const k of Object.keys(o)) {
    if (OWN.includes(k)) continue;
    if (INLINE.includes(k)) {
      dropped.push(k);
      delete o[k];
    } else if (
      STYLE.includes(k) ||
      k === 'x' ||
      k === 'y' ||
      k === 'digest' ||
      k === 'summarise' ||
      k === 'summarize'
    ) {
      dropped.push(k);
      delete o[k];
    }
  }
  if (dropped.some((k) => INLINE.includes(k)))
    notes.push(
      `${dropped.filter((k) => INLINE.includes(k)).join(', ')} left out: a ${kind} names a view and NVX Ancile reads the data; nothing is carried in the call`,
    );
  const style = dropped.filter((k) => !INLINE.includes(k));
  if (style.length)
    notes.push(`${style.join(', ')} left out: NVX Ancile chooses how it looks and writes the title`);
  return { o, def };
}

/** A chart: the question, the mark, the finding and the split, each read from the words models use. */
export function normaliseChart(spec: Obj, notes: string[], views: ViewLookup = surfaceViews): Obj {
  const { o, def } = common(spec, notes, views, 'chart');
  // chart_type / type / style: "pie" is a share (a 100% bar), the rest are marks.
  for (const k of [
    'chart_type',
    'chartType',
    'type',
    'kind',
    'visualization',
    'visualisation',
    'graph_type',
  ]) {
    const v = o[k];
    if (typeof v !== 'string') continue;
    delete o[k];
    const s = snake(v);
    if (s === 'pie' || s === 'donut' || s === 'doughnut') {
      if (o.question === undefined) o.question = 'share';
      notes.push(
        `${k} ${JSON.stringify(v)} read as question "share": a share is drawn as a 100% bar, never a pie`,
      );
    } else if (MARK_WORDS[s] && o.mark === undefined) {
      o.mark = MARK_WORDS[s];
      if (MARK_WORDS[s] !== s) notes.push(`${k} ${JSON.stringify(v)} read as mark ${MARK_WORDS[s]}`);
    } else if (QUESTION_WORDS[s] && o.question === undefined) {
      o.question = QUESTION_WORDS[s];
      notes.push(`${k} ${JSON.stringify(v)} read as question ${QUESTION_WORDS[s]}`);
    }
  }
  for (const k of ['purpose', 'intent', 'goal', 'show', 'shows', 'focus_on']) {
    if (typeof o[k] === 'string' && o.question === undefined && QUESTION_WORDS[snake(o[k] as string)]) {
      o.question = QUESTION_WORDS[snake(o[k] as string)];
      notes.push(`${k} read as question ${String(o.question)}`);
      delete o[k];
    }
  }
  if (
    typeof o.question === 'string' &&
    QUESTION_WORDS[snake(o.question)] &&
    o.question !== QUESTION_WORDS[snake(o.question)]
  ) {
    notes.push(`question ${JSON.stringify(o.question)} read as ${QUESTION_WORDS[snake(o.question)]}`);
    o.question = QUESTION_WORDS[snake(o.question)];
  }
  if (typeof o.mark === 'string' && MARK_WORDS[snake(o.mark)] && o.mark !== MARK_WORDS[snake(o.mark)]) {
    notes.push(`mark ${JSON.stringify(o.mark)} read as ${MARK_WORDS[snake(o.mark)]}`);
    o.mark = MARK_WORDS[snake(o.mark)];
  }
  for (const k of [
    'highlight',
    'emphasis',
    'emphasise',
    'emphasize',
    'headline',
    'insight',
    'finding',
    'focus',
  ]) {
    const v = o[k];
    if (typeof v === 'string' && o.lead === undefined && LEAD_WORDS[snake(v)]) {
      o.lead = LEAD_WORDS[snake(v)];
      notes.push(`${k} read as lead ${String(o.lead)}`);
    }
    if (k in o && k !== 'lead') delete o[k];
  }
  if (typeof o.lead === 'string' && LEAD_WORDS[snake(o.lead)] && o.lead !== LEAD_WORDS[snake(o.lead)]) {
    notes.push(`lead ${JSON.stringify(o.lead)} read as ${LEAD_WORDS[snake(o.lead)]}`);
    o.lead = LEAD_WORDS[snake(o.lead)];
  }
  if (o.split === undefined) {
    for (const k of [
      'stack_by',
      'stackBy',
      'color_by',
      'colorBy',
      'series_by',
      'seriesBy',
      'group',
      'segment',
      'breakdown_by',
    ]) {
      if (typeof o[k] === 'string') {
        o.split = ENUM_WORDS[snake(o[k] as string)] ?? snake(o[k] as string).replace(/s$/, '');
        notes.push(`${k} read as split`);
        delete o[k];
      }
    }
  }
  if (typeof o.split === 'string') {
    const s = snake(o.split);
    const fixed = ENUM_WORDS[s] ?? s.replace(/s$/, '');
    if (fixed !== o.split) notes.push(`split ${JSON.stringify(o.split)} read as ${fixed}`);
    o.split = fixed;
  }
  // What the view cannot answer is left out: NVX Ancile picks the picture, and says it did.
  if (def) {
    const wasLeft = (k: string, why: string) => {
      notes.push(`${k} ${JSON.stringify(o[k])} left out: ${why}`);
      delete o[k];
    };
    if (
      typeof o.question === 'string' &&
      !CHART_QUESTIONS_LATER[o.question as 'flow'] &&
      !questionFits(def, o.question)
    )
      wasLeft('question', `${def.id} cannot answer it, so NVX Ancile picks the picture`);
    if (typeof o.mark === 'string' && !(def.marks as readonly string[]).includes(o.mark))
      wasLeft('mark', `${def.id} draws ${def.marks.join(', ')}, and NVX Ancile picks one`);
    if (typeof o.lead === 'string' && !(def.findings as readonly string[]).includes(o.lead))
      wasLeft('lead', `${def.id} can lead with ${def.findings.join(', ')}`);
    if (typeof o.split === 'string' && !(def.splits ?? []).includes(o.split))
      wasLeft(
        'split',
        def.splits?.length
          ? `${def.id} splits by ${def.splits.join(', ')}`
          : `${def.id} has nothing to split by`,
      );
  }
  return o;
}

function column(def: ViewDef, raw: unknown): string | null {
  const ids = (def.columns ?? []).map((c) => c.id);
  const v = isObj(raw)
    ? (raw.id ?? raw.key ?? raw.field ?? raw.name ?? raw.accessor ?? raw.label ?? raw.header ?? raw.title)
    : raw;
  if (typeof v !== 'string') return null;
  const s = snake(v);
  const byId = ids.find((i) => snake(i) === s);
  if (byId) return byId;
  const byLabel = (def.columns ?? []).find((c) => snake(c.label) === s);
  if (byLabel) return byLabel.id;
  const w = COLUMN_WORDS[s];
  return w && ids.includes(w) ? w : null;
}

/** A table: the columns as the header words, the sort as "took desc", the filter as the runs view's `failed`. */
export function normaliseTable(spec: Obj, notes: string[], views: ViewLookup = surfaceViews): Obj {
  const { o, def } = common(spec, notes, views, 'table');
  for (const k of ['fields', 'headers', 'cols', 'show_columns', 'visible_columns']) {
    if (o.columns === undefined && Array.isArray(o[k])) {
      o.columns = o[k];
      notes.push(`${k} read as columns`);
    }
    if (k !== 'columns') delete o[k];
  }
  for (const k of ['sort_by', 'sortBy', 'order_by', 'orderBy', 'sorted_by', 'sortedBy', 'order']) {
    if (o.sort === undefined && o[k] !== undefined) {
      const dir = o.sort_order ?? o.sortOrder ?? o.direction ?? o.dir;
      o.sort = typeof o[k] === 'string' && typeof dir === 'string' ? { by: o[k], dir } : o[k];
      notes.push(`${k} read as sort`);
    }
    delete o[k];
  }
  for (const k of [
    'sort_order',
    'sortOrder',
    'direction',
    'dir',
    'limit',
    'top',
    'max_rows',
    'maxRows',
    'page_size',
    'pageSize',
    'per_page',
    'paginate',
    'pagination',
    'filter',
    'search',
  ]) {
    if (k in o) {
      if (!['sort_order', 'sortOrder', 'direction', 'dir'].includes(k))
        notes.push(`${k} left out: the person filters and sorts the table, and Core caps the rows`);
      delete o[k];
    }
  }
  if (!def) return o;
  if (Array.isArray(o.columns)) {
    const keep: string[] = [];
    const lost: string[] = [];
    for (const c of o.columns) {
      const id = column(def, c);
      if (id && !keep.includes(id)) keep.push(id);
      else if (!id) lost.push(typeof c === 'string' ? c : JSON.stringify(c).slice(0, 30));
    }
    if (lost.length)
      notes.push(
        `columns ${lost.map((x) => JSON.stringify(x)).join(', ')} left out: ${def.id} has ${(def.columns ?? []).map((c) => c.id).join(', ')}`,
      );
    if (keep.length >= 2) {
      if (JSON.stringify(keep) !== JSON.stringify(o.columns))
        notes.push("columns read as the view's own column ids");
      o.columns = keep;
    } else {
      delete o.columns;
      if (keep.length === 1) notes.push("one column is a list, so the view's own columns are shown");
    }
  }
  if (o.sort !== undefined) {
    let by: unknown;
    let dir: unknown;
    if (typeof o.sort === 'string') {
      const m = /^(-|\+)?\s*([\w .]+?)(?:\s+(asc|desc|ascending|descending))?$/i.exec(o.sort.trim());
      by = m?.[2];
      dir = m?.[3] ?? (m?.[1] === '-' ? 'desc' : m?.[1] === '+' ? 'asc' : undefined);
    } else if (isObj(o.sort)) {
      by = o.sort.by ?? o.sort.column ?? o.sort.field ?? o.sort.key ?? o.sort.id;
      dir = o.sort.dir ?? o.sort.direction ?? o.sort.order;
    }
    const id = column(def, by);
    if (!id) {
      notes.push(
        `sort ${JSON.stringify(by)} left out: ${def.id} has ${(def.columns ?? []).map((c) => c.id).join(', ')}`,
      );
      delete o.sort;
    } else {
      const d =
        typeof dir === 'string'
          ? /^desc/i.test(dir)
            ? 'desc'
            : /^asc/i.test(dir)
              ? 'asc'
              : undefined
          : undefined;
      const next = { by: id, ...(d && { dir: d }) };
      if (JSON.stringify(next) !== JSON.stringify(o.sort)) notes.push('sort read as { by, dir }');
      o.sort = next;
    }
  }
  return o;
}

/** A timeline: the view and a run (an id, or "last"). Inline events are left out: it reads the real steps. */
export function normaliseTimeline(spec: Obj, notes: string[], views: ViewLookup = surfaceViews): Obj {
  const { o } = common(spec, notes, views, 'timeline');
  return o;
}

/** Figures: the view and its range. Inline numbers are left out: Core reads them, with what they are set against. */
export function normaliseFigures(spec: Obj, notes: string[], views: ViewLookup = surfaceViews): Obj {
  const { o, def } = common(spec, notes, views, 'figures');
  // A figures view sets a period against the one before and writes its own headline: a comparison, a measure
  // or a finding asked for is left out (and said), not a reason to refuse the call.
  const left: string[] = [];
  const strip = (from: Obj, where: string) => {
    for (const k of Object.keys(from))
      if (FIGURES_STRAYS.includes(snake(k))) {
        left.push(`${where}${k}`);
        delete from[k];
      }
  };
  strip(o, '');
  if (isObj(o.params)) {
    strip(o.params, 'params.');
    if (!Object.keys(o.params).length) delete o.params;
  }
  if (left.length)
    notes.push(
      `${left.join(', ')} left out: ${def?.id ?? 'a figures view'} already sets the period against the one before and writes the headline, so send the view and days only`,
    );
  return o;
}

const DATA_KINDS = ['chart', 'table', 'timeline', 'figures'] as const;

/**
 * A whole call, if it is for a data kind (by its name or a name a model uses for it): the kind read as ours, a
 * spec written at the top of the call moved into `spec`, and the spec normalised. Any other call is returned
 * as it came. Pure, and safe to apply again.
 */
export function normaliseViewCall(
  raw: unknown,
  views: ViewLookup = surfaceViews,
): { call: unknown; notes: string[] } {
  if (!isObj(raw) || typeof raw.kind !== 'string') return { call: raw, notes: [] };
  const isDataKind = (DATA_KINDS as readonly string[]).includes(raw.kind);
  // A view's own id written as the kind ("lookup.stocks_prices"): the kind is the one that draws it, the view is that id.
  const asView = isDataKind ? undefined : views.list().find((v) => snake(v.id) === snake(raw.kind as string));
  const named = isDataKind ? raw.kind : (asView?.kinds[0] ?? VIEW_KIND_ALIASES[snake(raw.kind)]);
  if (!named) return { call: raw, notes: [] };
  const notes: string[] = [];
  if (asView)
    notes.push(`kind ${JSON.stringify(raw.kind)} is a view: read as kind ${named} with view ${asView.id}`);
  else if (named !== raw.kind) notes.push(`kind ${JSON.stringify(raw.kind)} read as ${named}`);
  const { kind: _kind, spec, ...rest } = raw;
  let body: Obj | undefined = isObj(spec) ? { ...spec } : undefined;
  if (!body && Object.keys(rest).length) {
    body = { ...rest };
    notes.push('the fields beside kind read as spec');
  }
  if (!body) return { call: { kind: named }, notes };
  if (asView && body.view === undefined) body.view = asView.id;
  const fixed = {
    chart: normaliseChart,
    table: normaliseTable,
    timeline: normaliseTimeline,
    figures: normaliseFigures,
  }[named as (typeof DATA_KINDS)[number]](body, notes, views);
  return { call: { kind: named, spec: fixed }, notes };
}

/** The four, in the shape BY_KIND in surface-normalise.ts takes. */
export const VIEW_NORMALISERS: Record<
  'chart' | 'table' | 'timeline' | 'figures',
  (s: Obj, notes: string[]) => Obj
> = {
  chart: (s, n) => normaliseChart(s, n),
  table: (s, n) => normaliseTable(s, n),
  timeline: (s, n) => normaliseTimeline(s, n),
  figures: (s, n) => normaliseFigures(s, n),
};
