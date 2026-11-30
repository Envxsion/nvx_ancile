/**
 * ------------------------------------------------------------------
 *  Title    |  Cold start: what a record is worth before evidence
 *  Ref      |  IL1a · IL1 edge cases (cold start) · gateway/tiers.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give every model a starting score, so a reader has a
 *           |  number to compare until SIGNAL_MIN_SAMPLE outcomes
 *           |  exist: from its tier in the lineup and its published
 *           |  price, nothing else.
 *  How      |  A base per tier (tiny 0.60, small 0.70, standard 0.80,
 *           |  frontier 0.88), nudged up by at most 0.04 for a higher
 *           |  published output price within the tier. A subject with
 *           |  no facts (a tool, a source, a decision model) starts at
 *           |  0.75: neutral, so its first outcomes decide quickly.
 *  Note     |  Priors only break ties between a model with evidence
 *           |  and one without; two models with no evidence keep the
 *           |  router's own order (price), as before IL1.
 * ------------------------------------------------------------------
 */

import type { ModelTier } from '@nvx/contracts';

const BASE: Record<ModelTier, number> = { tiny: 0.6, fast: 0.7, balanced: 0.8, best: 0.88 };
export const NEUTRAL_PRIOR = 0.75;

export function priorFor(facts: { tier: ModelTier; outputPerMtok: number } | null): number {
  if (!facts) return NEUTRAL_PRIOR;
  const price = Math.max(0, facts.outputPerMtok);
  const nudge = Math.min(0.04, Math.log10(1 + price) * 0.02);
  return Math.round((BASE[facts.tier] + nudge) * 1000) / 1000;
}
