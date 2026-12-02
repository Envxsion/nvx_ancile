/**
 * ------------------------------------------------------------------
 *  Title    |  The retrieval planner's one table
 *  Ref      |  RX1 · docs/specs/0.2.0/RX1-retrieval.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every number retrieval decides with, in one place: how
 *           |  long planning and each store may take, how much one
 *           |  store may hand back, how alike two items must be to be
 *           |  one, and how the fusion weighs the stores' own rankings
 *           |  against the one made by meaning.
 *  How      |  Plain constants. The whole-stack eval
 *           |  (test/retrieval/whole-stack) reads these and nothing
 *           |  else, so tuning a weight is one changed line and a
 *           |  watched number, as in the compiler's table.ts.
 *  Note     |  A first draft, set from how long each store takes on
 *           |  this computer (memory, skills and signals are in
 *           |  memory; threads is one indexed query; sources is the
 *           |  hybrid search, whose own query embedding may take up to
 *           |  8 seconds in Knowledge). TODO(phase-5): tune on the
 *           |  receipts of real turns once they have been kept.
 * ------------------------------------------------------------------
 */

import type { RetrievalStore } from '@nvx/contracts';

/** How long each store may take before it is left out and the answer comes from the rest (milliseconds). */
export const STORE_DEADLINE_MS: Record<RetrievalStore, number> = {
  memory: 600,
  sources: 6_000,
  threads: 900,
  skills: 400,
  signals: 200,
};

/** The planning model's own deadline. It is a small model on this computer: late is no plan. */
export const PLAN_DEADLINE_MS = 1_500;

/**
 * Planning adds no wait. The planner starts at the same moment as every store that stays on this computer and
 * costs nothing, so a plan that comes while the stores are working costs nothing. Only when every such store has
 * answered and the plan has not come does the turn wait for it, and then for this long at most; after that the
 * stores are fused as they are (every store kept) and the receipt says the plan came late. So a turn's wait for
 * retrieval is at most its slowest store's deadline plus this.
 *
 * 300 ms because it is the most a person does not read as a pause before an answer begins, it is about the time
 * a warm small model needs for the few tokens of a plan, and it is a fifth of the planner's own deadline, so a
 * cold model never costs more than a third of a second and a warm one usually lands inside it.
 */
export const PLAN_WAIT_MS = 300;

/** The model's first and second choice among the stores count a little more in the fusion (a small nudge). */
export const PLAN_PRIORITY_BOOST: readonly number[] = [1.2, 1.1];
/** The most the stores together may take, whatever each one's own deadline says. */
export const TOTAL_DEADLINE_MS = 7_000;

/** Embedding the candidates and the question for the fusion: late means words, never a wait. */
export const EMBED_DEADLINE_MS = 1_500;

/**
 * The most candidates one store may hand back. Sources may give as many passages as the compiler ever
 * considers (`MAX_PASSAGES`); the notes, skills, threads and lessons are smaller things and give twelve.
 */
export const STORE_LIMIT: Record<RetrievalStore, number> = {
  memory: 12,
  sources: 40,
  threads: 12,
  skills: 12,
  signals: 12,
};

/**
 * ...and the most tokens those may add up to: the token side of "within the time and token budget". Passages
 * are held to the compiler's evidence room instead (and the search's own k), which is larger and depends on the
 * model, so they are not capped here.
 */
export const STORE_TOKENS: Record<RetrievalStore, number> = {
  memory: 6_000,
  sources: Number.POSITIVE_INFINITY,
  threads: 6_000,
  skills: 6_000,
  signals: 6_000,
};

/** Two items at least this alike by meaning (cosine of local embeddings) are one; the higher authority stays. */
export const DEDUPE_COSINE = 0.92;

/** With no embeddings, two items at least this alike by words (word-set cosine) are one. */
export const DEDUPE_WORDS = 0.9;

/**
 * The abstain gate (M8: "a weak match is worse than none"), for stores that offer every note or skill they have
 * rather than finding by a word. By words it is the memory module's own bar (`RELEVANCE_BAR`, 0.2). By meaning a
 * cosine of local embeddings is on another scale (unrelated short texts are not near zero), so its bar is higher.
 * TODO(phase-5): set the meaning bar from the nightly run with the real local embedder.
 */
export const MEANING_BAR = 0.5;

/** Reciprocal rank fusion's constant, as in Knowledge's hybrid.py (DEFAULT_K). */
export const RRF_K = 60;

/** How much the ranking made by closeness to the question counts against each store's own ranking (which is 1). */
export const GLOBAL_WEIGHT = 1.5;

/**
 * An item's bonus for its place in its own store's order is scaled by how close it is to the question, but never
 * below this share of it: a store that ranks an item first is not ignored because a model reads it as far off.
 */
export const STORE_SHARE_FLOOR = 0.2;

/** A store's own ranking counts this much in the fusion. */
export const STORE_WEIGHT: Record<RetrievalStore, number> = {
  sources: 1,
  memory: 1,
  threads: 0.8,
  skills: 0.8,
  signals: 0.5,
};
