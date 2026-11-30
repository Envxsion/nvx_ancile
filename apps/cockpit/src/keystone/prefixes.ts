/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone prefixes
 *  Ref      |  K2a · K2a §2 · research/quick-search.md part 2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The characters that narrow the bar, which a beginner
 *           |  never needs to learn: they are shown as chips, and the
 *           |  plain box finds everything anyway.
 *  How      |  `>` commands, `@` notebooks and agents, `#` tags, `/`
 *           |  settings, `?` ask about NVX Ancile, `!` web, `$` cost
 *           |  and usage, `~` files. `,` is a quiet alias of `/` (it
 *           |  was the settings prefix before Keystone). Typed at the
 *           |  start of an empty box, the character becomes a chip;
 *           |  Backspace on an empty box takes the chip off.
 *  Note     |  `models` and `notebooks` are scopes the app opens the
 *           |  bar in (M, a notebook's picker); they have chips but no
 *           |  character of their own.
 * ------------------------------------------------------------------
 */

import type { Scope } from './types';

export interface PrefixDef {
  char: string;
  scope: Scope;
  /** The chip's word. */
  label: string;
  /** The box's placeholder in this scope. */
  placeholder: string;
  /** Hidden until something says it may be offered (`!` waits for the search layer). */
  hook?: 'web';
}

export const PREFIXES: readonly PrefixDef[] = [
  { char: '>', scope: 'commands', label: 'Commands', placeholder: 'Run a command' },
  { char: '@', scope: 'agents', label: 'Notebooks and agents', placeholder: 'A notebook, model or engine' },
  { char: '#', scope: 'tags', label: 'Tags', placeholder: 'A tag' },
  { char: '/', scope: 'settings', label: 'Settings', placeholder: 'Find a setting' },
  { char: '?', scope: 'ask', label: 'Ask about NVX Ancile', placeholder: 'Ask a question about NVX Ancile' },
  { char: '!', scope: 'web', label: 'Web', placeholder: 'Search the web', hook: 'web' },
  { char: '$', scope: 'cost', label: 'Cost and usage', placeholder: 'Spend, limits or a cost estimate' },
  { char: '~', scope: 'files', label: 'Files', placeholder: 'Sources, files and passages' },
];

/** Old and quiet aliases: never shown. */
const ALIASES: Readonly<Record<string, Scope>> = { ',': 'settings' };

/** Scopes the app opens the bar in that have no character. */
export const SCOPE_ONLY: Partial<Record<Scope, { label: string; placeholder: string }>> = {
  models: { label: 'Models', placeholder: 'Switch model' },
  notebooks: { label: 'Notebooks', placeholder: 'Open a notebook' },
};

export const PLACEHOLDER_ALL = 'Search everything, ask, or type a sum';

/** The scope a character starts, when it is a prefix that may be offered now. */
export function scopeOfChar(ch: string, opts: { web: boolean }): Scope | null {
  const def = PREFIXES.find((p) => p.char === ch);
  if (def) return def.hook === 'web' && !opts.web ? null : def.scope;
  return ALIASES[ch] ?? null;
}

/** Split "?why did it cost" into a scope and the rest. A prefix that is hidden stays as text. */
export function parsePrefix(text: string, opts: { web: boolean }): { scope: Scope; query: string } {
  const ch = text[0] ?? '';
  const scope = scopeOfChar(ch, opts);
  if (!scope) return { scope: 'all', query: text };
  return { scope, query: text.slice(1).trimStart() };
}

export function chipOf(scope: Scope): { label: string; placeholder: string } | null {
  if (scope === 'all') return null;
  const def = PREFIXES.find((p) => p.scope === scope);
  if (def) return { label: def.label, placeholder: def.placeholder };
  return SCOPE_ONLY[scope] ?? null;
}

/** The chips shown under an empty box: the prefixes that may be offered now. */
export function visiblePrefixes(opts: { web: boolean }): PrefixDef[] {
  return PREFIXES.filter((p) => p.hook !== 'web' || opts.web);
}

/** A scope's sections. `all` is every section. */
export function scopeIncludes(scope: Scope, section: string): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'commands':
      return section === 'commands' || section === 'answer';
    case 'agents':
      return section === 'notebooks' || section === 'models' || section === 'engines';
    case 'models':
      return section === 'models' || section === 'engines';
    case 'notebooks':
      return section === 'notebooks';
    case 'tags':
      return section === 'tags' || section === 'threads';
    case 'settings':
      return section === 'settings';
    case 'ask':
      return section === 'answer' || section === 'guide';
    case 'web':
      return section === 'web';
    case 'cost':
      return section === 'usage' || section === 'answer';
    case 'files':
      return section === 'sources' || section === 'notes';
  }
}
