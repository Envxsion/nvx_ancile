/**
 * ------------------------------------------------------------------
 *  Title    |  Briefings: how a code answer is shaped and capped
 *  Ref      |  CD1a · packages/contracts/src/codeintel.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a language server's answer into the small thing an
 *           |  agent reads instead of a whole file: the symbol, its
 *           |  signature, a few numbered lines around it, `file:line`
 *           |  and a handle to open more.
 *  How      |  `numbered` cuts a window of lines, each trimmed. A
 *           |  handle is `<path>#L<from>-L<to>` with the path relative
 *           |  to the project folder; `parseHandle` reads it back, and
 *           |  the caller confines the path again before reading
 *           |  (a forged handle gets no further than a typed path).
 *           |  `finish` stops adding items at the item limit or at the
 *           |  character cap, and says how many did not fit.
 *  Note     |  Nothing here reads a file or asks a server.
 * ------------------------------------------------------------------
 */

import {
  CODE_BRIEFING_CHARS,
  CODE_BRIEFING_ITEMS,
  CODE_BRIEFING_MAX_ITEMS,
  type CodeBriefing,
  type CodeBriefingItem,
  type CodeServerId,
} from '@nvx/contracts';

/** LSP's SymbolKind, in words. */
export const SYMBOL_KINDS: Record<number, string> = {
  1: 'file',
  2: 'module',
  3: 'namespace',
  4: 'package',
  5: 'class',
  6: 'method',
  7: 'property',
  8: 'field',
  9: 'constructor',
  10: 'enum',
  11: 'interface',
  12: 'function',
  13: 'variable',
  14: 'constant',
  15: 'string',
  16: 'number',
  17: 'boolean',
  18: 'array',
  19: 'object',
  20: 'key',
  21: 'null',
  22: 'enum member',
  23: 'struct',
  24: 'event',
  25: 'operator',
  26: 'type parameter',
};

const LINE_CHARS = 160;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Lines `from`..`to` (1-based, inclusive) as "  12 | text", each cut to a readable width. */
export function numbered(lines: readonly string[], from: number, to: number): string {
  const a = Math.max(1, from);
  const b = Math.min(lines.length, to);
  const width = String(b).length;
  const out: string[] = [];
  for (let i = a; i <= b; i++)
    out.push(`${String(i).padStart(width)} | ${clip((lines[i - 1] ?? '').replace(/\s+$/, ''), LINE_CHARS)}`);
  return out.join('\n');
}

/** A declaration line, trimmed to one readable line. */
export const signatureOf = (line: string | undefined): string | null => {
  const t = (line ?? '').trim();
  return t ? clip(t, 200) : null;
};

export const handleOf = (rel: string, from: number, to: number): string =>
  `${rel}#L${from}-L${Math.max(from, to)}`;

/**
 * The file in an `at` (`file:line` or `file:line:column`). Only a trailing number or two are the place: a Windows
 * path has a colon of its own after the drive, and splitting on the first colon would call "C:/a/b.ts:2:1" file "C".
 */
export const fileOfAt = (at: string): string => at.replace(/:\d+(?::\d+)?$/, '');

/** The last line at or before `to` (1-based) that is not blank: a symbol's range can end on the blank line after it. */
export function endLine(lines: readonly string[], from: number, to: number): number {
  let e = Math.min(to, lines.length);
  while (e > from && (lines[e - 1] ?? '').trim() === '') e--;
  return Math.max(from, e);
}

export function parseHandle(handle: string): { rel: string; from: number; to: number } | null {
  const m = /^(.{1,400})#L(\d{1,7})-L(\d{1,7})$/.exec(handle.trim());
  if (!m) return null;
  const from = Number(m[2]);
  const to = Number(m[3]);
  if (from < 1 || to < from) return null;
  return { rel: m[1] as string, from, to };
}

const sizeOf = (i: CodeBriefingItem): number =>
  i.symbol.length +
  i.kind.length +
  (i.signature?.length ?? 0) +
  i.at.length +
  i.context.length +
  i.handle.length +
  (i.node?.length ?? 0) +
  (i.captures?.reduce((n, c) => n + c.name.length + c.text.length + 8, 0) ?? 0) +
  60;

export interface FinishOptions {
  source: CodeBriefing['source'];
  server: CodeServerId | null;
  note: string | null;
  /** The most items listed (default CODE_BRIEFING_ITEMS, never above `ceiling`). */
  limit?: number | undefined;
  ceiling?: number;
  /** True when a search was cut short before it listed everything. */
  cut?: boolean;
}

/** The briefing: items up to the limit and the character cap, and how many did not fit. */
export function finish(all: CodeBriefingItem[], o: FinishOptions): CodeBriefing {
  const ceiling = o.ceiling ?? CODE_BRIEFING_MAX_ITEMS;
  const limit = Math.min(Math.max(1, Math.floor(o.limit ?? CODE_BRIEFING_ITEMS)), ceiling);
  const items: CodeBriefingItem[] = [];
  let chars = 0;
  for (const i of all) {
    if (items.length >= limit) break;
    const s = sizeOf(i);
    // The first item always goes in: a briefing with nothing in it would be worse than a long one.
    if (items.length && chars + s > CODE_BRIEFING_CHARS) break;
    items.push(i);
    chars += s;
  }
  const more = all.length - items.length;
  return {
    source: o.source,
    server: o.server,
    note: o.note,
    items,
    more,
    truncated: more > 0 || o.cut === true,
  };
}

/** A briefing as the plain text an MCP client or a model reads. */
export function renderBriefing(b: CodeBriefing): string {
  const out: string[] = [];
  if (b.note) out.push(b.note);
  if (!b.items.length) out.push('Nothing found.');
  for (const i of b.items) {
    out.push(`${i.at}  ${i.kind} ${i.symbol}${i.signature ? `\n  ${i.signature}` : ''}`);
    if (i.context) out.push(i.context);
    for (const c of i.captures ?? []) out.push(`  $${c.multi ? '$$' : ''}${c.name} = ${c.text}`);
    out.push(`  open more: ${i.handle}`);
  }
  if (b.more) out.push(`${b.more} more not shown. Narrow the question, or ask for fewer.`);
  else if (b.truncated) out.push('The search was cut short.');
  return out.join('\n');
}
