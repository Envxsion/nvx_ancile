/**
 * ------------------------------------------------------------------
 *  Title    |  Compile: pick what goes in, say why the rest did not
 *  Ref      |  M11 · spec M11 · DESIGN.md §6.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Given everything that could go into a request (notes,
 *           |  passages) and the room each section has, choose what
 *           |  goes in, in the order of authority, and keep a line for
 *           |  every item looked at, with the reason it was left out.
 *  How      |  Pure and deterministic: the same candidates give the
 *           |  same answer in any input order, so the frozen start of
 *           |  a request does not move for no reason. Within a section
 *           |  the order is authority tier (the person's own words,
 *           |  then confirmed, then suggested, then disputed), the
 *           |  file's priority, then the score, then newest, then id.
 *           |  First pass: each section spends its own room, and a
 *           |  file or section stops at its first item that does not
 *           |  fit (a lower-ranked item never jumps ahead). Second
 *           |  pass: room a section left over is offered, in the same
 *           |  order of authority, to what did not fit. An item marked
 *           |  `must` always goes in (the best passage, so a very small
 *           |  window never says "nothing relevant" about a source that
 *           |  has an answer). A file's heading costs tokens once, when
 *           |  its first item goes in.
 *  Note     |  Items held back before ranking (stale, out of scope,
 *           |  too weak) arrive with their reason in `hold`.
 * ------------------------------------------------------------------
 */

import type {
  ContextForm,
  ContextItem,
  ContextItemState,
  ContextLeftOut,
  ContextPart,
  ContextSection,
} from '@nvx/contracts';
import { SECTIONS } from './table';

export interface Candidate {
  id: string;
  section: ContextSection;
  part: ContextPart;
  source: string;
  page?: number | null;
  /** What ranked it, for the receipt; null for a note read whole. */
  score: number | null;
  state: ContextItemState;
  tokens: number;
  /** Authority within the section: higher goes first. */
  tier: number;
  /** The file's priority (config/memory.yaml): the next tie-break. */
  priority?: number;
  /** Orders within a tier when it is not the score (a note's relevance, else its confidence). */
  rank?: number;
  /** ISO date; newer first at equal rank. */
  at?: string;
  /** A file: its heading is charged once, when its first item goes in, and it stops at its first miss. */
  group?: { id: string; tokens: number };
  /** Left out before ranking, for this reason. */
  hold?: ContextLeftOut;
  /** Items with the same key say the same thing; the better-ranked one stays. */
  dupKey?: string;
  /** Goes in whatever the room. */
  must?: boolean;
  form?: ContextForm;
}

export interface Compiled {
  /** Every candidate, kept ones first, in the order they were taken; then those left out. */
  items: ContextItem[];
  /** The kept candidates in the order taken. */
  chosen: Candidate[];
  /** Tokens spent per section (headings included). */
  spent: Record<ContextSection, number>;
}

const rankOf = (c: Candidate) => c.rank ?? c.score ?? 0;

/** Best first; ties settled the same way every time. */
export function byAuthority(a: Candidate, b: Candidate): number {
  return (
    b.tier - a.tier ||
    (b.priority ?? 0) - (a.priority ?? 0) ||
    rankOf(b) - rankOf(a) ||
    (b.at ?? '').localeCompare(a.at ?? '') ||
    a.id.localeCompare(b.id)
  );
}

/**
 * RX1: the order of authority across sections, for two items that say the same thing (the one that sorts
 * first stays): the section first (rules, then facts, recent work, evidence: `SECTIONS`), then `byAuthority`.
 */
export function authorityOrder(a: Candidate, b: Candidate): number {
  return SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || byAuthority(a, b);
}

/** An item's tier within its section: the person's own words, then confirmed, then suggested, then disputed. */
export const tierFor = (state: ContextItemState, byYou: boolean): number =>
  byYou ? 3 : state === 'confirmed' ? 2 : state === 'suggested' ? 1 : 0;

const line = (c: Candidate, kept: boolean, reason: ContextLeftOut | null): ContextItem => ({
  id: c.id,
  section: c.section,
  part: c.part,
  source: c.source,
  page: c.page ?? null,
  marker: null,
  score: c.score === null ? null : Math.round(c.score * 1000) / 1000,
  state: c.state,
  tokens: c.tokens,
  included: kept,
  reason: kept ? null : reason,
  form: c.form ?? 'full',
});

export function compile(candidates: readonly Candidate[], budgets: Record<ContextSection, number>): Compiled {
  const spent: Record<ContextSection, number> = { rules: 0, facts: 0, recent: 0, evidence: 0 };
  const left = new Map<Candidate, ContextLeftOut>();
  const chosen: Candidate[] = [];
  const taken = new Set<Candidate>();
  const paid = new Set<string>();

  const held = candidates.filter((c) => c.hold);
  for (const c of held) left.set(c, c.hold as ContextLeftOut);

  // Best first within each section; the same words twice are said once, by the better-ranked.
  const seen = new Set<string>();
  const bySection = new Map<ContextSection, Candidate[]>();
  for (const s of SECTIONS) {
    const list: Candidate[] = [];
    for (const c of candidates.filter((x) => x.section === s && !x.hold).sort(byAuthority)) {
      if (c.dupKey) {
        if (seen.has(c.dupKey)) {
          left.set(c, 'duplicate');
          continue;
        }
        seen.add(c.dupKey);
      }
      list.push(c);
    }
    bySection.set(s, list);
  }

  const costOf = (c: Candidate) => c.tokens + (c.group && !paid.has(c.group.id) ? c.group.tokens : 0);
  const take = (c: Candidate) => {
    spent[c.section] += costOf(c);
    if (c.group) paid.add(c.group.id);
    taken.add(c);
    chosen.push(c);
  };

  // What must go in goes first, whatever the room.
  for (const s of SECTIONS) for (const c of bySection.get(s) ?? []) if (c.must) take(c);

  // First pass: each section spends its own room.
  const missed = new Set<string>();
  for (const s of SECTIONS)
    for (const c of bySection.get(s) ?? []) {
      if (taken.has(c)) continue;
      const gk = c.group?.id ?? `§${s}`;
      if (missed.has(gk)) continue;
      if (spent[s] + costOf(c) <= budgets[s]) take(c);
      else missed.add(gk);
    }

  // Second pass: room a section left over goes to what did not fit, most authoritative first.
  const total = SECTIONS.reduce((n, s) => n + budgets[s], 0);
  const stopped = new Set<string>();
  for (const s of SECTIONS)
    for (const c of bySection.get(s) ?? []) {
      if (taken.has(c)) continue;
      const gk = c.group?.id ?? `§${s}`;
      if (stopped.has(gk)) continue;
      const used = SECTIONS.reduce((n, x) => n + spent[x], 0);
      if (used + costOf(c) <= total) take(c);
      else stopped.add(gk);
    }

  const out: ContextItem[] = chosen.map((c) => line(c, true, null));
  for (const s of SECTIONS)
    for (const c of bySection.get(s) ?? []) if (!taken.has(c)) out.push(line(c, false, 'budget'));
  for (const c of held) out.push(line(c, false, left.get(c) ?? 'budget'));
  // Duplicates were set aside while ordering.
  for (const [c, why] of left) if (why === 'duplicate') out.push(line(c, false, 'duplicate'));
  return { items: out, chosen, spent };
}
