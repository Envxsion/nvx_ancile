/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: compose, a card the model lays out itself
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  When no pre-made kind fits, the model writes a compact
 *           |  tree of building blocks (stack, card, tabs, stat,
 *           |  checklist, chart, button ...) and NVX Ancile draws it
 *           |  with Aperture. It is the one kind where the model
 *           |  chooses the layout, and the only freedom it has: the
 *           |  blocks are a closed list, drawn from tokens.
 *  How      |  `{ title?, blocks: [{ type, ...props, children? }], data? }`.
 *           |  `normaliseCompose` reads the shapes models write first
 *           |  (HTML-ish and A2UI basic names, `items` for `children`,
 *           |  a string for a text block, a `from` that names a value
 *           |  in `data`). `checkCompose` cleans the tree: a block it
 *           |  cannot draw becomes a line of text with its reason, and
 *           |  only a spec with nothing drawable is refused. The
 *           |  stored spec is the cleaned one, so a check of it is
 *           |  the same again.
 *  Note     |  Safety is the same as for outside content: text is text
 *           |  (no HTML, no script), a link is http(s) only and the
 *           |  Cockpit draws it through the link guard, no secret-like
 *           |  field, a button runs nothing except through the gate,
 *           |  caps that stop a runaway and not a rich card. The
 *           |  person's own spend, runs and cache are views: the
 *           |  checker sends the model to the data kinds for those.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { SurfaceKindInfo } from '../surface-catalog';
import { normaliseCompose } from './compose-normalise';
import { cleanSketch } from './compose-sketch';
import { plain } from './rules';

export {
  parsePath,
  SKETCH_ANCHORS,
  SKETCH_ARROWS,
  SKETCH_FILLS,
  SKETCH_GROUNDS,
  SKETCH_LIMITS,
  SKETCH_PATH_COMMANDS,
  SKETCH_SHAPES,
  SKETCH_SIZES,
  SKETCH_SOLIDS,
  SKETCH_TONES,
  SKETCH_VIEWS,
  type SketchGround,
  type SketchShape,
  type SketchShapeType,
  type SketchTone,
  type SketchView,
  sketchWords,
} from './compose-sketch';
// CMP1c: the same maths the checker used, so the Cockpit draws what was checked.
export {
  type BoxGeo,
  boxFaces as sketchBoxFaces,
  type CylinderGeo,
  cylinderGeo as sketchCylinder,
  type Face as SketchFace,
  sceneBounds as sketchSceneBounds,
} from './compose-sketch-3d';
export {
  layoutTags as sketchLayoutTags,
  TAG as SKETCH_TAG,
  type TagEntry as SketchTagEntry,
  type TagLayout as SketchTagLayout,
  tagEntries as sketchTagEntries,
} from './compose-sketch-tags';
export { composeCount, composeLine, composeText, composeWire } from './compose-text';
export { normaliseCompose };

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Caps that stop a runaway, not a rich card. */
export const COMPOSE_LIMITS = {
  blocks: 400,
  depth: 10,
  bytes: 98304,
  text: 4000,
  label: 160,
  items: 80,
  rows: 60,
  columns: 10,
  tabs: 10,
  points: 80,
  tickCells: 400,
  options: 40,
} as const;

export const COMPOSE_LAYOUT = ['stack', 'row', 'grid', 'card', 'tabs', 'accordion', 'divider'] as const;
export const COMPOSE_CONTENT = [
  'heading',
  'text',
  'list',
  'quote',
  'badge',
  'callout',
  'stat',
  'progress',
  'kv',
  'image',
  'icon',
  'chart',
  'timeline',
  'table',
  'sketch',
] as const;
export const COMPOSE_INTERACTIVE = [
  'checklist',
  'tickgrid',
  'toggle',
  'input',
  'select',
  'slider',
  'button',
] as const;
export const COMPOSE_TYPES = [...COMPOSE_LAYOUT, ...COMPOSE_CONTENT, ...COMPOSE_INTERACTIVE] as const;
export type ComposeType = (typeof COMPOSE_TYPES)[number];
export const isComposeType = (t: unknown): t is ComposeType =>
  typeof t === 'string' && (COMPOSE_TYPES as readonly string[]).includes(t);

export const COMPOSE_TONES = ['neutral', 'info', 'success', 'warn', 'danger'] as const;

/** A block as stored: the checker's clean form. Props are plain data; `children` is the nested blocks. */
export interface ComposeBlock {
  type: string;
  id?: string;
  children?: ComposeBlock[];
  [prop: string]: unknown;
}
export interface ComposeSpec {
  title?: string;
  blocks: ComposeBlock[];
}

/** What the zod shape lets in; the checker does the real work (a bad block is text, not a refusal). */
export const ComposeSpecAny = z
  .object({
    title: z.string().max(2000).optional(),
    blocks: z.array(z.unknown()).max(2000),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ComposeSpecAny = z.infer<typeof ComposeSpecAny>;

/* ------------------------------------------------------------------ the checker: clean the tree, never refuse a card for one block */

export type ComposeProblemCode = 'compose_empty' | 'compose_too_big' | 'compose_view';

export interface ComposeProblem {
  code: ComposeProblemCode;
  message: string;
  where?: string;
}

export interface ComposeCheckContext {
  /** The action registry: a button that names an action not in it is drawn as text. */
  actions?: { has(id: string): boolean; destructive(id: string): boolean };
  /** The run read outside content: no button may run an action, and a button sends ids only. */
  tainted?: boolean;
}

const SECRET =
  /\b(password|passcode|passphrase|secret|api[ _-]?key|access[ _-]?key|private[ _-]?key|token|credential|cvv|cvc|card[ _-]?number|pin|ssn|otp)\b/i;
const APPROVAL_WORDS = /\b(approve|allow|grant|authori[sz]e|permit|accept the request)\b/i;
const CTRL = /[\p{Cc}‪-‮⁦-⁩]/gu;
const VIEW_WORDS =
  /\b(my|your|the)\s+(ai\s+)?(spend|spending|token usage|usage|runs?|run history|cache)\b|\btoken usage\b|\b(usage|spend|spending)\s+this\s+(week|month|year)\b|\b(spend|usage|cost|tokens?)\s+(by|per)\s+(model|day|engine)\b|\bcache\s+(hit|savings|rate)\b|\brecent runs\b|\bruns?\s+(history|timeline)\b|\bwhat (did )?(i|we) (spend|spent)\b|\bhow much (did )?(i|we) (spend|spent)\b/i;

export const COMPOSE_VIEW_SENTENCE =
  'A person’s own spend, usage, runs and cache are views, so compose never carries those numbers: use a chart, table, timeline or figures bound to a view instead.';

const line = (v: unknown, max: number): string | undefined => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : undefined;
  if (s === undefined) return undefined;
  // Text is text: marks and markup a model adds out of habit come off, nothing is added.
  const p = (plain(s) ?? '').replace(CTRL, '');
  return p.length > max ? `${p.slice(0, max - 1).trimEnd()}…` : p;
};
const para = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return line(v, max);
  const p = v
    .replace(CTRL, '')
    .split(/\r?\n/)
    .map((l) => plain(l) ?? '')
    .filter(Boolean)
    .join('\n');
  return p.length > max ? `${p.slice(0, max - 1).trimEnd()}…` : p;
};
const num = (v: unknown, lo: number, hi: number, dflt?: number): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v.toLowerCase())
    ? (v.toLowerCase() as T)
    : undefined;
const tone = (v: unknown): (typeof COMPOSE_TONES)[number] | undefined => {
  const t = typeof v === 'string' ? v.toLowerCase() : '';
  if (/^(ok|good|green|done|positive|up)$/.test(t)) return 'success';
  if (/^(warning|amber|yellow|caution)$/.test(t)) return 'warn';
  if (/^(error|red|bad|critical|negative|down|failed)$/.test(t)) return 'danger';
  if (/^(blue|note|tip|accent)$/.test(t)) return 'info';
  return oneOf(t, COMPOSE_TONES);
};

/** An address a link may have: http or https, nothing else. The Cockpit still draws it through the link guard. */
export function safeHref(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (s.length > 2000 || /[\s<>"]/.test(s)) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

interface State {
  ctx: ComposeCheckContext;
  count: number;
  drawn: number;
  ids: Set<string>;
  notes: ComposeProblem[];
  view: ComposeProblem | null;
}

const noteBlock = (why: string): ComposeBlock => ({
  type: 'text',
  text: `Not drawn: ${why}`,
  tone: 'muted',
  problem: true,
});

function newId(st: State, want: unknown, fallback: string): string {
  let base = typeof want === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}$/.test(want) ? want : fallback;
  let id = base;
  for (let n = 2; st.ids.has(id); n++) id = `${base.slice(0, 36)}_${n}`;
  st.ids.add(id);
  base = id;
  return base;
}

function viewCheck(st: State, ...texts: (string | undefined)[]) {
  if (st.view) return;
  for (const t of texts)
    if (t && VIEW_WORDS.test(t)) st.view = { code: 'compose_view', message: COMPOSE_VIEW_SENTENCE };
}

/** One block cleaned. A block that cannot be drawn is a line of text that says why. */
function cleanBlock(raw: unknown, st: State, depth: number, path: string): ComposeBlock {
  if (!isObj(raw)) return noteBlock(`${path} is not a block`);
  st.count++;
  const type = raw.type;
  if (!isComposeType(type))
    return noteBlock(
      `${typeof type === 'string' ? `"${String(type).slice(0, 30)}"` : 'a block with no type'} is not a block NVX Ancile draws (${COMPOSE_TYPES.join(', ')})`,
    );
  if (depth > COMPOSE_LIMITS.depth)
    return noteBlock(`${path} is nested more than ${COMPOSE_LIMITS.depth} levels deep`);
  if (st.count > COMPOSE_LIMITS.blocks)
    return noteBlock(`this card holds at most ${COMPOSE_LIMITS.blocks} blocks`);
  const L = COMPOSE_LIMITS;
  const kids = (list: unknown, at: string, take = L.blocks): ComposeBlock[] =>
    arr(list)
      .slice(0, take)
      .map((k, i) => cleanBlock(k, st, depth + 1, `${at}[${i}]`));
  const b: ComposeBlock = { type };
  const secretish = (...vs: unknown[]) => vs.some((v) => typeof v === 'string' && SECRET.test(v));
  switch (type) {
    case 'stack':
    case 'row':
      b.children = kids(raw.children, `${path}.children`);
      if (type === 'row') b.wrap = raw.wrap !== false;
      break;
    case 'grid':
      b.children = kids(raw.children, `${path}.children`);
      b.cols = num(raw.cols, 1, 6, 2) as number;
      break;
    case 'card': {
      const t = line(raw.title, L.label);
      if (t) b.title = t;
      const tn = tone(raw.tone);
      if (tn && tn !== 'neutral') b.tone = tn;
      b.children = kids(raw.children, `${path}.children`);
      viewCheck(st, t);
      break;
    }
    case 'tabs': {
      const tabs = arr(raw.tabs).slice(0, L.tabs);
      if (!tabs.length) return noteBlock('tabs needs at least one tab');
      b.tabs = tabs.map((t, i) => ({
        label: line(isObj(t) ? t.label : t, 60) || `Tab ${i + 1}`,
        children: kids(isObj(t) ? t.children : [], `${path}.tabs[${i}]`),
      }));
      break;
    }
    case 'accordion': {
      const items = arr(raw.items).slice(0, L.items);
      if (!items.length) return noteBlock('accordion needs at least one item');
      b.items = items.map((t, i) => ({
        title: line(isObj(t) ? t.title : t, L.label) || `Item ${i + 1}`,
        ...(isObj(t) && t.open === true && { open: true }),
        children: kids(isObj(t) ? t.children : [], `${path}.items[${i}]`),
      }));
      break;
    }
    case 'divider':
      break;
    case 'heading': {
      const t = line(raw.text, L.label);
      if (!t) return noteBlock('a heading with no words');
      b.text = t;
      b.level = num(raw.level, 1, 3, 2) as number;
      viewCheck(st, t);
      break;
    }
    case 'text': {
      const t = para(raw.text, L.text);
      if (!t) return noteBlock('a text block with no words');
      b.text = t;
      if (raw.tone === 'muted' || raw.tone === 'strong') b.tone = raw.tone;
      if (raw.problem === true) b.problem = true;
      const href = safeHref(raw.href);
      if (href) b.href = href;
      break;
    }
    case 'list': {
      const items = arr(raw.items)
        .slice(0, L.items)
        .map((x) => line(x, L.text))
        .filter((x): x is string => !!x);
      if (!items.length) return noteBlock('a list with no items');
      b.items = items;
      if (raw.ordered === true) b.ordered = true;
      break;
    }
    case 'quote': {
      const t = para(raw.text, L.text);
      if (!t) return noteBlock('a quote with no words');
      b.text = t;
      const by = line(raw.by, L.label);
      if (by) b.by = by;
      break;
    }
    case 'badge': {
      const t = line(raw.text, 40);
      if (!t) return noteBlock('a badge with no words');
      b.text = t;
      const tn = tone(raw.tone);
      if (tn && tn !== 'neutral') b.tone = tn;
      break;
    }
    case 'callout': {
      const t = para(raw.text, L.text);
      const title = line(raw.title, L.label);
      if (!t && !title) return noteBlock('a callout with no words');
      if (t) b.text = t;
      if (title) b.title = title;
      const tn = tone(raw.tone);
      b.tone = tn === 'success' || tn === 'warn' || tn === 'info' ? tn : tn === 'danger' ? 'warn' : 'info';
      break;
    }
    case 'stat': {
      const label = line(raw.label, 80);
      const value = line(raw.value, 40);
      if (!label || !value) return noteBlock('a stat needs a label and a value');
      b.label = label;
      b.value = value;
      const change = line(raw.change, 40);
      if (change) b.change = change;
      const hint = line(raw.hint, 120);
      if (hint) b.hint = hint;
      viewCheck(st, label);
      break;
    }
    case 'progress': {
      const max = num(raw.max, 0.0001, 1e9, 100) as number;
      const v =
        typeof raw.value === 'string' && /%\s*$/.test(raw.value)
          ? Number.parseFloat(raw.value) * (max / 100)
          : raw.value;
      const value = num(v, 0, max);
      if (value === undefined) return noteBlock('a progress block needs a number');
      b.value = value;
      b.max = max;
      const label = line(raw.label, 80);
      if (label) b.label = label;
      const t = line(raw.text, 60);
      if (t) b.text = t;
      if (raw.ring === true) b.ring = true;
      viewCheck(st, label);
      break;
    }
    case 'kv': {
      const items = arr(raw.items)
        .slice(0, L.items)
        .filter(isObj)
        .map((x) => ({ label: line(x.label, 80) ?? '', value: line(x.value, 400) ?? '' }))
        .filter((x) => x.label || x.value);
      if (!items.length) return noteBlock('a key and value list with no items');
      b.items = items;
      viewCheck(st, ...items.map((x) => x.label));
      break;
    }
    case 'image': {
      const src = safeHref(raw.src);
      const alt = line(raw.alt, 200) ?? '';
      if (!src)
        return noteBlock(`an image needs a web address that starts with https (${alt || 'no description'})`);
      b.src = src;
      b.alt = alt;
      break;
    }
    case 'icon': {
      const name = line(raw.name, 40);
      if (!name || !/^[a-z0-9_.-]+$/i.test(name)) return noteBlock('an icon needs the name of an icon');
      b.name = name.toLowerCase();
      const label = line(raw.label, 60);
      if (label) b.label = label;
      break;
    }
    case 'chart': {
      const data = arr(raw.data)
        .slice(0, L.points)
        .map((p, i) =>
          isObj(p) ? { label: line(p.label, 40) ?? String(i + 1), value: Number(p.value) } : null,
        )
        .filter((p): p is { label: string; value: number } => p !== null && Number.isFinite(p.value));
      if (data.length < 2) return noteBlock('a chart needs at least two numbers; write one number as text');
      b.mark = raw.mark === 'line' || raw.mark === 'spark' ? raw.mark : 'bar';
      b.data = data;
      const t = line(raw.title, L.label);
      if (t) b.title = t;
      const u = line(raw.unit, 12);
      if (u) b.unit = u;
      viewCheck(st, t);
      break;
    }
    case 'timeline': {
      const steps = arr(raw.steps)
        .slice(0, L.items)
        .filter(isObj)
        .map((s) => ({
          title: line(s.title, L.label) ?? '',
          ...(line(s.text, 600) && { text: line(s.text, 600) }),
          ...(line(s.at, 40) && { at: line(s.at, 40) }),
          ...(oneOf(s.state, ['done', 'doing', 'todo']) && {
            state: oneOf(s.state, ['done', 'doing', 'todo']),
          }),
        }))
        .filter((s) => s.title);
      if (!steps.length) return noteBlock('a timeline with no steps');
      b.steps = steps;
      break;
    }
    case 'table': {
      const columns = arr(raw.columns)
        .slice(0, L.columns)
        .map((c) => line(c, 60) ?? '');
      const rows = arr(raw.rows)
        .slice(0, L.rows)
        .filter(Array.isArray)
        .map((r) => (r as unknown[]).slice(0, L.columns).map((c) => line(c, 200) ?? ''));
      if (!rows.length) return noteBlock('a table with no rows');
      if (columns.some(Boolean)) b.columns = columns;
      b.rows = rows;
      viewCheck(st, ...columns);
      break;
    }
    case 'sketch': {
      // A drawing: the shapes are checked as a whole, and a drawing with one wrong shape is not drawn half-wrong.
      const d = cleanSketch(raw);
      if (!d.ok) return noteBlock(d.why);
      st.drawn++;
      viewCheck(st, typeof d.value.title === 'string' ? d.value.title : undefined);
      return d.value as ComposeBlock;
    }
    case 'checklist': {
      const items = arr(raw.items)
        .slice(0, L.items)
        .filter(isObj)
        .map((x, i) => ({
          id: newId(st, x.id, `c${i + 1}_${st.count}`),
          text: line(x.text, 300) ?? '',
          ...(x.done === true && { done: true }),
        }))
        .filter((x) => x.text);
      if (!items.length) return noteBlock('a checklist with no items');
      b.id = newId(st, raw.id, `checks${st.count}`);
      b.items = items;
      const t = line(raw.title, L.label);
      if (t) b.title = t;
      break;
    }
    case 'tickgrid': {
      const rows = arr(raw.rows)
        .slice(0, 40)
        .map((r) => line(r, 80) ?? '')
        .filter(Boolean);
      const cols = arr(raw.cols)
        .slice(0, 31)
        .map((c) => line(c, 12) ?? '')
        .filter(Boolean);
      if (!rows.length || !cols.length) return noteBlock('a tick grid needs rows and columns');
      if (rows.length * cols.length > L.tickCells)
        return noteBlock(`a tick grid holds at most ${L.tickCells} cells`);
      b.id = newId(st, raw.id, `ticks${st.count}`);
      b.rows = rows;
      b.cols = cols;
      break;
    }
    case 'toggle':
    case 'input':
    case 'select':
    case 'slider': {
      const label = line(raw.label, L.label);
      if (!label) return noteBlock(`a ${type} needs a label`);
      if (secretish(label, raw.id, raw.placeholder))
        return noteBlock(
          'NVX Ancile never asks for a secret in a card. Send the person to Settings › Models',
        );
      b.id = newId(st, raw.id, `${type}${st.count}`);
      b.label = label;
      if (type === 'toggle' && raw.value === true) b.value = true;
      if (type === 'input') {
        const ph = line(raw.placeholder, 120);
        if (ph) b.placeholder = ph;
        if (raw.long === true) b.long = true;
        if (raw.number === true) b.number = true;
        const v = line(raw.value, 2000);
        if (v) b.value = v;
      }
      if (type === 'select') {
        const seen = new Set<string>();
        const options = arr(raw.options)
          .slice(0, L.options)
          .filter(isObj)
          .map((o) => ({ value: line(o.value, 80) ?? '', label: line(o.label, 100) ?? '' }))
          .filter((o) => o.value && o.label && !seen.has(o.value) && seen.add(o.value));
        if (options.length < 2) return noteBlock('a select needs at least two options');
        b.options = options;
        const v = line(raw.value, 80);
        if (v && options.some((o) => o.value === v)) b.value = v;
      }
      if (type === 'slider') {
        const min = num(raw.min, -1e9, 1e9, 0) as number;
        const max = num(raw.max, min + 1e-9, 1e9, min + 100) as number;
        b.min = min;
        b.max = max;
        b.step = num(raw.step, 1e-9, 1e9, max - min > 20 ? 1 : (max - min) / 20) as number;
        b.value = num(raw.value, min, max, min) as number;
        const u = line(raw.unit, 12);
        if (u) b.unit = u;
      }
      break;
    }
    case 'button': {
      const label = line(raw.label, 60);
      if (!label) return noteBlock('a button needs a label');
      if (APPROVAL_WORDS.test(label) || secretish(label))
        return noteBlock(
          `the button "${label.slice(0, 30)}" reads like the permission gate, which a card cannot stand in for`,
        );
      b.label = label;
      if (raw.primary === true) b.primary = true;
      const href = safeHref(raw.href);
      if (typeof raw.action === 'string' && raw.action) {
        if (st.ctx.tainted)
          return noteBlock(
            `the button "${label}" would run an action, which a card made from outside content cannot offer`,
          );
        if (st.ctx.actions && !st.ctx.actions.has(raw.action))
          return noteBlock(`the button "${label}" names an action NVX Ancile does not have`);
        b.action = raw.action.slice(0, 80);
        b.id = newId(st, raw.id, `act${st.count}`);
      } else if (href) {
        b.href = href;
      } else {
        b.send = true;
        b.id = newId(st, raw.id, `send${st.count}`);
      }
      break;
    }
  }
  st.drawn++;
  return b;
}

/** The first few reasons the blocks of a refused card gave ("Not drawn: …"), searched through nested children. */
function notDrawn(blocks: readonly ComposeBlock[]): string[] {
  const out: string[] = [];
  const walk = (bs: unknown) => {
    for (const b of arr(bs)) {
      if (out.length >= 3 || !isObj(b)) return;
      if (b.type === 'text' && b.problem === true && typeof b.text === 'string')
        out.push(b.text.replace(/^Not drawn: /, '').slice(0, 200));
      else walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/** One loose block (from A2UI) read and cleaned like a card's; null when it cannot be drawn. */
export function cleanLooseBlock(raw: unknown, ctx: ComposeCheckContext = {}): ComposeBlock | null {
  const read = normaliseCompose({ blocks: [raw] }, []);
  const c = checkCompose(read as ComposeSpecAny, ctx);
  const b = c.ok ? c.spec.blocks[0] : undefined;
  return b && !(b.type === 'text' && b.problem === true) ? b : null;
}

export type ComposeResult =
  | { ok: true; spec: ComposeSpec; parts: number }
  | { ok: false; problems: ComposeProblem[] };

/** Check and clean a compose spec. A block that cannot be drawn becomes text with its reason; only an unreadable spec is refused. */
export function checkCompose(spec: ComposeSpecAny, ctx: ComposeCheckContext = {}): ComposeResult {
  if (new TextEncoder().encode(JSON.stringify(spec)).length > COMPOSE_LIMITS.bytes)
    return {
      ok: false,
      problems: [
        {
          code: 'compose_too_big',
          where: 'spec',
          message: `This card is over ${Math.round(COMPOSE_LIMITS.bytes / 1024)} KB. Cut it down to what matters, or split it into tabs of less.`,
        },
      ],
    };
  const st: State = { ctx, count: 0, drawn: 0, ids: new Set(), notes: [], view: null };
  const title = line(spec.title, COMPOSE_LIMITS.label);
  viewCheck(st, title);
  const blocks = spec.blocks
    .slice(0, COMPOSE_LIMITS.blocks)
    .map((b, i) => cleanBlock(b, st, 1, `blocks[${i}]`));
  if (st.view) return { ok: false, problems: [st.view] };
  const hasDrawn = st.drawn > 0 && blocks.some((b) => !(b.type === 'text' && b.problem === true));
  if (!hasDrawn) {
    // 27 Nov: the refusal named no reason, so a model sent back to mend its card (keystone/loop.ts) could only guess.
    const why = notDrawn(blocks);
    return {
      ok: false,
      problems: [
        {
          code: 'compose_empty',
          where: 'blocks',
          message: why.length
            ? `Nothing in this card could be drawn: ${why.join('; ')}. Fix those blocks and send the card again; the types are ${COMPOSE_TYPES.join(', ')}.`
            : `Nothing in this card could be drawn. Send blocks like {"type":"card","title":"…","children":[{"type":"text","text":"…"}]}; the types are ${COMPOSE_TYPES.join(', ')}.`,
        },
      ],
    };
  }
  return { ok: true, spec: { ...(title && { title }), blocks }, parts: st.count };
}

/** The buttons of a stored compose card that run a registry action: what the press route reads. */
export function composeActions(
  spec: Record<string, unknown>,
): { id: string; label: string; action: string }[] {
  const out: { id: string; label: string; action: string }[] = [];
  const walk = (bs: unknown) => {
    for (const b of arr(bs)) {
      if (!isObj(b)) continue;
      if (b.type === 'button' && typeof b.action === 'string' && typeof b.id === 'string')
        out.push({ id: b.id, label: typeof b.label === 'string' ? b.label : '', action: b.action });
      walk(b.children);
      for (const t of arr(b.tabs)) if (isObj(t)) walk(t.children);
      for (const t of arr(b.items)) if (isObj(t)) walk(t.children);
    }
  };
  walk(spec.blocks);
  return out;
}

/* ------------------------------------------------------------------ the guide */

/** The line in the tool's description: only when no pre-made kind fits, and then freely. */
export const COMPOSE_USE =
  'compose {title?, blocks [{type, ...props, children?}]}: a card you lay out yourself, ONLY when no kind above fits; then use it freely (see its guide); a sketch block draws any diagram, map or still 3D view';
/** The same line when the person asked for custom cards only (Settings > Answers): compose is the default. */
export const COMPOSE_USE_DEFAULT =
  'compose {title?, blocks [{type, ...props, children?}]}: your default, lay out each card yourself and use it freely (see its guide); a sketch block draws any diagram, map or still 3D view';

export const COMPOSE_INFO: SurfaceKindInfo = {
  available: true,
  use: COMPOSE_USE,
  guide: [
    'compose: a card you design from building blocks. A pre-made kind first when one fits exactly; when none does, use compose freely: something big, complex, confusing or dull gets a card; so can an everyday job (a packing list, a plan for the week, a recipe, a habit grid). A short answer needs no card: write it.',
    'Shape: {title?, blocks: [{type, ...props, children?}]}. Optional data {name: [...]} for small values you write once; a block says {"from":"name"}.',
    'Layout: stack, row, grid{cols}, card{title,tone}, tabs{tabs:[{label,children}]}, accordion{items:[{title,children}]}, divider.',
    'Content: heading{text,level 1-3}, text{text,tone muted|strong}, list{items,ordered}, quote{text,by}, badge{text,tone}, callout{tone info|success|warn,title,text}, stat{label,value,change,hint}, progress{label,value,max,ring}, kv{items:[{label,value}]}, image{src https,alt}, icon{name}, chart{mark bar|line|spark,data:[{label,value}],title,unit}, timeline{steps:[{title,text,at,state done|doing|todo}]}, table{columns,rows}.',
    'Interactive (values are kept for the person): checklist{id,title,items:[{text,done}]} with progress shown, tickgrid{id,rows,cols} for a habit grid, toggle{id,label}, input{id,label,long}, select{id,label,options:[{value,label}]}, slider{id,label,min,max,step}. button{label}: sends their choices back to you; button{label,action} runs a registry action through the permission gate.',
    'Draw anything spatial (a map, a pinout, parts and how they connect, a layout): sketch{w,h 40-800,title,ground grid|blueprint|dots|ruler (solids default to blueprint),shapes} of rect{x,y,w,h,r}, circle{cx,cy,r}, ellipse{cx,cy,rx,ry}, line{x1,y1,x2,y2,arrow end|start|both}, poly{points:[[x,y]],closed}, path{d: capital M L H V C Q A Z only}, text{x,y,text,size s|m|l,anchor start|middle|end}. Any shape: tone ink|muted|accent|info|success|warn|danger|gold, fill none|soft|solid|linear|radial, depth 0-2 (raised), dash true|dot, label (hover name), tag (a callout with a leader line, placed for you, max 24), group (draws in together). Max 240 shapes; tones, never colours or SVG.',
    'Never project a solid by hand: box{x,y,z,w,d,h} and cylinder{x,y,z,r,h} in any units; the sketch turns, fits, shades and orders them (view iso|top|front or {yaw,pitch}), so tag them and leave the rest to it. repeat{count,dx,dy,dz,from,by,shapes} writes a part once ({n} in a word is its number: 40 pins are two repeats, odd and even); g{x,y,scale,rotate,shapes} moves flat shapes as one. e.g. {"type":"sketch","w":320,"h":220,"shapes":[{"type":"box","x":0,"y":0,"w":60,"d":40,"h":3,"tone":"success","tag":"Board"},{"type":"repeat","count":10,"dx":5,"shapes":[{"type":"cylinder","x":5,"y":3,"z":3,"r":1.2,"h":4,"tone":"gold","label":"Pin {n}"}]}]}',
    'Never: HTML or Markdown (text is text), a secret field, a button that reads like an approval, the person’s own spend, usage, runs or cache numbers (use chart, table, timeline or figures bound to a view). A block that cannot be drawn is shown as a line saying why; the rest still draws.',
  ].join('\n'),
  example: {
    kind: 'compose',
    spec: {
      title: 'Weekend in Lisbon',
      blocks: [
        {
          type: 'grid',
          cols: 3,
          children: [
            { type: 'stat', label: 'Flights', value: '£184', change: '-£22 vs last week' },
            { type: 'stat', label: 'Hotel, 2 nights', value: '£210' },
            { type: 'progress', label: 'Packed', value: 3, max: 8 },
          ],
        },
        {
          type: 'tabs',
          tabs: [
            {
              label: 'Plan',
              children: [
                {
                  type: 'timeline',
                  steps: [
                    { title: 'Land and check in', at: 'Fri 3 pm' },
                    { title: 'Pastéis de Belém', at: 'Sat 10 am' },
                  ],
                },
              ],
            },
            {
              label: 'Pack',
              children: [
                {
                  type: 'checklist',
                  id: 'pack',
                  items: [{ text: 'Passport' }, { text: 'Charger' }, { text: 'Comfortable shoes' }],
                },
              ],
            },
          ],
        },
        { type: 'button', label: 'Plan the Saturday around this', primary: true },
      ],
    },
  },
};
