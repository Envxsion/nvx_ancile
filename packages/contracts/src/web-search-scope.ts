/**
 * ------------------------------------------------------------------
 *  Title    |  Web search: which value applies to a thread, and why
 *  Ref      |  NW1 · docs/search.md (One list of sources, The setting)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  "Web search in answers" (`web.search`) can differ per
 *           |  notebook and per thread. This says which value a thread
 *           |  gets, which level it came from, and what that means for
 *           |  the model's own search: a private scope never uses it.
 *  How      |  Pure. The thread's own value wins, then its notebook's,
 *           |  then everywhere (the order Saver uses). A thread or
 *           |  notebook with no value of its own inherits: it stores
 *           |  nothing, so a later change to the wider level still
 *           |  applies. A value that is not one of the three is
 *           |  ignored, as Core ignores it. Core (the planner and the
 *           |  gate) and the Cockpit (the quick settings row) both
 *           |  read this one function, so they cannot disagree.
 *  Note     |  Private is not a value: a private scope keeps its value
 *           |  but `native` is read as `ancile`, because the model
 *           |  chooses its queries after the request has left, so none
 *           |  can be shown first. NVX Ancile's own search then follows
 *           |  its own private rule (the person's switch).
 * ------------------------------------------------------------------
 */

import { asWebSearchMode, WEB_SEARCH_MODES, type WebSearchMode } from './prefs';

/** The preference path the row writes; the same path in every document. */
export const WEB_SEARCH_PATH = 'web.search';

export type WebSearchLevel = 'thread' | 'notebook' | 'everywhere';

/** What each level has stored: `undefined` or `null` is "no value of its own here". */
export interface WebSearchDocs {
  thread?: Record<string, unknown> | null | undefined;
  notebook?: Record<string, unknown> | null | undefined;
  /** The value stored everywhere (the row's own value); anything else reads as the default. */
  everywhere?: unknown;
}

export interface WebSearchResolved {
  /** The value that applies, whether or not the scope is private. */
  mode: WebSearchMode;
  /** Where it came from. */
  level: WebSearchLevel;
  /** The scope is private, so the model's own search is never used here. */
  nativeBlocked: boolean;
  /** Who searches in practice: the model's own search only where the scope allows it. */
  effective: WebSearchMode;
}

const isMode = (v: unknown): v is WebSearchMode =>
  typeof v === 'string' && (WEB_SEARCH_MODES as readonly string[]).includes(v);

/** The mode that applies to a thread, the level it comes from, and what a private scope changes. */
export function resolveWebSearch(docs: WebSearchDocs, scope: { private?: boolean } = {}): WebSearchResolved {
  const t = docs.thread?.[WEB_SEARCH_PATH];
  const n = docs.notebook?.[WEB_SEARCH_PATH];
  const [mode, level]: [WebSearchMode, WebSearchLevel] = isMode(t)
    ? [t, 'thread']
    : isMode(n)
      ? [n, 'notebook']
      : [asWebSearchMode(docs.everywhere), 'everywhere'];
  const nativeBlocked = scope.private === true;
  return { mode, level, nativeBlocked, effective: nativeBlocked && mode === 'native' ? 'ancile' : mode };
}

/** The choices a notebook or thread may make (inherit is the absence of one). */
export const WEB_SEARCH_CHOICES: readonly { value: WebSearchMode; label: string; words: string }[] = [
  { value: 'native', label: 'Model', words: 'The model searches itself' },
  { value: 'ancile', label: 'NVX Ancile', words: 'NVX Ancile’s search' },
  { value: 'off', label: 'Off', words: 'Off' },
];

/** Where the value comes from, in a short line. */
export function webSearchSourceWords(
  level: WebSearchLevel,
  o: { inThread: boolean; hasNotebook: boolean },
): string {
  if (!o.inThread) return 'Default for every thread.';
  switch (level) {
    case 'thread':
      return 'Set for this thread.';
    case 'notebook':
      return 'From this notebook.';
    default:
      return o.hasNotebook ? 'From your default. This notebook has none.' : 'From your default.';
  }
}
