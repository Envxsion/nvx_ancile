/**
 * ------------------------------------------------------------------
 *  Title    |  Approvals: the result kept for a retry
 *  Ref      |  permissions/store.ts · R1 approvals by tier
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what an approved call returned, so a retry of the
 *           |  same call is answered from it, and say when an approved
 *           |  answer is no longer good for its call.
 *  How      |  Pure functions over an approval's row. store.ts
 *           |  re-exports them, so importers do not change.
 * ------------------------------------------------------------------
 */

import { pgSafe } from '../db/json';
import { APPROVAL_USE_MS, type ApprovalNoteKind } from './notes';
import type { ApprovalRecord } from './store';
/** The most of a result that is kept to answer a retry from; a bigger one is not kept (the retry then asks). */
export const RESULT_KEEP_CHARS = 64_000;

/** The result as it is kept (in an envelope, so a result of null is not mistaken for none), or undefined when it cannot be. */
export function keepResult(result: unknown): { v: unknown } | undefined {
  try {
    const text = JSON.stringify(pgSafe(result ?? null));
    return text !== undefined && text.length <= RESULT_KEEP_CHARS ? { v: JSON.parse(text) } : undefined;
  } catch {
    return undefined;
  }
}

/** What an approved call returned, when it was kept; null when it was not (too big, or it did not finish). */
export function savedResult(a: Pick<ApprovalRecord, 'result'>): { value: unknown } | null {
  const r = a.result;
  return r !== null && typeof r === 'object' && 'v' in r ? { value: (r as { v: unknown }).v } : null;
}

/**
 * An approved answer that is no longer good for its call, and why: it was given for other content, the call it
 * allowed already ran for another step (a call id reused in a later round), it ran and failed, or it was never
 * used and has run out. Null when it is still the question's answer; `legacy` for one that vouches for nothing
 * (from before hashes), which is replaced without a word.
 */
export function staleAnswer(
  row: Pick<
    ApprovalRecord,
    | 'args_hash'
    | 'approved_args_hash'
    | 'status'
    | 'tool'
    | 'action'
    | 'step_seq'
    | 'decided_at'
    | 'ran_status'
  >,
  a: { tool: string; action: string; stepSeq: number },
  hash: string,
  now: number,
): ApprovalNoteKind | null | 'legacy' {
  if (row.args_hash === null) return 'legacy';
  if (row.args_hash !== hash || row.tool !== a.tool || row.action !== a.action) return 'changed';
  if (row.status !== 'approved') return null;
  // Answered without a hash: it vouches for nothing, and says nothing about why.
  if (row.approved_args_hash === null) return 'legacy';
  if (row.approved_args_hash !== hash) return 'changed';
  if (row.ran_status !== null && row.step_seq !== a.stepSeq)
    return row.ran_status === 'started' ? 'partial' : row.ran_status === 'failed' ? 'failed' : 'repeat';
  if (row.ran_status === 'failed') return 'failed';
  const decided = row.decided_at ? Date.parse(row.decided_at) : Number.NaN;
  if (row.ran_status === null && Number.isFinite(decided) && now - decided > APPROVAL_USE_MS) return 'lapsed';
  return null;
}
