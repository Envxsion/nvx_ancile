/**
 * ------------------------------------------------------------------
 *  Title    |  A stored surface, lowered to A2UI's basic catalogue
 *  Ref      |  roadmap XP7 (first part) · spec DI3 §1.3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Write a surface of ours as A2UI 1.0 against the basic
 *           |  catalogue, so any A2UI client can draw it (an MCP Apps
 *           |  host, an A2A peer, the "Copy as A2UI" in the Cockpit),
 *           |  and read the reply that client sends back as the answer
 *           |  our own kind would have given.
 *  How      |  lowerSurface(surface) makes one `createSurface` message
 *           |  (plus `updateDataModel` for an answer already given):
 *           |  a Choices is a Card holding Text, a ChoicePicker and a
 *           |  Button whose action carries the pick; a form is the
 *           |  basic inputs; a comparison a Card of Rows; an action
 *           |  card a Row of Buttons. What the basic catalogue cannot
 *           |  say (a motion preview, a diagram, a chart) is written in
 *           |  as text, as it stands now. answerFromAction() turns the
 *           |  action event a client sends back into a SurfaceAnswer,
 *           |  which is what makes the round trip testable: lower, draw,
 *           |  answer, and compare with our own kind's answer.
 *  Note     |  Only this file and surface-wire.ts know A2UI's names.
 *           |  The shapes follow the pinned basic catalogue in
 *           |  test/fixtures/a2ui-1.0/basic_catalog.json (Apache-2.0,
 *           |  test data only). Nothing here is read from a model.
 * ------------------------------------------------------------------
 */

import { type Surface, SurfaceAnswer } from './surface';
import { checkSurface } from './surface-check';
import type { ComposeSpec } from './surface-kinds/compose';
import { lowerComposeInto } from './surface-kinds/compose-lower';
import { surfaceText } from './surface-text';
import { A2UI_VERSION, type A2uiComponent, type A2uiCreateSurface, type A2uiMessage } from './surface-wire';

/** The basic catalogue's name, as A2UI 1.0 publishes it. */
export const A2UI_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

/** The MIME type A2UI messages travel under (A2A data parts, MCP resources). */
export const A2UI_MIME = 'application/json+a2ui';

// biome-ignore lint/suspicious/noExplicitAny: a spec of any kind was checked before it was stored; each branch reads only its own fields
type Spec = Record<string, any>;

const bind = (path: string) => ({ '@path': path });

/** What one lowering builds: components in order, and the data model they bind to. */
class Builder {
  readonly components: A2uiComponent[] = [];
  data: Record<string, unknown> = {};
  private n = 0;
  /** Add a component; its id is the one given, or `c1`, `c2`... in order. */
  add(component: string, props: Record<string, unknown>, id?: string): string {
    const cid = id ?? `c${++this.n}`;
    this.components.push({ id: cid, component, ...props });
    return cid;
  }
  text(text: string, caption = false): string {
    return this.add('Text', { text, ...(caption && { variant: 'caption' }) });
  }
}

/** A `required` check as the basic catalogue writes it. */
const required = (path: string, message: string) => ({
  condition: { '@call': 'required', args: { value: bind(path) } },
  message,
});

function lowerChoices(b: Builder, s: Spec): string {
  const many = s.pick === 'many';
  const kids: string[] = [b.text(s.ask)];
  const picked = s.default ?? (many ? [] : null);
  b.data = {
    picked: Array.isArray(picked) ? picked : picked === null ? [] : [picked],
    other: '',
    ...(s.tune && { tune: { value: s.tune.value } }),
  };
  kids.push(
    b.add('ChoicePicker', {
      variant: many ? 'multipleSelection' : 'mutuallyExclusive',
      displayStyle: 'checkbox',
      options: (s.options as Spec[]).map((o) => ({
        label: o.note ? `${o.label}: ${o.note}` : o.label,
        value: o.id,
      })),
      value: bind('/picked'),
    }),
  );
  if (s.tune) {
    const step = s.tune.step ?? 1;
    const steps = Math.round((s.tune.max - s.tune.min) / step);
    kids.push(
      b.add('Slider', {
        label: s.tune.unit ? `${s.tune.label} (${s.tune.unit})` : s.tune.label,
        min: s.tune.min,
        max: s.tune.max,
        value: bind('/tune/value'),
        ...(Number.isInteger(steps) && steps >= 1 && { steps }),
      }),
    );
  }
  if (s.other === true)
    kids.push(b.add('TextField', { label: 'Something else', value: bind('/other'), variant: 'shortText' }));
  const label = b.text('Send answer');
  kids.push(
    b.add('Button', {
      child: label,
      variant: 'primary',
      action: {
        event: {
          name: 'answer',
          context: {
            picked: bind('/picked'),
            ...(s.other === true && { other: bind('/other') }),
            ...(s.tune && { tune: bind('/tune/value') }),
          },
        },
      },
    }),
  );
  return b.add('Column', { children: kids });
}

function lowerField(b: Builder, f: Spec, values: Record<string, unknown>): string {
  const path = `/values/${f.id}`;
  const checks: unknown[] = [];
  const c = f.checks ?? {};
  if (c.required)
    checks.push(required(path, f.type === 'switch' ? 'This needs to be on.' : 'This is needed.'));
  if (c.email)
    checks.push({
      condition: { '@call': 'email', args: { value: bind(path) } },
      message: 'Use an email address.',
    });
  if ((f.type === 'number' || f.type === 'range') && (c.min !== undefined || c.max !== undefined))
    checks.push({
      condition: {
        '@call': 'numeric',
        args: {
          value: bind(path),
          ...(c.min !== undefined && { min: c.min }),
          ...(c.max !== undefined && { max: c.max }),
        },
      },
      message: 'That number is out of range.',
    });
  if ((f.type === 'text' || f.type === 'long') && c.length !== undefined)
    checks.push({
      condition: { '@call': 'length', args: { value: bind(path), max: c.length } },
      message: `Use at most ${c.length} characters.`,
    });
  const common = { label: f.label, ...(checks.length && { '@checks': checks }) };
  const opts = ((f.options ?? []) as Spec[]).map((o) => ({ label: o.label, value: o.id }));
  switch (f.type) {
    case 'long':
      values[f.id] = f.value ?? '';
      return b.add('TextField', { ...common, value: bind(path), variant: 'longText' });
    case 'number':
      values[f.id] = f.value ?? '';
      return b.add('TextField', { ...common, value: bind(path), variant: 'number' });
    case 'range':
      values[f.id] = typeof f.value === 'number' ? f.value : (c.min ?? 0);
      return b.add('Slider', {
        ...common,
        min: c.min ?? 0,
        max: c.max ?? 100,
        value: bind(path),
      });
    case 'one':
      values[f.id] = f.value === undefined ? [] : [f.value];
      return b.add('ChoicePicker', {
        ...common,
        variant: 'mutuallyExclusive',
        displayStyle: 'checkbox',
        options: opts,
        value: bind(path),
      });
    case 'many':
      values[f.id] = Array.isArray(f.value) ? f.value : [];
      return b.add('ChoicePicker', {
        ...common,
        variant: 'multipleSelection',
        displayStyle: 'checkbox',
        options: opts,
        value: bind(path),
      });
    case 'switch':
      values[f.id] = f.value === true;
      return b.add('CheckBox', { ...common, value: bind(path) });
    case 'date':
      values[f.id] = typeof f.value === 'string' ? f.value : '';
      return b.add('DateTimeInput', { ...common, value: bind(path), enableDate: true });
    case 'time':
      values[f.id] = typeof f.value === 'string' ? f.value : '';
      return b.add('DateTimeInput', { ...common, value: bind(path), enableTime: true });
    case 'file':
      return b.text(`${f.label}: a file is needed here, and this client cannot send one.`, true);
    default:
      values[f.id] = f.value ?? '';
      return b.add('TextField', { ...common, value: bind(path), variant: 'shortText' });
  }
}

function lowerForm(b: Builder, s: Spec): string {
  const values: Record<string, unknown> = {};
  const kids: string[] = [b.text(s.ask)];
  const fields = (s.fields ?? []) as Spec[];
  for (const f of fields) kids.push(lowerField(b, f, values));
  for (const [k, v] of Object.entries(s.default ?? {})) if (k in values && v !== undefined) values[k] = v;
  b.data = { values };
  // The button holds the checks too, so a client that disables a button whose checks fail does so here.
  const checks = fields.flatMap((f) => {
    const own = b.components.find(
      (c) => (c.value as { '@path'?: string } | undefined)?.['@path'] === `/values/${f.id}`,
    );
    return (own?.['@checks'] as unknown[] | undefined) ?? [];
  });
  const label = b.text(s.submit);
  kids.push(
    b.add('Button', {
      child: label,
      variant: 'primary',
      action: { event: { name: 'answer', context: { values: bind('/values') } } },
      ...(checks.length && { '@checks': checks }),
    }),
  );
  return b.add('Column', { children: kids });
}

function lowerCompare(b: Builder, s: Spec): string {
  const kids: string[] = [];
  if (s.title) kids.push(b.text(s.title));
  const attrs = (s.attributes ?? []) as Spec[];
  for (const it of (s.items ?? []) as Spec[]) {
    const rows: string[] = [b.text(it.label)];
    attrs.forEach((a, i) => {
      const left = b.text(a.label, true);
      const right = b.text(String((it.cells ?? [])[i] ?? ''));
      rows.push(b.add('Row', { children: [left, right], justify: 'spaceBetween' }));
    });
    const inner = b.add('Column', { children: rows });
    kids.push(b.add('Card', { child: inner }));
  }
  if (s.note) kids.push(b.text(s.note, true));
  return b.add('Column', { children: kids });
}

function lowerAction(b: Builder, s: Spec): string {
  b.data = { acted: null };
  const buttons = ((s.actions ?? []) as Spec[]).map((a) => {
    const label = b.text(a.label);
    return b.add('Button', {
      child: label,
      action: { event: { name: 'act', context: { acted: a.id } } },
    });
  });
  const kids = [b.text(s.title), b.text(s.why, true), b.add('Row', { children: buttons })];
  return b.add('Column', { children: kids });
}

/** What a kind the basic catalogue cannot draw is written as: its text form, as it stands now. */
function lowerText(b: Builder, kind: string, spec: Spec): string {
  const checked = checkSurface({ kind, spec }, { byPerson: true });
  let words = `A ${kind} from NVX Ancile.`;
  if (checked.ok) {
    try {
      words = surfaceText(checked.call);
    } catch {
      /* a kind with no text form yet keeps the line above */
    }
  }
  const kids = words
    .split('\n')
    .filter(Boolean)
    .slice(0, 40)
    .map((l) => b.text(l));
  return b.add('Column', { children: kids.length ? kids : [b.text(words)] });
}

/** A stored surface as the one `createSurface` message against A2UI's basic catalogue. */
export function lowerSurface(s: Pick<Surface, 'id' | 'kind' | 'spec' | 'status' | 'answer'>): A2uiMessage[] {
  const b = new Builder();
  const spec = s.spec as Spec;
  let body: string;
  switch (s.kind) {
    case 'choices':
      body = lowerChoices(b, spec);
      break;
    case 'form':
      body = lowerForm(b, spec);
      break;
    case 'compare':
      body = lowerCompare(b, spec);
      break;
    case 'action':
      body = lowerAction(b, spec);
      break;
    case 'compose': // CMP1: blocks that map are components, the rest their text form
      body = lowerComposeInto(b, spec as unknown as ComposeSpec);
      break;
    default:
      body = lowerText(b, s.kind, spec);
  }
  b.add('Card', { child: body }, 'root');
  const create: A2uiCreateSurface = {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId: s.id,
      catalogId: A2UI_BASIC_CATALOG_ID,
      // `root` first is the order a person reads the file in; the processor keys by id either way.
      components: [b.components[b.components.length - 1] as A2uiComponent, ...b.components.slice(0, -1)],
      dataModel: b.data,
      metadata: { extensions: { sh_nvx_ancile_lowered: { kind: s.kind } } },
    },
  };
  const out: A2uiMessage[] = [create];
  const a = s.answer;
  if (s.status === 'answered' && a) {
    const at = (path: string, value: unknown): A2uiMessage => ({
      version: A2UI_VERSION,
      updateDataModel: { surfaceId: s.id, path, value },
    });
    if (a.picked !== undefined) out.push(at('/picked', Array.isArray(a.picked) ? a.picked : [a.picked]));
    if (a.other !== undefined) out.push(at('/other', a.other));
    if (a.tune !== undefined) out.push(at('/tune/value', a.tune));
    if (a.values !== undefined)
      for (const [k, v] of Object.entries(a.values)) {
        const field = ((spec.fields ?? []) as Spec[]).find((f) => f.id === k);
        out.push(at(`/values/${k}`, field?.type === 'one' && typeof v === 'string' ? [v] : v));
      }
  }
  return out;
}

/** The action event an A2UI client sends back: its name and the context with every binding already read. */
export interface A2uiActionEvent {
  name: string;
  context?: Record<string, unknown>;
}

/**
 * The answer our own kind would have given, from the action event a client sent for one of our lowered surfaces.
 * Ids and values only; anything the kind does not take is dropped, and a value of the wrong shape is refused
 * (null), so a client can never send more than the person could.
 */
export function answerFromAction(
  kind: string,
  spec: Record<string, unknown>,
  ev: A2uiActionEvent,
): SurfaceAnswer | null {
  const ctx = ev.context ?? {};
  const s = spec as Spec;
  let out: Record<string, unknown> | null = null;
  if (kind === 'choices' && ev.name === 'answer') {
    out = {};
    const many = s.pick === 'many';
    const p = ctx.picked;
    const ids = Array.isArray(p) ? p.filter((x) => typeof x === 'string') : typeof p === 'string' ? [p] : [];
    if (ids.length) out.picked = many ? ids : ids[0];
    if (s.other === true && typeof ctx.other === 'string' && ctx.other.trim()) out.other = ctx.other.trim();
    if (s.tune && typeof ctx.tune === 'number') out.tune = ctx.tune;
  } else if (kind === 'form' && ev.name === 'answer') {
    const values = (ctx.values ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const f of (s.fields ?? []) as Spec[]) {
      const v = values[f.id];
      if (v === undefined) continue;
      if (f.type === 'one') next[f.id] = Array.isArray(v) ? v[0] : v;
      else if (f.type === 'number' || f.type === 'range') next[f.id] = v === '' ? v : Number(v);
      else next[f.id] = v;
    }
    out = { values: next };
  } else if (kind === 'action' && ev.name === 'act' && typeof ctx.acted === 'string') {
    out = { acted: ctx.acted };
  }
  if (!out) return null;
  const parsed = SurfaceAnswer.safeParse(out);
  return parsed.success ? parsed.data : null;
}
