/**
 * ------------------------------------------------------------------
 *  Title    |  A2UI from outside: reading, checking and the text form
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §8
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Take A2UI 1.0 messages that arrive from outside (a file
 *           |  a person opened, an MCP tool's result, an A2A agent's
 *           |  message part) and decide, before anything is drawn,
 *           |  how they may be shown: drawn with Aperture, mapped onto
 *           |  our own kinds, or written out as text with one line
 *           |  that says why. Content from outside is untrusted.
 *  How      |  parseA2uiMessages reads a `.json` array, one message or
 *           |  `{ messages }`, or `.jsonl` lines. splitSurfaces groups
 *           |  by surfaceId and follows createSurface and
 *           |  deleteSurface. checkInbound counts components, depth
 *           |  and data bytes against A2UI_IN_LIMITS, finds components
 *           |  the basic renderer does not draw, and refuses a field
 *           |  that asks for a secret, a button dressed as the gate
 *           |  (Approve, Allow, Grant) and a catalogue it does not
 *           |  have. a2uiTextForm writes the surface as plain text.
 *           |  fromOurCatalog turns a surface against Ancile's own
 *           |  catalogue back into a { kind, spec } for the checker.
 *           |  The renderer reply for a function it will not run is
 *           |  invalidFunctionCall (A2UI's `error`).
 *  Note     |  Only text is read from a component: no HTML, no script,
 *           |  no link and no image address is ever followed here.
 *           |  `sendDataModel` is never honoured and
 *           |  `callRendererFunction` is answered INVALID_FUNCTION_CALL.
 *           |  A2UI is Apache-2.0; its schemas are test data.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { SURFACE_CATALOG_ID } from './surface';
import { type A2uiBinding, resolveText, resolveValue, type ValueCtx } from './surface-a2ui-eval';
import { A2UI_IN_LIMITS } from './surface-a2ui-limits';
import { APPROVAL, SECRET_WORDS } from './surface-check';
import {
  A2UI_VERSION,
  type A2uiComponent,
  type A2uiMessage,
  readPointer,
  writePointer,
} from './surface-wire';

/** POST /surfaces/a2ui/open: the text of a file of A2UI messages, opened into a thread (the paired browser's alone). */
export const A2uiOpenRequest = z
  .object({
    thread_id: z.string().min(1).max(80),
    name: z.string().max(260),
    text: z.string().max(1_200_000),
  })
  .strict();
export type A2uiOpenRequest = z.infer<typeof A2uiOpenRequest>;

/** POST /surfaces/:id/a2ui/action: a button's action event, its bindings already read. */
export const A2uiActionRequest = z
  .object({
    component_id: z.string().max(200),
    name: z.string().min(1).max(120),
    context: z.record(z.string(), z.unknown()),
  })
  .strict();
export type A2uiActionRequest = z.infer<typeof A2uiActionRequest>;

// The caps live in their own file (the Cockpit's first download reads them); re-exported here.
export { A2UI_IN_LIMITS };

/** What the basic renderer draws. Anything else in the basic catalogue is shown as text. */
export const A2UI_DRAWN = [
  'Text',
  'Image',
  'Icon',
  'Row',
  'Column',
  'List',
  'Card',
  'Tabs',
  'Divider',
  'Button',
  'TextField',
  'CheckBox',
  'ChoicePicker',
  'Slider',
  'DateTimeInput',
  'Modal',
] as const;
const DRAWN = new Set<string>(A2UI_DRAWN);

/** The line a surface carries once, where part of it is not drawn. */
export const A2UI_PART_NOT_DRAWN = 'Part of this came in a form NVX Ancile does not draw yet.';

const LIFECYCLE = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'] as const;
const OTHER = ['callRendererFunction', 'agentFunctionResponse'] as const;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Is this one A2UI 1.0 message (an envelope with its version and one known key)? */
export function isA2uiMessage(v: unknown): v is A2uiMessage {
  if (!isObj(v) || v.version !== A2UI_VERSION) return false;
  const keys = Object.keys(v).filter((k) => k !== 'version');
  return keys.length === 1 && [...LIFECYCLE, ...OTHER].includes(keys[0] as never);
}

export type Parsed = { ok: true; messages: A2uiMessage[]; ignored: number } | { ok: false; why: string };

/**
 * Messages from a file's text, or from a value already parsed (a tool's structured result). A `.jsonl` file is a
 * message a line. Nothing is run; a value that is not A2UI 1.0 is refused with a sentence that says so.
 */
export function parseA2uiMessages(input: string | unknown): Parsed {
  let value: unknown = input;
  if (typeof input === 'string') {
    const text = input.replace(/^﻿/, '');
    if (text.length > A2UI_IN_LIMITS.bytes)
      return { ok: false, why: 'That file is larger than NVX Ancile reads as A2UI (1 MB).' };
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, why: 'That file is empty.' };
    try {
      value = JSON.parse(trimmed);
    } catch {
      // JSON Lines: one message a line.
      const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
      const parsed: unknown[] = [];
      for (const l of lines) {
        try {
          parsed.push(JSON.parse(l));
        } catch {
          return { ok: false, why: 'That file is not JSON or JSON Lines, so it is not A2UI.' };
        }
      }
      value = parsed;
    }
  }
  const list = Array.isArray(value)
    ? value
    : isObj(value) && Array.isArray(value.messages)
      ? value.messages
      : [value];
  if (list.length > A2UI_IN_LIMITS.messages)
    return {
      ok: false,
      why: `That has more than ${A2UI_IN_LIMITS.messages} messages, which is more than NVX Ancile reads.`,
    };
  const messages = list.filter(isA2uiMessage);
  if (!messages.some((m) => 'createSurface' in m))
    return {
      ok: false,
      why: 'That does not hold an A2UI 1.0 message that creates a surface (createSurface).',
    };
  return { ok: true, messages, ignored: list.length - messages.length };
}

/** The surface id a message is about, if it names one. */
const surfaceIdOf = (m: A2uiMessage): string | null => {
  const body = (m as unknown as Record<string, unknown>)[
    Object.keys(m).find((k) => k !== 'version') as string
  ];
  return isObj(body) && typeof body.surfaceId === 'string' ? body.surfaceId : null;
};

/** The messages of each surface, in order, following creates and deletes: a surface deleted at the end is not kept. */
export function splitSurfaces(messages: A2uiMessage[]): { surfaceId: string; messages: A2uiMessage[] }[] {
  const by = new Map<string, A2uiMessage[]>();
  for (const m of messages) {
    const id = surfaceIdOf(m);
    if (!id) continue;
    if ('createSurface' in m) by.set(id, [m]);
    else if ('deleteSurface' in m) by.delete(id);
    else by.get(id)?.push(m);
  }
  return [...by].map(([surfaceId, ms]) => ({ surfaceId, messages: ms }));
}

/** A surface's state once its messages are applied: components by id, and the data model. */
export interface InboundState {
  surfaceId: string;
  catalogId: string | null;
  comps: Map<string, A2uiComponent>;
  data: unknown;
}

export function applyMessages(messages: A2uiMessage[]): InboundState {
  const st: InboundState = { surfaceId: '', catalogId: null, comps: new Map(), data: {} };
  for (const m of messages) {
    if ('createSurface' in m) {
      const c = m.createSurface;
      st.surfaceId = c.surfaceId;
      st.catalogId = typeof c.catalogId === 'string' ? c.catalogId : null;
      st.comps = new Map((c.components ?? []).filter(isObj).map((x) => [String(x.id), x as A2uiComponent]));
      st.data = structuredClone(c.dataModel ?? {});
    } else if ('updateComponents' in m) {
      for (const x of m.updateComponents.components ?? [])
        if (isObj(x)) st.comps.set(String(x.id), x as A2uiComponent);
    } else if ('updateDataModel' in m) {
      st.data = writePointer(st.data, m.updateDataModel.path ?? '/', m.updateDataModel.value);
    }
  }
  return st;
}

/** The ids a component names as its children (a fixed list, a single child, a tab's child, a modal's two). */
export function childIds(c: A2uiComponent): string[] {
  const out: string[] = [];
  if (typeof c.child === 'string') out.push(c.child);
  if (Array.isArray(c.children)) for (const k of c.children) if (typeof k === 'string') out.push(k);
  if (isObj(c.children) && typeof c.children.componentId === 'string') out.push(c.children.componentId);
  if (Array.isArray(c.tabs))
    for (const t of c.tabs) if (isObj(t) && typeof t.child === 'string') out.push(t.child);
  if (typeof c.trigger === 'string') out.push(c.trigger);
  if (typeof c.content === 'string') out.push(c.content);
  return out;
}

export type InboundMode = 'basic' | 'ours' | 'text';

export interface InboundCheck {
  /** How it is shown: drawn by the basic renderer, mapped onto our own kinds, or as its text form. */
  mode: InboundMode;
  /** When `text`, the sentence that says why (shown once, plain). */
  why: string | null;
  /** Component names in it that are not drawn (shown as text, with one line). */
  notDrawn: string[];
  /** Components held back one by one for a safety reason (id to why); the rest of the surface is drawn. */
  withheld: Record<string, string>;
  /** For the log: what was counted. Never the content. */
  counts: { components: number; depth: number; dataBytes: number };
}

const ASKS_SECRET = (c: A2uiComponent, st: InboundState): boolean => {
  if (c.component !== 'TextField' && c.component !== 'ChoicePicker' && c.component !== 'DateTimeInput')
    return false;
  const ctx = readerFor(st);
  const label = resolveText(c.label, ctx);
  const bound = isObj(c.value) && typeof c.value['@path'] === 'string' ? c.value['@path'] : '';
  return (
    c.variant === 'obscured' ||
    SECRET_WORDS.test(label) ||
    SECRET_WORDS.test(bound) ||
    SECRET_WORDS.test(String(c.placeholder ?? ''))
  );
};

/** A reader over the surface's data model for the evaluator. */
export const readerFor = (st: { data: unknown }, scope = '', index = 0): ValueCtx => ({
  read: (p) => readPointer(st.data, p),
  scope,
  index,
});

/** The depth of the tree from `root`, or 999 when it loops. Counts only components that exist. */
function depthOf(st: InboundState): number {
  let max = 0;
  const walk = (id: string, d: number, path: Set<string>): void => {
    if (d > A2UI_IN_LIMITS.depth + 1) {
      max = 999;
      return;
    }
    max = Math.max(max, d);
    const c = st.comps.get(id);
    if (!c) return;
    if (path.has(id)) {
      max = 999;
      return;
    }
    path.add(id);
    for (const k of childIds(c)) {
      walk(k, d + 1, path);
      if (max === 999) return;
    }
    path.delete(id);
  };
  walk('root', 1, new Set());
  return max;
}

/** The words a component shows, its children's included (a button's label is its child Text). */
export function collectText(st: InboundState, id: string, ctx: ValueCtx, depth = 0): string {
  const c = st.comps.get(id);
  if (!c || depth > 6) return '';
  if (c.component === 'Text') return resolveText(c.text, ctx);
  if (c.component === 'Icon') return typeof c.name === 'string' ? c.name : '';
  return childIds(c)
    .map((k) => collectText(st, k, ctx, depth + 1))
    .filter(Boolean)
    .join(' ');
}

/** How one surface's messages may be shown. Pure; the same input gives the same answer. */
export function checkInbound(messages: A2uiMessage[]): InboundCheck {
  const bytes = JSON.stringify(messages).length;
  const st = applyMessages(messages);
  const dataBytes = JSON.stringify(st.data ?? {}).length;
  const depth = st.comps.has('root') ? depthOf(st) : 0;
  const counts = { components: st.comps.size, depth, dataBytes };
  const text = (why: string): InboundCheck => ({ mode: 'text', why, notDrawn: [], withheld: {}, counts });
  const L = A2UI_IN_LIMITS;

  if (!st.comps.has('root')) return text('This surface has no root component, so there is nothing to draw.');
  if (bytes > L.bytes || st.comps.size > L.components)
    return text(
      `This is larger than NVX Ancile draws from outside (${L.components} parts), so it is shown as text.`,
    );
  if (depth > L.depth)
    return text(
      `This nests deeper than NVX Ancile draws from outside (${L.depth} levels), so it is shown as text.`,
    );
  if (dataBytes > L.dataBytes)
    return text(
      'This carries more data than NVX Ancile draws from outside (256 KB), so it is shown as text.',
    );

  const ours = st.catalogId === SURFACE_CATALOG_ID;
  // Draw what can be drawn. A catalogue we do not have still has components by names we know; the ones we do not
  // know are shown as their text form (never the whole surface refused), and so is a component that names another.
  const notDrawn = new Set<string>();
  const withheld: Record<string, string> = {};
  if (!ours)
    for (const c of st.comps.values()) {
      const name = String(c.component);
      const other = typeof c['@catalogId'] === 'string' && c['@catalogId'] !== st.catalogId;
      if (other || !DRAWN.has(name)) notDrawn.add(name);
      // The real safety lines hold for the one component, and the rest of the surface is drawn.
      else if (ASKS_SECRET(c, st)) withheld[c.id] = WITHHELD_SECRET;
      else if (
        c.component === 'Button' &&
        typeof c.child === 'string' &&
        APPROVAL.test(collectText(st, c.child, readerFor(st)))
      )
        withheld[c.id] = WITHHELD_GATE;
      else if (
        c.component === 'ChoicePicker' &&
        Array.isArray(c.options) &&
        c.options.some((o) => isObj(o) && APPROVAL.test(resolveText(o.label, readerFor(st))))
      )
        withheld[c.id] = WITHHELD_GATE;
    }
  return { mode: ours ? 'ours' : 'basic', why: null, notDrawn: [...notDrawn], withheld, counts };
}

/** Why one component is not drawn though the rest is: said in its place, once. */
export const WITHHELD_SECRET =
  'NVX Ancile never draws a field that asks for a password or a key from outside.';
export const WITHHELD_GATE = 'It reads like a permission prompt, and only NVX Ancile asks for permission.';

const clip = (s: string, n = A2UI_IN_LIMITS.text): string => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

/**
 * The surface as plain text: what a person (or a model, or an export) can read where it is not drawn. Each part
 * on its own line, indented by depth; an input shows its label and what it holds; a button its label. Cut at 60 lines.
 */
export function a2uiTextForm(messages: A2uiMessage[]): string {
  const st = applyMessages(messages);
  const lines: string[] = [];
  const seen = new Set<string>();
  const say = (d: number, s: string) => {
    if (lines.length < 400 && s.trim()) lines.push(`${'  '.repeat(d)}${clip(s.replace(/\s+/g, ' ').trim())}`);
  };
  const walk = (id: string, d: number, ctx: ValueCtx): void => {
    const c = st.comps.get(id);
    if (!c || d > A2UI_IN_LIMITS.depth + 2 || seen.has(`${id}|${ctx.scope}`)) return;
    seen.add(`${id}|${ctx.scope}`);
    const t = (v: unknown) => resolveText(v, ctx);
    switch (c.component) {
      case 'Text':
        say(d, t(c.text));
        break;
      case 'Image':
        say(d, `[Image${t(c.description) ? `: ${t(c.description)}` : ''}]`);
        break;
      case 'Icon':
        break;
      case 'Button': {
        const label = typeof c.child === 'string' ? collectText(st, c.child, ctx) : '';
        say(d, `[Button${label ? `: ${label}` : ''}]`);
        return;
      }
      case 'TextField':
      case 'DateTimeInput':
        say(d, `${t(c.label)}: ${t(c.value) || '(empty)'}`);
        break;
      case 'CheckBox':
        say(d, `${t(c.label)}: ${resolveValue(c.value, ctx) === true ? 'yes' : 'no'}`);
        break;
      case 'Slider':
        say(d, `${t(c.label)}: ${t(c.value)} (${c.min ?? 0} to ${String(c.max ?? '')})`);
        break;
      case 'ChoicePicker': {
        say(d, t(c.label) || 'Choose');
        const options = Array.isArray(c.options) ? c.options : [];
        for (const [i, o] of options.slice(0, 50).entries())
          if (isObj(o)) say(d + 1, `${i + 1}. ${resolveText(o.label, ctx)}`);
        break;
      }
      case 'Divider':
        break;
      case 'Tabs':
        for (const tab of Array.isArray(c.tabs) ? c.tabs : []) {
          if (!isObj(tab)) continue;
          say(d, `${resolveText(tab.title, ctx)}:`);
          if (typeof tab.child === 'string') walk(tab.child, d + 1, ctx);
        }
        return;
      default:
        if (
          !DRAWN.has(String(c.component)) &&
          !['Row', 'Column', 'List', 'Card', 'Modal'].includes(String(c.component))
        )
          say(d, `[${String(c.component)}]`);
    }
    if (
      isObj(c.children) &&
      typeof c.children.componentId === 'string' &&
      typeof c.children.path === 'string'
    ) {
      const items = readPointer(st.data, absoluteOf(c.children.path, ctx.scope));
      const n = Array.isArray(items) ? Math.min(items.length, A2UI_IN_LIMITS.templateItems) : 0;
      for (let i = 0; i < n; i++)
        walk(c.children.componentId, d + 1, {
          ...ctx,
          scope: `${absoluteOf(c.children.path as string, ctx.scope)}/${i}`,
          index: i,
        });
      return;
    }
    for (const k of childIds(c))
      walk(
        k,
        c.component === 'Card' || c.component === 'Column' || c.component === 'Row' || c.component === 'List'
          ? d
          : d + 1,
        ctx,
      );
  };
  walk('root', 0, readerFor(st));
  return lines.join('\n');
}

const absoluteOf = (p: string, scope = '') => (p.startsWith('/') ? p : `${scope.replace(/\/+$/, '')}/${p}`);

/** One surface's messages, ready to store: how to show it and its text form. */
export interface InboundSurface {
  surfaceId: string;
  messages: A2uiMessage[];
  check: InboundCheck;
  text: string;
}

export function prepareInbound(messages: A2uiMessage[]): InboundSurface[] {
  return splitSurfaces(messages)
    .slice(0, A2UI_IN_LIMITS.surfaces)
    .map((s) => ({ ...s, check: checkInbound(s.messages), text: a2uiTextForm(s.messages) }));
}

/** A2UI's `error` for a function call this client will not run (the spec's own reply for a call it cannot make). */
export function invalidFunctionCall(functionCallId: string, what: string) {
  return {
    version: A2UI_VERSION,
    error: {
      code: 'INVALID_FUNCTION_CALL',
      functionCallId,
      message: `NVX Ancile does not run ${what} from outside.`,
    },
  } as const;
}

const bound = (v: unknown): v is A2uiBinding => isObj(v) && typeof v['@path'] === 'string';

/**
 * A surface against Ancile's own catalogue, mapped back onto a kind and its spec so the checker can look at it.
 * Null when the root is not one of our components or its fields do not fit; the surface is then shown as text.
 */
export function fromOurCatalog(
  messages: A2uiMessage[],
): { kind: string; spec: Record<string, unknown> } | null {
  const st = applyMessages(messages);
  const root = st.comps.get('root');
  if (!root) return null;
  const at = (v: unknown) => (bound(v) ? readPointer(st.data, v['@path']) : v);
  switch (root.component) {
    case 'Choices': {
      const picked = at(root.value);
      const tune = at(root.tune);
      const spec: Record<string, unknown> = {
        ask: at(root.ask),
        options: at(root.options),
        ...(root.pick === 'many' && { pick: 'many' }),
        ...(root.other === true && { other: true }),
        ...(picked !== null &&
          picked !== undefined &&
          (typeof picked === 'string' || Array.isArray(picked)) &&
          picked !== '' && { default: picked }),
        ...(isObj(tune) && { tune }),
      };
      return { kind: 'choices', spec };
    }
    case 'Form':
      return {
        kind: 'form',
        spec: { ask: at(root.ask), submit: at(root.submit), fields: at(root.fields) },
      };
    case 'Compare':
      return {
        kind: 'compare',
        spec: {
          ...(root.title !== undefined && { title: at(root.title) }),
          ...(root.note !== undefined && { note: at(root.note) }),
          attributes: at(root.attributes),
          items: at(root.items),
        },
      };
    case 'Action':
      return {
        kind: 'action',
        spec: { title: at(root.title), why: at(root.why), actions: at(root.actions) },
      };
    default:
      return null;
  }
}
