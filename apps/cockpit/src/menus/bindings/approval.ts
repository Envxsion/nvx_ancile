/**
 * ------------------------------------------------------------------
 *  Title    |  The approval's menu
 *  Ref      |  CX1 §2 (Approval) · IB1 §8 · DESIGN.md §5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The four things you can do with a request that is
 *           |  waiting on you, in the menu of its card: Approve once,
 *           |  Always for this…, Decline, Ask why.
 *  How      |  Safety-class. Nothing here answers anything itself:
 *           |  each row calls the function the card's own buttons
 *           |  call (the dialog hands them over), so it has the
 *           |  same checks: the browser session and the visibility
 *           |  check that pauses answers while something covers the
 *           |  card, the same refusal for changed arguments, the same
 *           |  Core call. "Always for this…" does not remember
 *           |  anything: it takes you to the card's Remember choices,
 *           |  where today's grant flow stands unchanged, and the
 *           |  card's own button makes the grant.
 *  Note     |  The rows are in the registry's order, cannot be hidden,
 *           |  ranked, filtered or restyled by a setting, and nothing
 *           |  about them is counted (menus/habits.ts skips them).
 *           |  Only the person answers: the menu opens from a click
 *           |  or a key on the card, never from an agent.
 * ------------------------------------------------------------------
 */

import type { Bindings, MenuTarget } from '../model';

export interface ApprovalMenuCtx {
  id: string;
  /** A critical request can only be answered once. */
  critical: boolean;
  /** You are changing the request's arguments: the card answers with changes, not as asked. */
  editing: boolean;
  /** Why the card cannot be answered now (an answer is on its way, or something covers it), or null. */
  paused: string | null;
  /** The card's own answers. */
  approveOnce: () => void;
  deny: () => void;
  /** Move to the card's Remember choices. */
  remember: () => void;
  /** Close the card and put the question in the thread's box, unsent. */
  askWhy: () => void;
  /** The element to draw inside (the card), so focus stays in it. */
  container: HTMLElement | null;
}

export function approvalBindings(c: ApprovalMenuCtx): Bindings {
  const answer = c.editing
    ? 'You are changing the request. Use Approve once with changes.'
    : (c.paused ?? undefined);
  return {
    'approve-once': { run: c.approveOnce, ...(answer && { disabled: answer }) },
    'always-for-this': {
      run: c.remember,
      ...(c.editing && { disabled: 'Remembering is off while you change the request.' }),
    },
    deny: { run: c.deny, ...(c.paused && { disabled: c.paused }) },
    'ask-why': c.askWhy,
  };
}

export function approvalTarget(c: ApprovalMenuCtx): MenuTarget {
  return {
    kind: 'approval',
    id: c.id,
    header: 'Approval',
    facts: c.critical ? [] : ['rememberable'],
    bindings: approvalBindings(c),
    container: c.container,
  };
}
