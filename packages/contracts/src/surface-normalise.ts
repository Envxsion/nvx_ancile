/**
 * ------------------------------------------------------------------
 *  Title    |  A surface call in the words models already use
 *  Ref      |  DESIGN.md §13.24 · spec DI3 §2.6
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Models write forms and choices the way the web and form
 *           |  libraries do: `title` for the question, `select` for a
 *           |  pick, options as plain strings, `name` for an id,
 *           |  `required: true` on a field. Refusing those turned real
 *           |  answers into a list of questions in prose (Sonnet 5.5,
 *           |  24 Nov: two tries, two refusals, then words). This maps
 *           |  the common names onto ours before the checker runs, so
 *           |  any model's first try is drawn.
 *  How      |  Pure. Renames keys, turns string options into
 *           |  { id, label }, makes ids from labels when there are
 *           |  none, fills a form's submit, and drops keys that only
 *           |  style or describe (placeholder, help). Says what it did,
 *           |  in `notes`, so the model learns the shape.
 *  Note     |  It only renames and fills. It never widens what a spec
 *           |  may say: every limit, refusal and safety rule stays the
 *           |  checker's, and a secret-like field is still refused.
 * ------------------------------------------------------------------
 */

import { normaliseCanvas } from './surface-kinds/canvas';
import { normaliseChanges } from './surface-kinds/changes';
import { normaliseCompose } from './surface-kinds/compose';
import { normaliseMemory } from './surface-kinds/memory';
import { normalisePlan } from './surface-kinds/plan';
import { normaliseSchedule } from './surface-kinds/schedule';
import { VIEW_NORMALISERS } from './surface-normalise-views';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A local id from a label: letters, digits and `_`, at most 40, never empty. */
export function idFromLabel(label: string, used: Set<string>, fallback: string): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 36) || fallback;
  let id = /^[a-z0-9]/.test(base) ? base : `o_${base}`;
  for (let n = 2; used.has(id); n++) id = `${base.slice(0, 34)}_${n}`;
  used.add(id);
  return id;
}

/** Move the first of `from` that is present to `to`, when `to` is missing. */
function rename(o: Obj, to: string, from: readonly string[], notes: string[], where: string): void {
  if (o[to] !== undefined) {
    for (const f of from) delete o[f];
    return;
  }
  for (const f of from) {
    if (o[f] !== undefined) {
      o[to] = o[f];
      delete o[f];
      notes.push(`${where}${f} read as ${to}`);
      return;
    }
  }
}

const LABEL_KEYS = ['label', 'name', 'title', 'text', 'question', 'prompt', 'value'] as const;

/** An option as `{ id, label, note? }` from a string, a number or an object in any of the usual shapes. */
function option(raw: unknown, used: Set<string>, i: number, notes: string[], where: string): Obj | null {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const label = String(raw);
    return { id: idFromLabel(label, used, `o${i + 1}`), label };
  }
  if (!isObj(raw)) return null;
  const o: Obj = { ...raw };
  if (o.label === undefined) {
    const k = LABEL_KEYS.find((x) => x !== 'label' && typeof o[x] === 'string');
    if (k) o.label = o[k];
  }
  if (o.id === undefined) {
    const k = ['value', 'key', 'name', 'slug'].find(
      (x) => typeof o[x] === 'string' || typeof o[x] === 'number',
    );
    o.id = k ? String(o[k]) : undefined;
  }
  rename(o, 'note', ['description', 'detail', 'details', 'hint', 'subtitle', 'help'], notes, where);
  for (const k of [
    'name',
    'title',
    'text',
    'value',
    'key',
    'slug',
    'question',
    'prompt',
    'selected',
    'disabled',
  ])
    if (k !== 'id' && k !== 'label') delete o[k];
  const label = typeof o.label === 'string' ? o.label : String(o.id ?? '');
  if (typeof o.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(o.id) || used.has(o.id))
    o.id = idFromLabel(label, used, `o${i + 1}`);
  else used.add(o.id);
  o.label = label;
  return o;
}

function options(list: unknown, notes: string[], where: string): Obj[] | unknown {
  if (!Array.isArray(list)) return list;
  const used = new Set<string>();
  const out = list
    .map((x, i) => option(x, used, i, notes, `${where}[${i}].`))
    .filter((x): x is Obj => x !== null);
  if (list.some((x) => typeof x === 'string'))
    notes.push(`${where.replace(/\.$/, '')}: plain strings read as { id, label }`);
  return out;
}

const FIELD_TYPES: Record<string, string> = {
  select: 'one',
  dropdown: 'one',
  radio: 'one',
  enum: 'one',
  choice: 'one',
  single: 'one',
  multiselect: 'many',
  multi_select: 'many',
  'multi-select': 'many',
  checkboxes: 'many',
  multi: 'many',
  multiple: 'many',
  textarea: 'long',
  paragraph: 'long',
  multiline: 'long',
  longtext: 'long',
  checkbox: 'switch',
  boolean: 'switch',
  bool: 'switch',
  toggle: 'switch',
  yesno: 'switch',
  int: 'number',
  integer: 'number',
  float: 'number',
  numeric: 'number',
  slider: 'range',
  string: 'text',
  input: 'text',
  short: 'text',
  shorttext: 'text',
  datetime: 'date',
  'datetime-local': 'date',
  upload: 'file',
};

function field(raw: unknown, used: Set<string>, i: number, notes: string[]): unknown {
  if (!isObj(raw)) return raw;
  const f: Obj = { ...raw };
  const w = `fields[${i}].`;
  rename(f, 'label', ['question', 'title', 'prompt', 'text', 'name_label'], notes, w);
  rename(f, 'value', ['default', 'defaultValue', 'default_value', 'initial'], notes, w);
  if (typeof f.type === 'string') {
    const t = f.type.toLowerCase();
    if (FIELD_TYPES[t]) {
      notes.push(`${w}type ${f.type} read as ${FIELD_TYPES[t]}`);
      f.type = FIELD_TYPES[t];
    } else f.type = t;
  } else if (Array.isArray(f.options)) f.type = f.multiple === true ? 'many' : 'one';
  else f.type = 'text';
  if (f.multiple === true && f.type === 'one') f.type = 'many';
  if (f.id === undefined && (typeof f.name === 'string' || typeof f.key === 'string')) f.id = f.name ?? f.key;
  const label = typeof f.label === 'string' ? f.label : String(f.id ?? `Field ${i + 1}`);
  if (f.label === undefined) f.label = label;
  if (typeof f.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(f.id) || used.has(f.id))
    f.id = idFromLabel(label, used, `f${i + 1}`);
  else used.add(f.id);
  if (f.options !== undefined) {
    const opts = options(f.options, notes, `${w}options`);
    f.options = Array.isArray(opts)
      ? opts.map((o) => ({ id: (o as Obj).id, label: (o as Obj).label }))
      : opts;
  }
  const checks: Obj = isObj(f.checks) ? { ...f.checks } : {};
  if (f.required === true) checks.required = true;
  if (typeof f.min === 'number') checks.min = f.min;
  if (typeof f.max === 'number') checks.max = f.max;
  if (typeof f.maxLength === 'number') checks.length = f.maxLength;
  if (Object.keys(checks).length) f.checks = checks;
  for (const k of [
    'name',
    'key',
    'required',
    'min',
    'max',
    'maxLength',
    'placeholder',
    'help',
    'hint',
    'description',
    'multiple',
    'step',
    'unit',
  ])
    delete f[k];
  return f;
}

function choices(s: Obj, notes: string[]): Obj {
  rename(s, 'ask', ['question', 'title', 'prompt', 'label', 'text', 'message'], notes, '');
  rename(s, 'options', ['choices', 'items', 'answers'], notes, '');
  if (s.multiple === true || s.multi === true || s.multiSelect === true) s.pick = 'many';
  if (s.pick === 'single' || s.pick === 'radio') s.pick = 'one';
  if (s.pick === 'multiple' || s.pick === 'multi') s.pick = 'many';
  s.options = options(s.options, notes, 'options');
  for (const k of ['multiple', 'multi', 'multiSelect', 'description', 'type']) delete s[k];
  return s;
}

function form(s: Obj, notes: string[]): Obj {
  rename(s, 'ask', ['question', 'title', 'prompt', 'description', 'intro', 'message', 'label'], notes, '');
  rename(s, 'fields', ['questions', 'inputs', 'items', 'properties'], notes, '');
  rename(s, 'submit', ['submitLabel', 'submit_label', 'button', 'buttonLabel', 'cta', 'action'], notes, '');
  if (s.submit === undefined) {
    s.submit = 'Send answers';
    notes.push('submit was missing: "Send answers"');
  }
  if (isObj(s.fields)) {
    // A JSON-Schema-like map of fields: { name: { type, title, ... } }.
    s.fields = Object.entries(s.fields).map(([k, v]) =>
      isObj(v) ? { id: k, ...v } : { id: k, label: String(v) },
    );
  }
  if (Array.isArray(s.fields)) {
    const used = new Set<string>();
    s.fields = s.fields.map((f, i) => field(f, used, i, notes));
  }
  for (const k of ['description', 'type', 'subtitle']) delete s[k];
  return s;
}

function compare(s: Obj, notes: string[]): Obj {
  rename(s, 'items', ['options', 'rows', 'things', 'products', 'candidates'], notes, '');
  rename(s, 'attributes', ['columns', 'criteria', 'dimensions', 'features', 'aspects', 'headers'], notes, '');
  rename(s, 'note', ['summary', 'footnote', 'caption'], notes, '');
  const usedA = new Set<string>();
  const attrs = Array.isArray(s.attributes)
    ? s.attributes
        .map((a, i) => option(a, usedA, i, notes, `attributes[${i}].`))
        .filter((x): x is Obj => x !== null)
    : [];
  if (Array.isArray(s.attributes)) s.attributes = attrs.map((a) => ({ id: a.id, label: a.label }));
  if (Array.isArray(s.items)) {
    const usedI = new Set<string>();
    s.items = s.items.map((raw, i) => {
      if (!isObj(raw)) return raw;
      const it: Obj = { ...raw };
      rename(it, 'cells', ['values', 'data', 'scores', 'attributes', 'properties'], notes, `items[${i}].`);
      // Cells keyed by attribute (id or label): put them in the attributes' order.
      if (isObj(it.cells)) {
        const byKey = it.cells;
        it.cells = attrs.map((a) => {
          const v = byKey[a.id as string] ?? byKey[a.label as string];
          return v === undefined || v === null ? '' : String(v);
        });
      } else if (Array.isArray(it.cells))
        it.cells = it.cells.map((c) => (c === null || c === undefined ? '' : String(c)));
      const o = option({ ...it, cells: undefined }, usedI, i, notes, `items[${i}].`) as Obj;
      return { id: o.id, label: o.label, cells: it.cells };
    });
  }
  return s;
}

function action(s: Obj, notes: string[]): Obj {
  rename(s, 'why', ['description', 'reason', 'detail', 'body', 'text'], notes, '');
  rename(s, 'actions', ['buttons', 'options'], notes, '');
  if (Array.isArray(s.actions)) {
    const used = new Set<string>();
    s.actions = s.actions.map((raw, i) => {
      if (!isObj(raw)) return raw;
      const a: Obj = { ...raw };
      rename(a, 'action', ['run', 'command', 'do', 'action_id', 'actionId'], notes, `actions[${i}].`);
      const o = option(
        { id: a.id, label: a.label ?? a.title ?? a.text ?? a.name },
        used,
        i,
        notes,
        `actions[${i}].`,
      ) as Obj;
      return { id: o.id, label: o.label, action: a.action };
    });
  }
  return s;
}

const BY_KIND: Record<string, (s: Obj, notes: string[]) => Obj> = {
  choices,
  form,
  compare,
  action,
  plan: normalisePlan,
  changes: normaliseChanges,
  schedule: normaliseSchedule,
  memory: normaliseMemory,
  compose: normaliseCompose, // CMP1
  canvas: normaliseCanvas, // CMP1b
  ...VIEW_NORMALISERS, // DI3b: chart, table, timeline, figures
};

/**
 * A call with the usual names mapped onto ours. Kinds it does not know pass through as they are. `notes` lists what
 * was read differently, for the tool's answer.
 */
export function normaliseSurfaceCall(raw: unknown): { call: unknown; notes: string[] } {
  if (!isObj(raw) || typeof raw.kind !== 'string' || !isObj(raw.spec)) return { call: raw, notes: [] };
  const kind = raw.kind.trim().toLowerCase();
  const fix = BY_KIND[kind];
  if (!fix) return { call: raw, notes: [] };
  const notes: string[] = [];
  const spec = fix(structuredClone(raw.spec), notes);
  return { call: { ...raw, kind, spec }, notes: notes.slice(0, 8) };
}
