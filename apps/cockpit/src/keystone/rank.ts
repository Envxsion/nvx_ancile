/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone ranking and Top matches
 *  Ref      |  K2a · K2a §1 · research/quick-search.md part 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put every result in its section, best first, and lift
 *           |  the few you most likely mean into Top matches: by how
 *           |  well they match, how often and how lately you chose
 *           |  them, and the notebook you are in.
 *  How      |  Pure. score = match (match.ts) + the learned lift
 *           |  (learn.ts, counts only) + a small lift for a result in
 *           |  the notebook in view and one for something changed in
 *           |  the last day or week. A result its provider already
 *           |  ranked (Core's message search) keeps that order. Top
 *           |  matches takes up to three good matches from across the
 *           |  sections and they are not repeated below.
 *  Note     |  Answers (a tool, a command preview, a guide answer) are
 *           |  never ranked against results: they sit above them.
 * ------------------------------------------------------------------
 */

import { boostOf, type Counts } from './learn';
import { fold, match } from './match';
import { type KItem, SECTIONS, type Section } from './types';

export const TOP_MAX = 3;
/** A match must be at least this good to be a top match (a typo alone is not). */
export const TOP_FLOOR = 0.6;
export const SECTION_MAX = 8;
/** When the bar is narrowed to one kind, it shows more of it. */
export const SCOPED_MAX = 250;

export interface RankOpts {
  query: string;
  notebookId: string | null;
  counts: Counts;
  now?: number;
  /** Narrowed to a prefix: no Top matches, and longer sections. */
  scoped?: boolean;
  /** Sections with their own budget (a provider's). */
  budgets?: Partial<Record<Section, number>>;
}

export interface Scored {
  item: KItem;
  /** The match alone. */
  base: number;
  /** With the lifts. */
  score: number;
}

export interface Ranking {
  top: KItem[];
  sections: { section: Section; items: KItem[] }[];
  /** Every row drawn, for the count read to a screen reader. */
  count: number;
}

/** One result's score, or null when it does not match. */
export function scoreItem(item: KItem, o: RankOpts): Scored | null {
  return scoreWith(item, o, fold(o.query).length > 0, o.now ?? Date.now());
}

/** `typed` and `now` are worked out once for all the results of one ranking, not once for each. */
function scoreWith(item: KItem, o: RankOpts, typed: boolean, now: number): Scored | null {
  let base: number;
  if (item.fixed) base = 2;
  else if (item.score !== undefined) base = 0.55 + 0.3 * Math.max(0, Math.min(1, item.score));
  else if (!typed) base = 0.5;
  else {
    const m = match(o.query, { title: item.title, words: item.words });
    if (!m.score) return null;
    base = m.score;
  }
  const lift = item.learn ? boostOf(o.counts[item.learn], o.notebookId, now) : 0;
  const here = item.notebookId && o.notebookId && item.notebookId === o.notebookId ? 0.06 : 0;
  let fresh = 0;
  if (item.at) {
    const days = (now - Date.parse(item.at)) / 86_400_000;
    if (days >= 0 && days < 1) fresh = 0.03;
    else if (days >= 0 && days < 7) fresh = 0.015;
  }
  return { item, base, score: base + lift + here + fresh };
}

export function rank(items: readonly KItem[], o: RankOpts): Ranking {
  const typed = fold(o.query).length > 0;
  const now = o.now ?? Date.now();
  const scored: Scored[] = [];
  for (const item of items) {
    const s = scoreWith(item, o, typed, now);
    if (s) scored.push(s);
  }
  const ordered = scored.sort((a, b) => b.score - a.score);

  const top: KItem[] = [];
  if (typed && !o.scoped) {
    for (const s of ordered) {
      if (top.length >= TOP_MAX) break;
      if (s.item.fixed || s.item.disabled || s.item.section === 'answer') continue;
      if (s.base < TOP_FLOOR) continue;
      top.push(s.item);
    }
    // One good match is not a row of its own: it stays where it is.
    if (top.length < 2 || ordered.filter((s) => !s.item.fixed).length <= TOP_MAX) top.length = 0;
  }
  const inTop = new Set(top.map((t) => t.key));

  const bySection = new Map<Section, KItem[]>();
  for (const s of ordered) {
    if (inTop.has(s.item.key)) continue;
    const list = bySection.get(s.item.section) ?? [];
    const cap = o.scoped ? SCOPED_MAX : (o.budgets?.[s.item.section] ?? SECTION_MAX);
    if (list.length < cap) list.push(s.item);
    bySection.set(s.item.section, list);
  }
  const sections = SECTIONS.flatMap((section) => {
    const list = bySection.get(section);
    return list?.length ? [{ section, items: list }] : [];
  });
  return { top, sections, count: top.length + sections.reduce((n, s) => n + s.items.length, 0) };
}
