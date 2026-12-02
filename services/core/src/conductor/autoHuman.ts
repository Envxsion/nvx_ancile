/**
 * ------------------------------------------------------------------
 *  Title    |  A flow's Human node in the Auto tier
 *  Ref      |  plan row AZ1 · docs/specs/0.2.0/AZ1-map.md (C1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A Human node puts a question to the person and waits.
 *           |  In Auto nothing waits for a click, so the node is given
 *           |  the safe answer at once and the flow goes on.
 *  How      |  `settleHumanNode` returns the answer the flow takes, or
 *           |  null when the node should ask as before (any other
 *           |  tier, or no tier known). The decision log keeps that
 *           |  Auto answered, for the morning summary: never the
 *           |  question's words, which can hold the person's text.
 *  Note     |  The answer says what to do: take the safest option, do
 *           |  nothing that cannot be undone, and say what was assumed.
 * ------------------------------------------------------------------
 */

import type { PermissionStore } from '../permissions/store';

export const AUTO_HUMAN_ANSWER =
  'No answer: this notebook is set to Auto, so nobody was asked. Take the safest option, do not do anything that cannot be undone, and say in your answer what you assumed.';

export interface HumanNodeDeps {
  /** Is this thread in the Auto tier? Absent: no tier is known and the node asks. */
  inAutoTier?: (s: { threadId: string; notebookId: string | null }) => Promise<boolean>;
  permissions: Pick<PermissionStore, 'recordDecision'>;
  userId: string;
}

export async function settleHumanNode(
  d: HumanNodeDeps,
  at: {
    threadId: string;
    notebookId: string | null;
    runId: string;
    traceId: string;
    principal: string;
    /** The step's stated default (the Human node's `auto_default`): what it takes, and says so. */
    autoDefault?: string;
  },
): Promise<{ status: 'done'; value: string } | null> {
  const auto = await d.inAutoTier?.({ threadId: at.threadId, notebookId: at.notebookId }).catch(() => false);
  if (!auto) return null;
  const def = at.autoDefault?.trim() || '';
  await d.permissions
    .recordDecision({
      userId: d.userId,
      principal: at.principal,
      action: 'flow.ask',
      resource: 'flow:human-node',
      tier: 'gated',
      outcome: 'denied',
      rung: 'policy',
      az: 'declined',
      note: def
        ? `A flow step asked you a question. Auto did not wait: it took the step's own default, "${def.slice(0, 120)}", and carried on`
        : 'A flow step asked you a question. Auto did not wait: it took the safest answer and carried on',
      runId: at.runId,
      traceId: at.traceId,
    })
    .catch(() => undefined);
  // The default is the answer, as the person would have typed it, so the next step reads what the flow was built to read.
  return { status: 'done', value: def || AUTO_HUMAN_ANSWER };
}
