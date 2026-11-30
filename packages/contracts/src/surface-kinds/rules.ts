/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kinds of work in progress: the text rules they share
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §4
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The few rules the plan and changes kinds apply to every
 *           |  string a person will read, so each kind's checker stays
 *           |  short and says the same thing the other kinds say.
 *  How      |  Plain functions that push `SurfaceProblem`s onto a list.
 *           |  The same limits as surface-check.ts: no Markdown or
 *           |  HTML, no control or direction-override characters, a
 *           |  label that is more than symbols, ids of letters, digits
 *           |  and `_ . : -`.
 *  Note     |  A copy of the three rules, not an import of
 *           |  surface-check.ts, so the kind files can be loaded by the
 *           |  catalogue without a cycle.
 * ------------------------------------------------------------------
 */

import { hasUnsafeText } from '../diagram-text';
import { SURFACE_LOCAL_ID } from '../surface';
import type { SurfaceProblem } from '../surface-check';

export type Problems = SurfaceProblem[];

const HTML = /<\/?[A-Za-z][^>]*>/;
const MD_LINK = /\[[^\]]*\]\([^)]*\)/;
const MD_BOLD = /(\*\*|__)[^*_\n]+(\*\*|__)/;
const MD_HEAD = /^\s{0,3}#{1,6}\s/m;

export const quoted = (s: string): string => `"${s.length > 40 ? `${s.slice(0, 37)}...` : s}"`;

/** The text rules every string a person will read goes through. */
export function textRule(
  out: Problems,
  value: string | undefined,
  where: string,
  limit: number,
  label = false,
) {
  if (value === undefined) return;
  if (value.length > limit)
    out.push({
      code: 'text_too_long',
      where,
      message: `${where}: ${value.length} characters, and the limit is ${limit}. Shorten it.`,
    });
  if (hasUnsafeText(value))
    out.push({
      code: 'unsafe_text',
      where,
      message: `${where}: remove the control or direction-override characters. Send plain text.`,
    });
  if (
    HTML.test(value) ||
    MD_LINK.test(value) ||
    MD_BOLD.test(value) ||
    MD_HEAD.test(value) ||
    value.includes('`')
  )
    out.push({
      code: 'markup',
      where,
      message: `${where}: this is drawn as plain text, so Markdown and HTML are not read. Write it without them.`,
    });
  if (label && value.trim() && !/[\p{L}\p{N}]/u.test(value))
    out.push({ code: 'symbols_only', where, message: `${where}: a label needs words, not only symbols.` });
}

/** An id of letters, digits and `_ . : -` (up to `max`), unique among its siblings. */
export function idRule(out: Problems, id: string, where: string, seen: Set<string>, max = 40) {
  if (id.length > max || !SURFACE_LOCAL_ID.test(id))
    out.push({
      code: 'bad_id',
      where,
      message: `${where} ${quoted(id)}: use letters, digits and _ . : - only, up to ${max} characters.`,
    });
  if (seen.has(id))
    out.push({
      code: 'duplicate_id',
      where,
      message: `${where} ${quoted(id)} is used twice. Give each its own id.`,
    });
  seen.add(id);
}

export const failed = (code: SurfaceProblem['code'], where: string, message: string): SurfaceProblem => ({
  code,
  where,
  message,
});

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Words as plain text. A model adds Markdown out of habit (bold, backticks around a file name, a link, a heading) and
 * a surface draws text only, so the marks are taken off and what they wrapped is kept. Control and direction-override
 * characters are dropped and lines are joined. Nothing is added and no meaning is lost.
 */
export function plain(v: unknown): string | undefined {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v !== 'string') return undefined;
  return v
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}‪-‮⁦-⁩]/gu, '')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`/g, '')
    .replace(/^\s{0,3}#{1,6}\s/, '')
    .trim();
}

/** Move the first of `from` that is present onto `to`, when `to` is missing; the others are dropped. */
export function rename(o: Obj, to: string, from: readonly string[], notes: string[]): void {
  if (o[to] === undefined) {
    const f = from.find((k) => o[k] !== undefined && o[k] !== null);
    if (f) {
      o[to] = o[f];
      notes.push(`${f} read as ${to}`);
    }
  }
  for (const k of from) delete o[k];
}

/** Keep only the keys a kind has; say which others were left out. */
export function onlyKeys(o: Obj, keep: readonly string[], notes: string[]): void {
  const dropped = Object.keys(o).filter((k) => !keep.includes(k));
  for (const k of dropped) delete o[k];
  if (dropped.length) notes.push(`left out ${dropped.slice(0, 4).join(', ')}`);
}

// DI3f (schedule, memory): what a kind that lives in its own file borrows from the main checker, as types only.
// surface-check.ts builds one KindRules and hands it to each such kind's check (no import of the checker back).

/** The text rule every string a person will read goes through (limit, control characters, Markdown, symbols only). */
export type TextRule = (
  out: SurfaceProblem[],
  value: string | undefined,
  where: string,
  limit: number,
  label?: boolean,
) => void;

export interface KindRules {
  text: TextRule;
  /** Words that name a secret (password, key, token, card number). */
  secret: RegExp;
}
