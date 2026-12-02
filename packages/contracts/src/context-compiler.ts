/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler and its receipts (M11)
 *  Ref      |  spec M11 · docs/api.md (Context
 *           |  receipts) · DESIGN.md §6.5
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes of what went into an answer's context and
 *           |  why: the mode the compiler used, the room it had, the
 *           |  share each section was given, and one line for every
 *           |  item it looked at, kept or left out, with its score,
 *           |  where it came from, its state and the reason.
 *  How      |  Ids, short labels, counts and scores only. A receipt
 *           |  never holds the text of a memory entry or a passage:
 *           |  the Why panel reads an entry as it reads now, and a
 *           |  passage by its source and page. Left-out lines are
 *           |  capped (the counts are not), so a huge notebook never
 *           |  makes a huge receipt.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { RetrievalReceipt } from './retrieval-plan';

/** How much room context may take and how it is shared. Balanced unless the turn says otherwise. */
export const ContextMode = z.enum(['minimal', 'balanced', 'deep', 'handoff']);
export type ContextMode = z.infer<typeof ContextMode>;

/** Why this mode: the default, the deep chat job, a handover waiting, or a small window. */
export const ContextModeReason = z.enum(['default', 'deep_job', 'handoff', 'small_window']);
export type ContextModeReason = z.infer<typeof ContextModeReason>;

/** Rules, then confirmed facts, then recent work, then retrieved passages: the order of authority. */
export const ContextSection = z.enum(['rules', 'facts', 'recent', 'evidence']);
export type ContextSection = z.infer<typeof ContextSection>;

/**
 * Why an item was left out.
 *  - budget: it did not fit its section's room
 *  - low_score: it scored far below the best of its kind
 *  - scope: a scope or a setting keeps it out of this thread
 *  - private: a private notebook keeps it on this computer
 *  - state: out of date, taken back or replaced (stale, refuted, superseded), so it is never sent
 *  - duplicate: the same words are already in
 */
export const ContextLeftOut = z.enum(['budget', 'low_score', 'scope', 'private', 'state', 'duplicate']);
export type ContextLeftOut = z.infer<typeof ContextLeftOut>;

/** What the item was when it was looked at. */
export const ContextItemState = z.enum([
  /** A note the person wrote or confirmed, or a passage read from a source as it is. */
  'confirmed',
  /** A note NVX Ancile suggested that the person has not confirmed. */
  'suggested',
  /** A note that something else contradicts. */
  'disputed',
  /** A note that is out of date, taken back, or replaced by another: never sent. */
  'stale',
  'refuted',
  'superseded',
  /** A one-line summary of a source (an insight), not the passage itself. */
  'summary',
  /** A passage from a notebook linked to this one. */
  'linked',
]);
export type ContextItemState = z.infer<typeof ContextItemState>;

/** How an included item was sent. */
export const ContextForm = z.enum(['full', 'line']);
export type ContextForm = z.infer<typeof ContextForm>;

/**
 * Which read an item came from (a turn reads memory in two parts, and the sources once). RX1: `retrieval` is the
 * related work the other stores (threads, skills, signals) gave, found by the retrieval planner.
 */
export const ContextPart = z.enum(['memory', 'ranked', 'evidence', 'task', 'retrieval']);
export type ContextPart = z.infer<typeof ContextPart>;

export const ContextItem = z.object({
  /** A memory entry as `path#key`, a passage by its chunk id, or a fixed name (`task_state`). */
  id: z.string().max(300),
  section: ContextSection,
  part: ContextPart,
  /** The memory file's path, or the source's title: where it came from. */
  source: z.string().max(200),
  /** The passage's page, when it has one. */
  page: z.number().int().nullable().default(null),
  /** The passage's number in the block the model read (the [n] it could cite); null for memory or when left out. */
  marker: z.number().int().nullable().default(null),
  /** What ranked it: the search score, a note's relevance or confidence; null for a note read whole. */
  score: z.number().nullable(),
  state: ContextItemState,
  tokens: z.number().int().nonnegative(),
  included: z.boolean(),
  /** Set when it was left out. */
  reason: ContextLeftOut.nullable(),
  form: ContextForm.default('full'),
});
export type ContextItem = z.infer<typeof ContextItem>;

/** What one section was given and what it used, in tokens. */
export const ContextSectionLine = z.object({
  section: ContextSection,
  budget: z.number().int().nonnegative(),
  used: z.number().int().nonnegative(),
  included: z.number().int().nonnegative(),
  left_out: z.number().int().nonnegative(),
});
export type ContextSectionLine = z.infer<typeof ContextSectionLine>;

/** The most left-out lines a receipt keeps (the counts are exact; the lines past this are not stored). */
export const MAX_RECEIPT_LEFT_OUT = 120;
/** The most included lines a receipt keeps. */
export const MAX_RECEIPT_INCLUDED = 120;

export const ContextReceipt = z.object({
  message_id: z.string(),
  thread_id: z.string(),
  trace_id: z.string(),
  mode: ContextMode,
  mode_reason: ContextModeReason,
  /** The model's window, and the room context could take in it (tokens). */
  window: z.number().int().nonnegative(),
  room: z.number().int().nonnegative(),
  sections: z.array(ContextSectionLine),
  /** Items kept or left out, authority first. */
  items: z.array(ContextItem),
  /** Counts over every item looked at, kept or not, so a capped list still adds up. */
  counts: z.object({
    included: z.number().int().nonnegative(),
    left_out: z.number().int().nonnegative(),
    by_reason: z.record(z.string(), z.number().int().nonnegative()),
  }),
  /** Lines the cap left out of `items` (they are still in `counts`). */
  not_listed: z.number().int().nonnegative().default(0),
  /** RX1: which stores were asked, which were left out and why, what was merged; absent on older answers. */
  retrieval: RetrievalReceipt.optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ContextReceipt = z.infer<typeof ContextReceipt>;

/** One section's lines as the compiler writes them, before they are joined into a receipt. */
export const ContextPartWrite = z.object({
  part: ContextPart,
  items: z.array(ContextItem),
  /** The mode, window and room the compiler used for this part. */
  mode: ContextMode,
  mode_reason: ContextModeReason,
  window: z.number().int().nonnegative(),
  room: z.number().int().nonnegative(),
  /** Each section's budget for this part, in tokens. */
  budgets: z.record(z.string(), z.number().int().nonnegative()),
  /** RX1: written with the `retrieval` part only. */
  retrieval: RetrievalReceipt.optional(),
});
export type ContextPartWrite = z.infer<typeof ContextPartWrite>;

/* ---- Test search (SR3) -------------------------------------------------------------------------- */

/** One passage in "Test search": where it ranked and the score parts Core has. */
export const SearchTestHit = z.object({
  rank: z.number().int().positive(),
  chunk_id: z.string(),
  source_id: z.string(),
  source_title: z.string(),
  page: z.number().int().nullable(),
  kind: z.enum(['chunk', 'insight']),
  /** The final score, and the reranker's when it ran. */
  score: z.number(),
  rerank_score: z.number().nullable(),
  /** Rank by meaning and rank by words, before they were fused. */
  ranks: z.object({ vector: z.number().nullable(), text: z.number().nullable() }),
  /** The start of the passage, so the person can tell which it is. */
  excerpt: z.string(),
  /** Whether a turn in this mode would give it to the model, and if not why. */
  would_include: z.boolean(),
  left_out: ContextLeftOut.nullable(),
});
export type SearchTestHit = z.infer<typeof SearchTestHit>;

/** GET /notebooks/:id/search-test?q=...&mode=...&window=...: the query, the mode to try, and the window to try it in. */
export const SearchTestQuery = z.object({
  q: z.string().trim().min(1).max(2000),
  mode: ContextMode.default('balanced'),
  /** Tokens. Absent: the window of the model a new thread would use. */
  window: z.coerce.number().int().min(1_000).max(10_000_000).optional(),
});
export type SearchTestQuery = z.infer<typeof SearchTestQuery>;

export const SearchTestResponse = z.object({
  notebook_id: z.string(),
  query: z.string(),
  mode: ContextMode,
  window: z.number().int().nonnegative(),
  search_mode: z.string(),
  embedder: z.string().nullable(),
  ms: z.number(),
  /** The room evidence has in this mode and window, in tokens. */
  evidence_budget: z.number().int().nonnegative(),
  hits: z.array(SearchTestHit),
});
export type SearchTestResponse = z.infer<typeof SearchTestResponse>;
