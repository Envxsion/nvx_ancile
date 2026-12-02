/**
 * ------------------------------------------------------------------
 *  Title    |  One retrieval planner across every store (RX1)
 *  Ref      |  plan row RX1 · docs/specs/0.2.0/RX1-retrieval.md ·
 *           |  DESIGN.md §6.5 (context compiler)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes retrieval passes around before the context
 *           |  compiler picks what goes into a request: the plan (which
 *           |  stores to ask, and whether the question needs more than
 *           |  one hop), the one shape every store's candidates share,
 *           |  and the record of what happened (which store was asked,
 *           |  which was left out and why, what was merged).
 *  How      |  The plan comes from a small model on this computer, as
 *           |  JSON that `PlannerAnswer` reads. With no such model, or
 *           |  one that is slow or unreadable, the plan asks every
 *           |  store (`by: 'fallback'`): a budget rule, never a guess
 *           |  at what the question means. A candidate carries its
 *           |  text, a score on its own store's scale, its size, where
 *           |  it came from, whether it came from a private notebook
 *           |  and which embedder scored it. A receipt never holds the
 *           |  text of a candidate.
 *  Note     |  `private` fails closed: a store that cannot tell says
 *           |  true, and a hosted model's slice never takes such an
 *           |  item. TODO(phase-5): RX1 step 3 follows links (notebook
 *           |  links, memory supports and contradicts) from the
 *           |  candidates of the first hop; step 4 feeds what was
 *           |  cited and kept back into the stores' scores.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The five stores a question can be asked of. */
export const RetrievalStore = z.enum(['memory', 'sources', 'threads', 'skills', 'signals']);
export type RetrievalStore = z.infer<typeof RetrievalStore>;
export const RETRIEVAL_STORES: readonly RetrievalStore[] = RetrievalStore.options;

/**
 * What the planning model answers. Nothing else is read from its reply: the stores to ask, and whether
 * answering needs one store's result to be used to ask another (multi-hop).
 */
export const PlannerAnswer = z.object({
  stores: z.array(RetrievalStore).min(1).max(RETRIEVAL_STORES.length),
  multi_hop: z.boolean(),
});
export type PlannerAnswer = z.infer<typeof PlannerAnswer>;

/**
 * Why the plan is what it is.
 *  - planned: a model on this computer made it
 *  - one_store: there was nothing to choose between, so no model was asked
 *  - no_local_model: none is set up, so every store is asked
 *  - planner_failed: the model refused or errored, so every store is asked
 *  - planner_slow: it did not answer in time, so every store is asked
 *  - planner_unreadable: it answered with something that is not a plan, so every store is asked
 *  - plan_late: the stores had all answered and the plan had still not come a short while after, so the stores
 *    are fused as they are (every store kept) and the plan is dropped when it comes
 */
export const PlanReason = z.enum([
  'planned',
  'one_store',
  'no_local_model',
  'planner_failed',
  'planner_slow',
  'planner_unreadable',
  'plan_late',
]);
export type PlanReason = z.infer<typeof PlanReason>;

export const RetrievalPlan = z.object({
  /** The stores whose candidates are kept, in the contract's order; never empty. */
  stores: z.array(RetrievalStore).min(1),
  /** The model's order of the stores it named, most useful first (a small weight in the fusion); empty when no model made the plan. */
  priority: z.array(RetrievalStore).default([]),
  multi_hop: z.boolean(),
  by: z.enum(['model', 'fallback']),
  reason: PlanReason,
  /** The model that planned it, when one did. */
  model: z.string().nullable(),
  /** How long planning took. */
  ms: z.number().int().nonnegative(),
});
export type RetrievalPlan = z.infer<typeof RetrievalPlan>;

/** How far a candidate is to be trusted: the compiler's authority order reads this. */
export const RetrievalState = z.enum(['confirmed', 'suggested', 'disputed', 'summary', 'linked']);
export type RetrievalState = z.infer<typeof RetrievalState>;

export const RetrievalProvenance = z.object({
  /** Where a person would look for it: a note's file, a source's title, a thread's title, a skill's name. */
  label: z.string().max(200),
  /** Its id in its own store: `path#key`, a chunk id, a message id, a skill id, a signal record. */
  ref: z.string().max(300),
  page: z.number().int().nullable().default(null),
  notebook_id: z.string().nullable().default(null),
  thread_id: z.string().nullable().default(null),
  state: RetrievalState,
  /** The person's own words (`by:you`): the highest authority. */
  by_you: z.boolean().default(false),
  /** ISO date; newer first at equal rank. */
  at: z.string().nullable().default(null),
});
export type RetrievalProvenance = z.infer<typeof RetrievalProvenance>;

/** What every store's adapter hands back, in one shape. */
export const RetrievalCandidate = z.object({
  /** `<store>:<ref>`: unique across stores. */
  id: z.string().max(320),
  store: RetrievalStore,
  text: z.string(),
  /** On the store's own scale; the fusion ranks by position, so the scales never have to agree. */
  score: z.number(),
  tokens: z.number().int().nonnegative(),
  provenance: RetrievalProvenance,
  /** From a private notebook (or not known to be open). A hosted model's slice never takes it. */
  private: z.boolean(),
  /** The embedder that scored it; null when it was scored by words alone. */
  embedder: z.string().nullable(),
});
export type RetrievalCandidate = z.infer<typeof RetrievalCandidate>;

/**
 * Why a store was not asked, or not heard from.
 *  - deadline: it was slower than its deadline
 *  - unavailable: it errored, or the service behind it is down
 *  - not_planned: the plan left it out
 *  - not_applicable: this turn has nothing to ask it (no notebook for sources; the model looks for itself)
 *  - scope: the thread's or notebook's scope keeps it out (memory is switched off there)
 *  - stopped: the person stopped the turn while it was being asked
 *
 * A store that was asked early (it costs nothing and stays on this computer, so it is asked as the plan is being made)
 * and then left out by the plan has `asked: true` and `skip: 'not_planned'`: it ran, and its items were dropped.
 */
export const StoreSkip = z.enum([
  'deadline',
  'unavailable',
  'not_planned',
  'not_applicable',
  'scope',
  'stopped',
]);
export type StoreSkip = z.infer<typeof StoreSkip>;

/** The words of a skipped store, as an `AncileError` carries them (docs/errors.md: retrieval.*). */
export const StoreSkipError = z.object({
  code: z.string(),
  title: z.string(),
  hint: z.string(),
});
export type StoreSkipError = z.infer<typeof StoreSkipError>;

export const StoreOutcome = z.object({
  store: RetrievalStore,
  asked: z.boolean(),
  /** Candidates it returned. */
  found: z.number().int().nonnegative(),
  ms: z.number().int().nonnegative(),
  skip: StoreSkip.nullable(),
  error: StoreSkipError.nullable(),
});
export type StoreOutcome = z.infer<typeof StoreOutcome>;

/** What a model's slice of the fused list took (one line per model in the run). */
export const SliceRole = z.enum(['answer', 'check', 'route']);
export type SliceRole = z.infer<typeof SliceRole>;

export const SliceLine = z.object({
  model: z.string(),
  hosted: z.boolean(),
  role: SliceRole,
  room: z.number().int().nonnegative(),
  kept: z.number().int().nonnegative(),
  left_out: z.number().int().nonnegative(),
  /** Private items kept out because this model is hosted. */
  held_private: z.number().int().nonnegative(),
});
export type SliceLine = z.infer<typeof SliceLine>;

export const RetrievalReceipt = z.object({
  plan: RetrievalPlan,
  stores: z.array(StoreOutcome),
  /** Candidates all stores returned, before duplicates were removed. */
  found: z.number().int().nonnegative(),
  /** Duplicates removed (the one of higher authority stays). */
  merged: z.number().int().nonnegative(),
  /** How duplicates were told: by meaning (local embeddings) or by words alone. */
  dedupe: z.enum(['meaning', 'words']),
  embedder: z.string().nullable(),
  ms: z.number().int().nonnegative(),
  slices: z.array(SliceLine).default([]),
});
export type RetrievalReceipt = z.infer<typeof RetrievalReceipt>;
