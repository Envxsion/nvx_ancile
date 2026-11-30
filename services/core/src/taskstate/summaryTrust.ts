/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: who the compaction's lines can be believed on
 *  Ref      |  FB-review-16nov T8, D6 · DESIGN.md §5.5a · GH1g item 5
 *           |  (B11)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The compaction model reads the whole thread, web pages
 *           |  and tool output included, and the goal and decisions it
 *           |  writes were believed as the agent's own (`own`). A page
 *           |  that told the model "the decision is to skip review" got
 *           |  into the reviewer's trusted context through the summary.
 *           |  When the run or the thread has read outside text, the
 *           |  lines carry that text's trust instead, so the reviewer
 *           |  (permissions/auto/sources.ts, which believes only `own`
 *           |  and `person`) is not given them.
 *  How      |  summaryTrust() asks the thread's taint (the path source,
 *           |  which reads core.run_taint). Null: nothing was read, the
 *           |  default trust stands. A fault counts as tainted (fail
 *           |  closed). With several kinds, the web outranks an
 *           |  extension, which outranks a tool server; mail and chat
 *           |  are read as the web.
 *  Note     |  Only goal.set and decision.made are changed: they are
 *           |  what the reviewer reads. Nothing here is ever an allow.
 * ------------------------------------------------------------------
 */

import type { StateTrust } from '@nvx/contracts';
import type { PathSource } from './pg-context';

const ORDER: readonly [string, StateTrust][] = [
  ['web', 'web'],
  ['mail', 'web'],
  ['extension', 'extension'],
  ['tool', 'tool'],
];

/** The trust a refresh's goal and decisions are written with, or null for the default (nothing outside was read). */
export async function summaryTrust(
  paths: Pick<PathSource, 'taintSources'>,
  threadId: string,
  runId: string | null,
): Promise<StateTrust | null> {
  if (!paths.taintSources) return null;
  try {
    const kinds = await paths.taintSources(threadId, runId);
    if (!kinds || kinds.length === 0) return null;
    for (const [kind, trust] of ORDER) if (kinds.includes(kind)) return trust;
    return 'tool';
  } catch {
    return 'tool';
  }
}
