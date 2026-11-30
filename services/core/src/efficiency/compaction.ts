/**
 * ------------------------------------------------------------------
 *  Title    |  Planned compaction: when a thread is summarised
 *  Ref      |  RF1b · threads/compact.ts
 *           |  conductor/epoch.ts (reason `compaction`)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A thread used to be summarised only at 95% of the
 *           |  window, which on a 1M-token model means paying to
 *           |  re-read a huge history on every round. A planned
 *           |  compaction happens earlier, at a moment worked out per
 *           |  model from its own prices, and costs one cache break
 *           |  that is logged as planned.
 *  How      |  The pay-back rule: summarising pays once
 *           |  rounds x (before - after) > K x after, where K is the
 *           |  model's cache write price over its cache read price (1
 *           |  when it has no cache price). The line is the smallest
 *           |  `before` that pays, never above a share of the window
 *           |  (never filling a big one), never below a floor, and
 *           |  not planned at all when the compaction itself would
 *           |  cost more than the cost cap. Hysteresis: after a
 *           |  compaction the next waits for a few turns and for the
 *           |  thread to grow by a share of the line, so a summary
 *           |  that cannot shrink the thread does not make it flap.
 *           |  The summary is appended to the newest one (compactPath
 *           |  builds on the summary inside its prefix) and the old
 *           |  branch is untouched, so it stays warm for Undo.
 *  Note     |  Pure. The conductor's compaction path (threads/
 *           |  compact.ts prepareTurnContext) calls it with the
 *           |  model's prices; private notebooks summarise with local
 *           |  models only (compactPath `local`).
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { COMPACTION_RULES, SOURCE_TOOL_NAMES } from '@nvx/contracts';
import { approxTokens } from '../memory/inject';

export type CompactionRules = typeof COMPACTION_RULES;

/** Prices per million tokens, as the model's config gives them. */
export interface Prices {
  input_per_mtok: number;
  output_per_mtok: number;
  cached_per_mtok?: number | undefined;
  cache_write_per_mtok?: number | undefined;
}

/**
 * K: how many cache reads one fresh write costs. A model with no cache price has none to save, so K is 1:
 * every token dropped is saved at the full price.
 */
export function paybackFactor(p: Prices): number {
  const read = p.cached_per_mtok;
  if (read === undefined || !(read > 0)) return 1;
  const write = p.cache_write_per_mtok ?? p.input_per_mtok;
  return Math.min(500, Math.max(1, write / read));
}

/** Whether summarising from `before` tokens to `after` tokens pays back over `rounds` more rounds. */
export const paysBack = (before: number, after: number, rounds: number, k: number): boolean =>
  rounds * (before - after) > k * after;

/** The smallest `before` that pays back. */
export const paybackLine = (after: number, rounds: number, k: number): number =>
  Math.ceil(after * (1 + k / rounds));

/** What one compaction costs to make, in US dollars: it reads `before` (at the cache read price when there is one), writes the summary. */
export function compactionCostUsd(p: Prices, before: number, summary: number): number {
  const read =
    (p.cached_per_mtok !== undefined && p.cached_per_mtok > 0 ? p.cached_per_mtok : p.input_per_mtok) / 1e6;
  return before * read + (summary * p.output_per_mtok) / 1e6;
}

export interface LineInput {
  prices: Prices;
  window: number;
  /** What the request will weigh once compacted, besides the summary: fixed parts and the kept recent turns. */
  kept: number;
  rules?: CompactionRules;
}

export interface Line {
  /** Tokens at which a planned compaction becomes worth it, or null when it never should be planned. */
  tokens: number | null;
  /** Why not, when null. */
  why: 'no_window' | 'over_cap' | 'beyond_window' | null;
  k: number;
}

/** The line for one model: pay-back, capped by the window share, and refused when it would cost over the cap. */
export function compactionLine(i: LineInput): Line {
  const r = i.rules ?? COMPACTION_RULES;
  const k = paybackFactor(i.prices);
  if (!(i.window > 0)) return { tokens: null, why: 'no_window', k };
  const after = i.kept + r.summaryTokens;
  const pay = Math.max(r.floorTokens, paybackLine(after, r.rounds, k));
  const ceiling = Math.floor(i.window * r.windowShare);
  // The payback sits above what a planned moment may wait for: the critical line will handle it.
  if (pay > ceiling) return { tokens: null, why: 'beyond_window', k };
  if (compactionCostUsd(i.prices, pay, r.summaryTokens) > r.capUsd)
    return { tokens: null, why: 'over_cap', k };
  return { tokens: pay, why: null, k };
}

export interface Since {
  /** Turns (messages) on the path after the newest summary's cut; null when the path has no summary. */
  turns: number | null;
  /** Tokens of those turns. */
  tokens: number;
}

/**
 * Hysteresis: compact when the thread has reached the line, and (when it was compacted before) only after
 * a few turns and after it has grown by a share of the line again.
 */
export function shouldCompact(
  tokens: number,
  line: Line,
  since: Since,
  rules: CompactionRules = COMPACTION_RULES,
): boolean {
  if (line.tokens === null || tokens < line.tokens) return false;
  if (since.turns === null) return true;
  return since.turns >= rules.minTurns && since.tokens >= Math.floor(line.tokens * rules.regrowth);
}

/** The text of a source tool's result, as it counts toward the thread. */
const resultText = (r: unknown): string => (typeof r === 'string' ? r : JSON.stringify(r ?? ''));

/**
 * Old passage blocks: the results of the source tools (search and read) inside the part of the thread a summary
 * replaces. They leave the request with the turns they were in; this counts what left, for the answer's record.
 */
export function passageTokens(msgs: { parts: Part[] }[]): number {
  let n = 0;
  const calls = new Map<string, string>();
  for (const m of msgs) for (const p of m.parts) if (p.type === 'tool_call') calls.set(p.call_id, p.tool);
  for (const m of msgs) {
    for (const p of m.parts)
      if (p.type === 'tool_result' && SOURCE_TOOL_NAMES.includes(calls.get(p.call_id) ?? ''))
        n += approxTokens(resultText(p.result));
  }
  return n;
}
