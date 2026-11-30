/**
 * ------------------------------------------------------------------
 *  Title    |  compose: reading the shapes models write
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A model writes a card the way it writes HTML or an
 *           |  A2UI tree: div and p, items for children, a bare
 *           |  string for a text block, a list of strings for a
 *           |  checklist. This reads all of it as our blocks, so the
 *           |  checker sees one shape.
 *  How      |  `normaliseCompose(spec, notes)` renames, fills and
 *           |  unpacks, and says what it read differently. It never
 *           |  widens what a card may do: limits and safety stay the
 *           |  checker's (compose.ts).
 * ------------------------------------------------------------------
 */

import { COMPOSE_LIMITS, type ComposeType, isComposeType } from './compose';
import { normaliseSketch } from './compose-sketch';
import { type Obj, plain } from './rules';

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ------------------------------------------------------------------ reading the shapes models write */

const ALIASES: Record<string, ComposeType> = {
  // layout
  div: 'stack',
  section: 'stack',
  column: 'stack',
  vstack: 'stack',
  flex: 'stack',
  container: 'stack',
  group: 'stack',
  box: 'stack',
  article: 'stack',
  main: 'stack',
  form: 'stack',
  page: 'stack',
  root: 'stack',
  hstack: 'row',
  'flex-row': 'row',
  toolbar: 'row',
  inline: 'row',
  columns: 'grid',
  cards: 'grid',
  tiles: 'grid',
  panel: 'card',
  tile: 'card',
  modal: 'card',
  fieldset: 'card',
  tab: 'tabs',
  tabbar: 'tabs',
  tabview: 'tabs',
  details: 'accordion',
  collapsible: 'accordion',
  faq: 'accordion',
  disclosure: 'accordion',
  hr: 'divider',
  separator: 'divider',
  rule: 'divider',
  spacer: 'divider',
  // content
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  title: 'heading',
  header: 'heading',
  p: 'text',
  span: 'text',
  paragraph: 'text',
  label: 'text',
  caption: 'text',
  markdown: 'text',
  body: 'text',
  note: 'text',
  description: 'text',
  subtitle: 'text',
  ul: 'list',
  ol: 'list',
  bullets: 'list',
  bulletlist: 'list',
  numberedlist: 'list',
  steps: 'list',
  blockquote: 'quote',
  pullquote: 'quote',
  tag: 'badge',
  chip: 'badge',
  pill: 'badge',
  label_badge: 'badge',
  status: 'badge',
  alert: 'callout',
  banner: 'callout',
  tip: 'callout',
  warning: 'callout',
  admonition: 'callout',
  metric: 'stat',
  kpi: 'stat',
  statistic: 'stat',
  figure: 'stat',
  number: 'stat',
  stats: 'stat',
  meter: 'progress',
  progressbar: 'progress',
  gauge: 'progress',
  ring: 'progress',
  progressring: 'progress',
  dl: 'kv',
  keyvalue: 'kv',
  key_value: 'kv',
  properties: 'kv',
  facts: 'kv',
  details_list: 'kv',
  definitionlist: 'kv',
  img: 'image',
  picture: 'image',
  photo: 'image',
  barchart: 'chart',
  linechart: 'chart',
  sparkline: 'chart',
  spark: 'chart',
  graph: 'chart',
  bar: 'chart',
  line: 'chart',
  stepper: 'timeline',
  roadmap: 'timeline',
  itinerary: 'timeline',
  history: 'timeline',
  schedule: 'timeline',
  svg: 'sketch',
  drawing: 'sketch',
  canvas: 'sketch',
  illustration: 'sketch',
  diagram: 'sketch',
  schematic: 'sketch',
  vector: 'sketch',
  datatable: 'table',
  grid_table: 'table',
  comparison: 'table',
  matrix: 'table',
  // interactive
  todo: 'checklist',
  todolist: 'checklist',
  checkboxes: 'checklist',
  checkboxgroup: 'checklist',
  tasks: 'checklist',
  packinglist: 'checklist',
  checks: 'checklist',
  habits: 'tickgrid',
  habitgrid: 'tickgrid',
  habittracker: 'tickgrid',
  tracker: 'tickgrid',
  ticks: 'tickgrid',
  checkbox: 'toggle',
  switch: 'toggle',
  checkboxinput: 'toggle',
  textfield: 'input',
  textarea: 'input',
  text_input: 'input',
  textinput: 'input',
  field: 'input',
  datetimeinput: 'input',
  choicepicker: 'select',
  dropdown: 'select',
  radio: 'select',
  radiogroup: 'select',
  picker: 'select',
  choice: 'select',
  range: 'slider',
  cta: 'button',
  submit: 'button',
  link: 'button',
  action: 'button',
};
const LEVEL_OF: Record<string, number> = { h1: 1, h2: 2, h3: 3, h4: 3, title: 1, header: 1, subtitle: 3 };
const TONE_OF: Record<string, string> = {
  warning: 'warn',
  tip: 'info',
  alert: 'warn',
  banner: 'info',
  note: 'info',
};

const BLOCK_LISTS = [
  'blocks',
  'components',
  'children',
  'content',
  'sections',
  'items',
  'body',
  'layout',
  'elements',
  'ui',
];
/** The prop that holds the main list of each type, where a model might say `items`, `rows`, `steps` or `data`. */
const PRIMARY: Partial<Record<ComposeType, string>> = {
  list: 'items',
  checklist: 'items',
  kv: 'items',
  timeline: 'steps',
  table: 'rows',
  chart: 'data',
  select: 'options',
  accordion: 'items',
  tabs: 'tabs',
  tickgrid: 'rows',
};

const takeString = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
};
const first = (o: Raw, keys: readonly string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const drop = (o: Raw, keys: readonly string[]) => {
  for (const k of keys) delete o[k];
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** `{explicitList: [...]}` (A2UI), a single block, or a list. */
function blocksOf(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v) && Array.isArray(v.explicitList)) return v.explicitList as unknown[];
  if (isObj(v) && Array.isArray(v.children)) return v.children as unknown[];
  return v === undefined || v === null ? [] : [v];
}

function listItems(v: unknown): unknown[] {
  if (isObj(v) && !('label' in v) && !('text' in v) && !('title' in v))
    return Object.entries(v).map(([k, x]) => [k, x]);
  return arr(v);
}

/** The pairs of a kv: `{label, value}`, `[k, v]` or one key. */
function pairOf(x: unknown): Raw | null {
  if (Array.isArray(x)) return { label: takeString(x[0]) ?? '', value: takeString(x[1]) ?? '' };
  if (isObj(x)) {
    const label = takeString(first(x, ['label', 'key', 'k', 'name', 'term', 'title']));
    const value = takeString(first(x, ['value', 'v', 'text', 'description', 'definition']));
    if (label !== undefined || value !== undefined) return { label: label ?? '', value: value ?? '' };
    const e = Object.entries(x)[0];
    return e ? { label: e[0], value: takeString(e[1]) ?? '' } : null;
  }
  const s = takeString(x);
  return s === undefined ? null : { label: s, value: '' };
}

function normItems(type: ComposeType, raw: unknown, notes: string[]): unknown {
  const list = listItems(raw);
  switch (type) {
    case 'list':
      return list.map(
        (x) => takeString(isObj(x) ? first(x, ['text', 'label', 'title', 'content', 'name']) : x) ?? '',
      );
    case 'checklist':
      return list.map((x, i) => {
        if (isObj(x)) {
          const text = takeString(first(x, ['text', 'label', 'title', 'name', 'item', 'content'])) ?? '';
          const done = first(x, ['done', 'checked', 'complete', 'completed', 'value']);
          return {
            ...(takeString(x.id) && { id: takeString(x.id) }),
            text,
            ...(done === true && { done: true }),
          };
        }
        return { text: takeString(x) ?? `Item ${i + 1}` };
      });
    case 'kv':
      return list.map(pairOf).filter(Boolean);
    case 'timeline':
      return list.map((x) => {
        if (!isObj(x)) return { title: takeString(x) ?? '' };
        const title = takeString(first(x, ['title', 'label', 'name', 'step', 'text', 'event', 'what']));
        const text = takeString(first(x, ['text', 'detail', 'details', 'description', 'note', 'body']));
        const at = takeString(first(x, ['at', 'when', 'time', 'date', 'day', 'duration']));
        const state = takeString(first(x, ['state', 'status']));
        return {
          title: title ?? text ?? '',
          ...(text && text !== title && { text }),
          ...(at && { at }),
          ...(state && {
            state: /done|complete|finished|✓/i.test(state)
              ? 'done'
              : /doing|progress|active|current|now/i.test(state)
                ? 'doing'
                : 'todo',
          }),
        };
      });
    case 'select':
      return list.map((x) => {
        if (isObj(x)) {
          const label = takeString(first(x, ['label', 'text', 'name', 'title'])) ?? takeString(x.value) ?? '';
          return { value: takeString(first(x, ['value', 'id', 'key'])) ?? label, label };
        }
        const s = takeString(x) ?? '';
        return { value: s, label: s };
      });
    case 'accordion':
      return list.map((x) => {
        if (!isObj(x)) return { title: takeString(x) ?? '', children: [] };
        const title =
          takeString(first(x, ['title', 'label', 'question', 'summary', 'heading', 'name'])) ?? '';
        const kids = blocksOf(first(x, ['children', 'content', 'body', 'answer', 'text', 'items']));
        return { title, ...(x.open === true && { open: true }), children: kids };
      });
    case 'tabs':
      return list.map((x) => {
        if (!isObj(x)) return { label: takeString(x) ?? '', children: [] };
        const label = takeString(first(x, ['label', 'title', 'name', 'tab', 'heading'])) ?? '';
        return { label, children: blocksOf(first(x, ['children', 'content', 'body', 'blocks', 'items'])) };
      });
    case 'table':
      return list.map((r) =>
        Array.isArray(r)
          ? r.map((c) => takeString(c) ?? '')
          : isObj(r)
            ? Object.values(r).map((c) => takeString(c) ?? '')
            : [takeString(r) ?? ''],
      );
    case 'chart':
      return list.map((x, i) => {
        if (isObj(x))
          return {
            label: takeString(first(x, ['label', 'name', 'x', 'key', 'day', 'category'])) ?? String(i + 1),
            value: Number(first(x, ['value', 'y', 'v', 'count', 'amount'])),
          };
        if (Array.isArray(x)) return { label: takeString(x[0]) ?? String(i + 1), value: Number(x[1]) };
        return { label: String(i + 1), value: Number(x) };
      });
    default:
      void notes;
      return list;
  }
}

/** One block read as ours. Strings become text; names and props are mapped; children are read the same way. */
function normBlock(raw: unknown, data: Raw, notes: string[], depth: number): unknown {
  if (typeof raw === 'string' || typeof raw === 'number') return { type: 'text', text: String(raw) };
  if (Array.isArray(raw))
    return { type: 'stack', children: raw.map((x) => normBlock(x, data, notes, depth + 1)) };
  if (!isObj(raw)) return null;
  const o: Raw = { ...raw };
  const nameRaw = takeString(
    first(o, ['type', 'component', 'kind', 'tag', 'el', 'element', 'block', 'widget']),
  );
  if (nameRaw === undefined) {
    // A bare object with text or children: guess the nearest block.
    o.type =
      o.children || o.blocks || o.items
        ? 'stack'
        : o.text !== undefined || o.content !== undefined
          ? 'text'
          : undefined;
  } else {
    const low = nameRaw.toLowerCase().replace(/[\s-]+/g, '_');
    const key = low.replace(/_/g, '');
    const t = isComposeType(low)
      ? low
      : (ALIASES[low] ?? ALIASES[key] ?? (isComposeType(key) ? key : undefined));
    if (t && t !== low) notes.push(`${nameRaw} read as ${t}`);
    if (t === 'heading' && LEVEL_OF[low] && o.level === undefined) o.level = LEVEL_OF[low];
    if (t === 'callout' && TONE_OF[low] && o.tone === undefined) o.tone = TONE_OF[low];
    if (low === 'ol' || low === 'numberedlist' || low === 'steps') o.ordered = true;
    if (low === 'subtitle' && o.tone === undefined) o.tone = 'muted';
    o.type = t ?? nameRaw;
  }
  drop(o, ['component', 'kind', 'tag', 'el', 'element', 'block', 'widget']);
  const type = o.type as string;
  // `from: "name"` fills this block from `data` (small values the model wrote once).
  const from = takeString(first(o, ['from', 'source', 'ref', 'data_key', 'dataKey', 'bind']));
  if (from !== undefined && Object.hasOwn(data, from) && isComposeType(type)) {
    const v = data[from];
    const prim = PRIMARY[type];
    if (Array.isArray(v) && prim && o[prim] === undefined) o[prim] = v;
    else if (isObj(v)) {
      for (const [k, x] of Object.entries(v)) if (o[k] === undefined) o[k] = x;
    } else if (typeof v === 'string' && o.text === undefined) o.text = v;
    notes.push(`${from} filled from data`);
  }
  drop(o, ['from', 'source', 'ref', 'data_key', 'dataKey', 'bind']);
  if (!isComposeType(type)) return o;
  if (type === 'sketch') return normaliseSketch(o, notes);
  if (depth > COMPOSE_LIMITS.depth + 2) return o;

  // Common prop names.
  if (['text', 'heading', 'quote', 'badge', 'callout'].includes(type)) {
    const w = first(o, [
      'text',
      'content',
      'value',
      'label',
      'title',
      'body',
      'message',
      'caption',
      'description',
    ]);
    if (type === 'callout' && o.text === undefined) {
      if (typeof o.message === 'string') o.text = o.message;
      else if (w !== undefined && o.title === undefined) o.text = w;
      else if (o.title !== undefined && w !== undefined && w !== o.title) o.text = w;
    } else if (w !== undefined) o.text = w;
    if (type === 'text' && o.text === undefined && o.children)
      o.text = arr(o.children).map(takeString).filter(Boolean).join(' ');
    if (type === 'quote' && o.by === undefined) o.by = first(o, ['author', 'source', 'cite', 'attribution']);
    if (type === 'heading' && o.level === undefined) {
      const lv = Number(first(o, ['level', 'size']));
      if (Number.isFinite(lv)) o.level = lv;
      else if (o.variant === 'h1' || o.variant === 'h2' || o.variant === 'h3')
        o.level = Number(String(o.variant).slice(1));
    }
    if (type === 'text' && /^(h[1-5]|title)$/.test(String(o.variant ?? ''))) {
      o.type = 'heading';
      o.level = Math.min(3, Number(String(o.variant).slice(1)) || 1);
    }
    if (type === 'text' && o.variant === 'caption') o.tone = 'muted';
    if (type === 'badge' && o.tone === undefined) o.tone = first(o, ['color', 'variant', 'kind', 'status']);
  }
  if (type === 'stat') {
    o.label = first(o, ['label', 'title', 'name', 'metric', 'text']);
    o.value = first(o, ['value', 'number', 'amount', 'current', 'figure']);
    o.change = first(o, ['change', 'delta', 'trend', 'diff', 'vs', 'against']);
    o.hint = first(o, ['hint', 'caption', 'note', 'description', 'subtitle', 'sub']);
  }
  if (type === 'progress') {
    o.value = first(o, ['value', 'percent', 'percentage', 'progress', 'current', 'done']);
    o.max = first(o, ['max', 'total', 'of', 'goal', 'target']);
    o.label = first(o, ['label', 'title', 'name', 'text']);
    if (
      o.ring === undefined &&
      (low2(nameRaw) === 'ring' ||
        low2(nameRaw) === 'progressring' ||
        low2(nameRaw) === 'gauge' ||
        o.variant === 'ring' ||
        o.shape === 'ring' ||
        o.style === 'ring')
    )
      o.ring = true;
  }
  if (type === 'image') {
    o.src = first(o, ['src', 'url', 'uri', 'href', 'image']);
    o.alt = first(o, ['alt', 'description', 'label', 'title', 'text']);
  }
  if (type === 'icon') {
    o.name = first(o, ['name', 'icon', 'glyph', 'symbol']);
    o.label = first(o, ['label', 'title', 'text', 'alt']);
  }
  if (type === 'chart') {
    const mark = takeString(
      first(o, ['mark', 'chart', 'chart_type', 'chartType', 'variant', 'kind', 'shape']),
    );
    o.mark =
      mark && /line|area|trend/.test(mark)
        ? 'line'
        : mark && /spark/.test(mark)
          ? 'spark'
          : low2(nameRaw) === 'linechart'
            ? 'line'
            : low2(nameRaw) === 'sparkline' || low2(nameRaw) === 'spark'
              ? 'spark'
              : 'bar';
    if (o.data === undefined) o.data = first(o, ['points', 'values', 'series', 'items', 'rows']);
    if (isObj(o.data) && Array.isArray((o.data as Raw).points)) o.data = (o.data as Raw).points;
    if (Array.isArray(o.data) && Array.isArray(o.labels))
      o.data = (o.data as unknown[]).map((v, i) => ({
        label: takeString((o.labels as unknown[])[i]) ?? String(i + 1),
        value: v,
      }));
    drop(o, ['points', 'values', 'series', 'labels', 'chart', 'chart_type', 'chartType']);
  }
  if (type === 'timeline')
    o.steps = first(o, ['steps', 'items', 'events', 'stages', 'milestones', 'days', 'entries']);
  if (type === 'table') {
    const cols = first(o, ['columns', 'headers', 'header', 'head', 'cols']);
    const rows = first(o, ['rows', 'data', 'items', 'body']);
    o.columns = Array.isArray(cols)
      ? cols.map((c) =>
          isObj(c)
            ? (takeString(first(c, ['label', 'title', 'name', 'header', 'key'])) ?? '')
            : (takeString(c) ?? ''),
        )
      : undefined;
    if (Array.isArray(rows) && Array.isArray(cols) && rows.every(isObj) && cols.every(isObj)) {
      const keys = (cols as Raw[]).map(
        (c) => takeString(first(c, ['key', 'id', 'field', 'name', 'label', 'title'])) ?? '',
      );
      o.rows = (rows as Raw[]).map((r) => keys.map((k) => takeString(r[k]) ?? ''));
    } else if (Array.isArray(rows) && rows.length && rows.every(isObj) && o.columns === undefined) {
      const keys = Object.keys(rows[0] as Raw);
      o.columns = keys;
      o.rows = (rows as Raw[]).map((r) => keys.map((k) => takeString(r[k]) ?? ''));
    } else o.rows = rows;
    drop(o, ['headers', 'header', 'head', 'cols', 'data', 'items', 'body']);
  }
  if (type === 'checklist' || type === 'list' || type === 'kv')
    o.items = first(o, [
      'items',
      'entries',
      'options',
      'tasks',
      'rows',
      'children',
      'content',
      'list',
      'values',
      'data',
    ]);
  if (type === 'checklist') o.title = first(o, ['title', 'label', 'heading', 'name']);
  if (type === 'tickgrid') {
    o.rows = first(o, ['rows', 'habits', 'items', 'labels']);
    o.cols = first(o, ['cols', 'columns', 'days', 'dates', 'periods']);
    if (Array.isArray(o.rows))
      o.rows = (o.rows as unknown[]).map((r) =>
        isObj(r) ? (takeString(first(r, ['label', 'name', 'title', 'habit'])) ?? '') : (takeString(r) ?? ''),
      );
    if (Array.isArray(o.cols))
      o.cols = (o.cols as unknown[]).map((c) =>
        isObj(c) ? (takeString(first(c, ['label', 'name', 'title'])) ?? '') : (takeString(c) ?? ''),
      );
    if (o.cols === undefined && typeof o.count === 'number')
      o.cols = Array.from({ length: Math.min(31, Math.max(1, o.count)) }, (_, i) => String(i + 1));
  }
  if (type === 'toggle') {
    o.label = first(o, ['label', 'title', 'text', 'name', 'description']);
    o.value = first(o, ['value', 'checked', 'on', 'default', 'selected']);
  }
  if (type === 'input') {
    o.label = first(o, ['label', 'title', 'name', 'text']);
    o.placeholder = first(o, ['placeholder', 'hint', 'description']);
    if (
      o.long === undefined &&
      (low2(nameRaw) === 'textarea' ||
        o.variant === 'longText' ||
        o.multiline === true ||
        o.rows !== undefined)
    )
      o.long = true;
    if (
      o.number === undefined &&
      (o.variant === 'number' || o.inputType === 'number' || o.type_ === 'number')
    )
      o.number = true;
    o.value = first(o, ['value', 'default', 'initial']);
  }
  if (type === 'select') {
    o.label = first(o, ['label', 'title', 'name', 'text']);
    o.options = first(o, ['options', 'choices', 'items', 'values']);
    const v = first(o, ['value', 'default', 'selected', 'initial']);
    o.value = Array.isArray(v) ? v[0] : v;
  }
  if (type === 'slider') {
    o.label = first(o, ['label', 'title', 'name', 'text']);
    o.value = first(o, ['value', 'default', 'initial']);
  }
  if (type === 'button') {
    o.label = first(o, ['label', 'text', 'title', 'name', 'caption', 'child', 'content']);
    if (isObj(o.action) && isObj((o.action as Raw).event)) {
      o.send = true;
      o.action = undefined;
    } else if (typeof o.action === 'string') {
      // a registry action id: kept as it is
    } else if (first(o, ['registry', 'run', 'do', 'command', 'action_id']))
      o.action = first(o, ['registry', 'run', 'do', 'command', 'action_id']);
    else if (o.action !== undefined) o.action = undefined;
    if (o.href === undefined) o.href = first(o, ['url', 'link']);
    if (o.send === undefined && o.action === undefined && o.href === undefined) o.send = true;
    if (o.primary === undefined && (o.variant === 'primary' || o.kind === 'primary')) o.primary = true;
    drop(o, ['child', 'registry', 'run', 'do', 'command', 'action_id', 'url', 'link']);
  }
  if (type === 'stack' || type === 'row' || type === 'grid' || type === 'card') {
    const kidsRaw = first(o, [
      'children',
      'blocks',
      'components',
      'content',
      'items',
      'body',
      'elements',
      'child',
      'sections',
    ]);
    if (type === 'card') {
      o.title = first(o, ['title', 'heading', 'label', 'name', 'header']);
      if (o.tone === undefined) o.tone = first(o, ['variant', 'kind', 'status']);
    }
    if (type === 'grid' && o.cols === undefined) o.cols = first(o, ['columns', 'columnCount', 'count']);
    if (type === 'row' && o.wrap === undefined && o.nowrap !== true) o.wrap = true;
    o.children = blocksOf(kidsRaw).map((k) => normBlock(k, data, notes, depth + 1));
    drop(o, ['blocks', 'components', 'content', 'items', 'body', 'elements', 'child', 'sections']);
  } else if (type === 'tabs' || type === 'accordion') {
    const base = first(o, ['tabs', 'items', 'panels', 'sections', 'children']);
    const parts = (normItems(type, base, notes) as Raw[]).map((it) => ({
      ...it,
      children: arr(it.children).map((k) => normBlock(k, data, notes, depth + 1)),
    }));
    drop(o, ['items', 'panels', 'sections', 'children', 'tabs']);
    o[PRIMARY[type] as string] = parts;
  } else if (PRIMARY[type] !== undefined) {
    const prim = PRIMARY[type] as string;
    const v = o[prim];
    if (v !== undefined && type !== 'table' && type !== 'tickgrid' && type !== 'chart')
      o[prim] = normItems(type, v, notes);
    else if (type === 'chart' && v !== undefined) o.data = normItems('chart', v, notes);
  }
  if (o.title !== undefined && typeof o.title !== 'string') o.title = takeString(o.title);
  return o;
}
const low2 = (v: unknown) =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

/**
 * A compose call in the words models already use, read as ours, before the checker runs. It only renames, fills and
 * unpacks: every limit and safety rule stays the checker's. `notes` says what was read differently.
 */
export function normaliseCompose(s: Obj, notes: string[]): Obj {
  const data = isObj(s.data) ? s.data : {};
  const keys = BLOCK_LISTS.filter((k) => s[k] !== undefined);
  const looksLikeBlock = s.blocks === undefined && (s.type !== undefined || s.component !== undefined);
  const raw = looksLikeBlock
    ? [s]
    : blocksOf(keys.length ? (keys[0] === 'children' ? s.children : s[keys[0] as string]) : undefined);
  const title = plain(first(s, ['title', 'heading', 'name', 'header']));
  const blocks = raw.map((b) => normBlock(b, data, notes, 1)).filter((b) => b !== null);
  if (keys[0] && keys[0] !== 'blocks') notes.push(`${keys[0]} read as blocks`);
  const out: Obj = {};
  if (title) out.title = title.slice(0, COMPOSE_LIMITS.label * 2);
  out.blocks = blocks;
  if (Object.keys(data).length) notes.push('data was filled into the blocks that name it with from');
  return out;
}
