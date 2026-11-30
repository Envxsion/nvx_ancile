/**
 * ------------------------------------------------------------------
 *  Title    |  The view in the address
 *  Ref      |  ROADMAP W1 · docs/ux.md (Addresses)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A reload, Back, Forward and a copied link all land on
 *           |  the same view: a thread's side panel tab and selected
 *           |  message, and the filters on Settings pages.
 *  How      |  Search params are plain strings in a short query
 *           |  (?panel=sources&m=msg_1, ?level=error&follow=1), never
 *           |  JSON, so a number-like value stays the text it was.
 *           |  Each route validates what it is given (unknown keys
 *           |  and bad values are dropped, never thrown on), and a
 *           |  value that equals the screen's default is left out of
 *           |  the address. The filter keys are generic (q, level,
 *           |  kind, since, status, tab, follow...), so the Settings
 *           |  restructure can move a screen and keep its links.
 *  Note     |  Changing a filter replaces the history entry (see
 *           |  lib/useFilters.ts); only moving somewhere else adds one.
 * ------------------------------------------------------------------
 */

/** The side panel's tabs, as the address spells them. */
export const PANELS = ['sources', 'notes', 'tree', 'evidence', 'task', 'repo', 'branches'] as const;
export type Panel = (typeof PANELS)[number];

/** A message id is a plain identifier; anything else in ?m= is dropped. */
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ThreadSearch {
  /** The side panel's open tab. Absent: the tab chosen in Settings. */
  panel?: Panel;
  /** The message to scroll to and mark once. */
  m?: string;
}

const text = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
};

export function validateThreadSearch(s: Record<string, unknown>): ThreadSearch {
  const panel = text(s.panel);
  const m = text(s.m);
  return {
    ...(panel && (PANELS as readonly string[]).includes(panel) && { panel: panel as Panel }),
    ...(m && MESSAGE_ID.test(m) && { m }),
  };
}

/**
 * The keys a Settings panel may keep in its address. Generic on purpose: a screen uses the
 * ones it has, and moving it (ST1) does not rename them.
 *   q search words (Settings' own search) · find: a text filter inside a panel (logs, traces) · level, kind, status, scope: a choice from a fixed list · since: a time window
 *   follow: "1" or "0" (live updates) · tab: a tab inside a screen · trace, key, file: what to open
 */
export const FILTER_KEYS = [
  'q',
  'find',
  'level',
  'service',
  'component',
  'since',
  'kind',
  'status',
  'scope',
  'tab',
  'follow',
  'trace',
  'key',
  'file',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type Filters = Partial<Record<FilterKey, string>>;

/** Longest value kept: a search phrase or a file path, not a document. */
export const MAX_FILTER = 200;

export function validateFilters(s: Record<string, unknown>): Filters {
  const out: Filters = {};
  for (const k of FILTER_KEYS) {
    const v = text(s[k]);
    if (v === undefined) continue;
    const t = v.trim();
    if (t) out[k] = t.slice(0, MAX_FILTER);
  }
  return out;
}

/** The value if it is one of `options`, else `fallback`: a hand-edited address never breaks a screen. */
export function oneOf<T extends string>(value: string | undefined, options: readonly T[], fallback: T): T {
  return value !== undefined && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

/* ---- The address codec ------------------------------------------------------ */

/** "?a=1&b=x" to {a:"1", b:"x"}. Values stay strings: "1" is not the number 1. */
export function parseSearch(qs: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(qs.startsWith('?') ? qs.slice(1) : qs)) out[k] = v;
  return out;
}

/** {a:"1", b:undefined, c:""} to "?a=1". Empty and missing values are left out. */
export function stringifySearch(search: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(search)) {
    const t = text(v);
    if (t !== undefined && t !== '') p.set(k, t);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}
