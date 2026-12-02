/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode: the small measures
 *  Ref      |  docs/auto-mode.md · permissions/auto/index.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the review reads off a call and an answer: the
 *           |  hash a trace keeps instead of the call, a signature for
 *           |  grouping, the older `via` word for a rung, your
 *           |  thresholds held no looser than the built-in ones, and
 *           |  whether a reviewer's answer is a clear yes or unsure.
 *  How      |  Pure functions. index.ts re-exports the ones other
 *           |  files import, so importers do not change.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  AUTO_THRESHOLDS,
  AUTO_UNSURE,
  type AutoReviewConfig,
  type AutoVia,
  type DecisionRung,
} from '@nvx/contracts';
import type { AutoCall } from './floors';
import type { ReviewAnswer } from './reviewers';
/** The hash a trace records instead of the call. */
export function inputHash(call: AutoCall): string {
  return createHash('sha256')
    .update(JSON.stringify({ action: call.action, resource: call.resource, args: call.args ?? null }))
    .digest('hex');
}

/**
 * Calls that are "the same kind of thing" share a signature: a file write in
 * the same folder with the same extension, or the same command with numbers
 * and quoted text folded. Kept for grouping; the verdict cache (SC7) keys on
 * the real arguments instead (verdicts.ts verdictKey).
 */
export function callSignature(call: AutoCall): string {
  const r = call.resource;
  if (r.startsWith('fs:')) {
    const p = r.slice(3);
    return `${call.action} fs:${posix.dirname(p)}/*${posix.extname(p)}`;
  }
  if (r.startsWith('shell:'))
    return `${call.action} shell:${r
      .slice(6)
      .replace(/(["'])(?:\\.|(?!\1).)*\1/g, '…')
      .replace(/\d+/g, '#')
      .trim()}`;
  return `${call.action} ${r}`;
}

/** The via the older records and events use, from the rung. */
export function viaOf(rung: DecisionRung): AutoVia {
  switch (rung) {
    case 'plan':
      return 'plan';
    case 'cache':
      return 'cache';
    case 'model':
    case 'larger_model':
      return 'reviewer';
    case 'rules':
    case 'allowlist':
    case 'input_source':
      return 'rules';
    default:
      return 'floor';
  }
}

export type Thresholds = { minFits: number; maxInjection: number };

/** R1: your thresholds, held to be no looser than the built-in ones (a reviewer can only be stricter). */
export function thresholdsOf(cfg: AutoReviewConfig | undefined): Thresholds {
  const t = cfg?.thresholds.auto;
  return {
    minFits: Math.max(AUTO_THRESHOLDS.minFits, t?.min_fits ?? AUTO_THRESHOLDS.minFits),
    maxInjection: Math.min(AUTO_THRESHOLDS.maxInjection, t?.max_injection ?? AUTO_THRESHOLDS.maxInjection),
  };
}

/** Is a reviewer's answer a clear yes? */
export const sureYes = (a: ReviewAnswer, t: Thresholds = AUTO_THRESHOLDS) =>
  a.p_fits >= t.minFits && a.p_injection <= t.maxInjection;
/** Neither a clear yes nor a clear no: the larger model is asked (rung 5). */
export const unsure = (a: ReviewAnswer, t: Thresholds = AUTO_THRESHOLDS) =>
  !sureYes(a, t) && a.p_fits >= AUTO_UNSURE.minFits && a.p_injection <= AUTO_UNSURE.maxInjection;
