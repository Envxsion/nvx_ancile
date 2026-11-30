/**
 * ------------------------------------------------------------------
 *  Title    |  Cache ledger: what caching saved, and why a call missed
 *  Ref      |  ROADMAP.md CA7 · docs/prompt-caching.md (The cache ledger)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One row per model call with what the provider's cache
 *           |  read, wrote and missed, what the call cost, what it
 *           |  would have cost with no cache, and, when it missed, a
 *           |  reason from one closed list. Settings → Usage reads a
 *           |  summary of it (GET /usage/cache).
 *  How      |  The gateway records the row when a call finishes. The
 *           |  reason is worked out from evidence: the call's prefix
 *           |  hashes against the last call on the same line (thread,
 *           |  branch, shard), the models, the upstream, the idle time
 *           |  against the provider's cache lifetime, and calls that
 *           |  overlapped. Nothing that fits none of them is forced
 *           |  into one: it is `unexplained`.
 *  Note     |  A provider that reports no cache figures is outcome
 *           |  `not_reported`, with null hit, write and miss counts,
 *           |  never zeros. Telemetry, CA6's prefix breaks, CA9's
 *           |  planned compaction and TX1's savings use these same
 *           |  names.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { UsageRange } from './usage';

/**
 * Why a call read less from cache than the line's last call had sent. Checked in this order; the
 * first that the evidence shows is the reason.
 */
export const CACHE_MISS_REASONS = [
  /** The first call on this line: nothing was cached for it yet. */
  'cold',
  /** The prompt is shorter than the provider's published minimum for caching. */
  'below_minimum',
  /** Idle longer than the provider's cache lifetime since the line's last call. A normal miss, not a fault. */
  'expired',
  /** A fallback model answered, not the one the line last used. */
  'fallback',
  /** The line's last call went to another model. */
  'model_switched',
  /** The same model, served by another upstream (OpenRouter), or its pinned upstream was down. */
  'upstream_changed',
  /** The declared tools are not the bytes the last call sent. */
  'tools_changed',
  /** The rules part of the system prompt changed. */
  'system_changed',
  /** The frozen snapshot (pinned memory, always-included sources, instructions) changed. */
  'snapshot_changed',
  /** An earlier message is not the bytes the last call sent. */
  'history_rewritten',
  /** The start of the history moved: older turns were dropped or summarised. */
  'window_moved',
  /** Sent while another call on the same line had not finished, so its cache was not written yet. */
  'concurrent',
  /** None of the above: the evidence names no cause. */
  'unexplained',
] as const;
export const CacheMissReason = z.enum(CACHE_MISS_REASONS);
export type CacheMissReason = z.infer<typeof CacheMissReason>;

/** Each reason in a few words, and one line on what causes it (Settings → Usage, docs). */
export const CACHE_REASON_WORDS: Record<CacheMissReason, { label: string; cause: string }> = {
  cold: {
    label: 'First call',
    cause: 'The first call of a thread, branch or task, so nothing was cached for it yet.',
  },
  below_minimum: { label: 'Too short to cache', cause: 'The prompt is shorter than the provider caches.' },
  expired: {
    label: 'Expired after idle',
    cause: 'The thread sat idle longer than the provider keeps its cache.',
  },
  fallback: { label: 'Fallback model', cause: 'A fallback model answered, and it had nothing cached.' },
  model_switched: {
    label: 'Model switched',
    cause: 'The thread moved to another model, which reads everything again.',
  },
  upstream_changed: {
    label: 'Upstream changed',
    cause: 'OpenRouter sent the call to another provider, which has its own cache.',
  },
  tools_changed: {
    label: 'Tools changed',
    cause: 'The tools offered changed, so everything after them was read again.',
  },
  system_changed: {
    label: 'System prompt changed',
    cause: 'The rules at the top of the system prompt changed.',
  },
  snapshot_changed: {
    label: 'Snapshot changed',
    cause: 'Pinned memory, always-included sources or the instructions changed.',
  },
  history_rewritten: {
    label: 'History rewritten',
    cause: 'An earlier message was sent differently from last time.',
  },
  window_moved: {
    label: 'Window moved',
    cause: 'Older turns were dropped or summarised, so the history starts somewhere new.',
  },
  concurrent: {
    label: 'Calls at once',
    cause: 'Sent while another call on the same thread was still running.',
  },
  unexplained: { label: 'Unexplained', cause: 'Nothing in the request or its timing explains it.' },
};

/**
 * hit: read at least half of what the line's last call had sent (or anything, on a first call).
 * partial: read something, but less than that. miss: read nothing. not_reported: the provider gives
 * no cache figures.
 */
export const CacheOutcome = z.enum(['hit', 'partial', 'miss', 'not_reported']);
export type CacheOutcome = z.infer<typeof CacheOutcome>;

/** CA13: where a call's price came from. */
export const CallPriceSource = z.enum(['provider', 'list', 'estimate']);
export type CallPriceSource = z.infer<typeof CallPriceSource>;

/**
 * TX1: tokens a saver kept out of the call, by what saved them. Every field optional; the
 * ledger leaves it empty until the savers report through it. `input_folding` and `read_once` are
 * the tokens saved (before minus after); `before_tokens` and `after_tokens` are the folded results'
 * tokens as they would have been sent and as they were, summed over the call.
 */
export const CacheSaved = z.object({
  input_folding: z.number().int().nonnegative().optional(),
  read_once: z.number().int().nonnegative().optional(),
  before_tokens: z.number().int().nonnegative().optional(),
  after_tokens: z.number().int().nonnegative().optional(),
  output_style: z.number().int().nonnegative().optional(),
  memory: z.number().int().nonnegative().optional(),
  /** TX1b: tokens kept out by sending memory over its budget as a one-line index. */
  memory_index: z.number().int().nonnegative().optional(),
});
export type CacheSaved = z.infer<typeof CacheSaved>;

/** One call, as the ledger keeps it. */
export const CacheLedgerRow = z.object({
  at: z.string(),
  started_at: z.string(),
  thread_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  epoch_id: z.string().nullable(),
  purpose: z.string(),
  run_id: z.string().nullable(),
  model_id: z.string(),
  provider: z.string(),
  /** OpenRouter: the upstream that answered. */
  served_provider: z.string().nullable(),
  /** 0: the chain's first model; more: a fallback answered. */
  chain_index: z.number().int().nonnegative(),
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  /** Null when the provider does not report cache figures. */
  hit_tokens: z.number().int().nonnegative().nullable(),
  write_tokens: z.number().int().nonnegative().nullable(),
  /** CA13: one-hour cache writes, kept apart (none are asked for yet, CA11). */
  write_1h_tokens: z.number().int().nonnegative().nullable(),
  miss_tokens: z.number().int().nonnegative().nullable(),
  outcome: CacheOutcome,
  reason: CacheMissReason.nullable(),
  cost_usd: z.number(),
  /** The same call priced with nothing read from or written to cache, from the same price lookup. */
  cost_if_cold_usd: z.number(),
  price_source: CallPriceSource,
  /** CA13: the price list's version, when the catalogue gives one. */
  price_version: z.string().nullable(),
  saved: CacheSaved.nullable(),
});
export type CacheLedgerRow = z.infer<typeof CacheLedgerRow>;

/** Totals of a set of ledger rows. */
export const CacheTotals = z.object({
  calls: z.number().int().nonnegative(),
  /** Calls whose provider reported cache figures; the hit rate is of these only. */
  reported_calls: z.number().int().nonnegative(),
  input_tokens: z.number().int().nonnegative(),
  /** Of the reported calls' input tokens. */
  reported_input_tokens: z.number().int().nonnegative(),
  hit_tokens: z.number().int().nonnegative(),
  write_tokens: z.number().int().nonnegative(),
  /** hit_tokens / reported_input_tokens (0 to 1); null with nothing reported. */
  hit_rate: z.number().min(0).max(1).nullable(),
  cost_usd: z.number(),
  cost_if_cold_usd: z.number(),
  /** cost_if_cold_usd − cost_usd. Negative when cache writes cost more than they saved. */
  saved_usd: z.number(),
  /** Calls that read less than they could: partial and miss. */
  misses: z.number().int().nonnegative(),
  /** TX1: tokens the Saver kept out of these calls (folding and read-once), as estimated. Absent: none reported. */
  saver_saved_tokens: z.number().int().nonnegative().optional(),
  /**
   * CA6a: requests whose start was not the bytes the line's last request sent, with no new epoch or other
   * model to explain it (`cache.prefix_break` with `expected: false`). A fault to look for. Absent: none.
   */
  prefix_breaks: z.number().int().nonnegative().optional(),
});
export type CacheTotals = z.infer<typeof CacheTotals>;

export const CacheReport = z.object({
  range: UsageRange,
  tz: z.string(),
  from: z.string(),
  to: z.string(),
  totals: CacheTotals,
  /** Busiest first; notebook_id null for calls made outside a notebook. */
  by_notebook: z.array(
    CacheTotals.extend({ notebook_id: z.string().nullable(), title: z.string().nullable() }),
  ),
  by_model: z.array(CacheTotals.extend({ model_id: z.string() })),
  /** Miss reasons by how many calls they cover, most first. */
  top_reasons: z.array(
    z.object({
      reason: CacheMissReason,
      calls: z.number().int().nonnegative(),
      /** What those calls cost. */
      cost_usd: z.number(),
    }),
  ),
});
export type CacheReport = z.infer<typeof CacheReport>;

export const CacheReportQuery = z.object({
  range: UsageRange.default('week'),
  tz: z.string().optional(),
});
