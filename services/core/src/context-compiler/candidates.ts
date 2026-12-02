/**
 * ------------------------------------------------------------------
 *  Title    |  A retrieved item as the compiler's candidate
 *  Ref      |  RX1 · contracts/retrieval-plan.ts · compile.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, in one place, which section each store's items
 *           |  belong to and how much authority they carry, so the
 *           |  fusion (which merges duplicates, keeping the item of
 *           |  higher authority) and the compiler (which keeps each
 *           |  section to its room) read the same order.
 *  How      |  Memory notes and skills are facts, other threads are
 *           |  recent work, sources are evidence, and what NVX Ancile
 *           |  has learned is a suggested fact. The tier is the
 *           |  compiler's (`tierFor`): the person's own words first,
 *           |  then confirmed, suggested, disputed. Nothing here is
 *           |  frozen: retrieval never produces a rule, because the
 *           |  rules are in the cached start of the request.
 * ------------------------------------------------------------------
 */

import type { ContextPart, ContextSection, RetrievalCandidate, RetrievalStore } from '@nvx/contracts';
import { type Candidate, tierFor } from './compile';

export const SECTION_OF: Record<RetrievalStore, ContextSection> = {
  memory: 'facts',
  skills: 'facts',
  signals: 'facts',
  threads: 'recent',
  sources: 'evidence',
};

/** Where a store's lines sit in the receipt: sources are passages (as ever); the rest are one read of their own. */
export const PART_OF: Record<RetrievalStore, ContextPart> = {
  memory: 'ranked',
  sources: 'evidence',
  threads: 'retrieval',
  skills: 'retrieval',
  signals: 'retrieval',
};

/** The file's priority a note of this store has against another in the same section (memory.yaml's lessons are 60). */
export const STORE_PRIORITY: Record<RetrievalStore, number> = {
  memory: 60,
  skills: 50,
  signals: 30,
  threads: 40,
  sources: 0,
};

/** The same words are one item: the memory packer's own test for "the same" (case, spaces, a last full stop). */
export const sameWords = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '');

export function asCandidate(c: RetrievalCandidate, rank: number, extra: Partial<Candidate> = {}): Candidate {
  const p = c.provenance;
  return {
    id: c.id,
    section: SECTION_OF[c.store],
    part: PART_OF[c.store],
    source: p.label.slice(0, 200),
    page: p.page,
    score: c.score,
    state: p.state,
    tokens: c.tokens,
    tier: tierFor(p.state, p.by_you),
    priority: STORE_PRIORITY[c.store],
    rank,
    ...(p.at && { at: p.at }),
    dupKey: sameWords(c.text),
    ...extra,
  };
}
