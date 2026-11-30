/**
 * ------------------------------------------------------------------
 *  Title    |  A request that waits in the thread
 *  Ref      |  QU1 · 30 Nov reviews (look and feel 5, fit and load 4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While a run is paused on a request, the thread says it
 *           |  once, where the person is reading: the approval card's
 *           |  own sentence ("The agent wants to write to a.md.") with
 *           |  Decline and Approve once beside it. Before this the
 *           |  thread led with the call's escaped JSON, said "waiting"
 *           |  five times around one button, and made the person open a
 *           |  dialog that hid the thread to answer.
 *  How      |  The sentence is the card's (PendingApproval.reason, from
 *           |  toPendingApproval), the answers are AnswerOnce (the same
 *           |  component the agents board uses) and the raw call sits
 *           |  behind "Show the call", drawn by the same pieces as the
 *           |  card (ApprovalCall). "Review the request" opens the full
 *           |  card, where a request can be remembered, changed or read
 *           |  in full; with several waiting it says how many.
 *           |  A critical request, or one with a need-to-know choice,
 *           |  is answered only in the card (a held key, a trim to
 *           |  choose), so here it is the sentence and one button that
 *           |  opens it.
 *  Note     |  The sentence is read from the pending list; until that
 *           |  arrives the card says only that the agent needs the
 *           |  person's approval. The dialog's keys (A, D) belong to
 *           |  the open card and are not bound here.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useRef, useState } from 'react';
import { useApprovals } from '../lib/data';
import { useUi } from '../state/ui';
import { AnswerOnce } from './AnswerOnce';
import { CallFacts, CallPreview } from './ApprovalCall';
import { Fold } from './ApprovalFold';
import { reviewRequests, SHOW_THE_CALL } from './words';

export function InlineApproval({
  approvalId,
  count,
}: {
  /** The request this thread's run waits on now (the latest still open). */
  approvalId: string | null;
  /** How many requests wait in this answer; more than one adds the count to the card's button. */
  count: number;
}) {
  const approval = (useApprovals().data ?? []).find((a) => a.id === approvalId);
  const setApproval = useUi((s) => s.setApproval);
  const request = useRef<HTMLDivElement>(null);
  const [callOpen, setCallOpen] = useState(false);
  // A request answered here is plain: one the card would answer with Approve once or Decline and nothing else.
  const plain = !!approvalId && !!approval && approval.tier !== 'critical' && !approval.needToKnow;
  return (
    <div
      className="approval-inline"
      ref={request}
      role="group"
      aria-label="A request for your approval"
      data-tier={approval?.tier}
    >
      <p className="approval-inline__ask">{approval?.reason ?? 'The agent needs your approval to go on.'}</p>
      {approval?.note ? <p className="approval__note">{approval.note}</p> : null}
      <div className="approval-inline__acts">
        {plain ? <AnswerOnce approvalId={approvalId} request={request} /> : null}
        <Button
          type="button"
          size="sm"
          variant={plain ? 'link' : 'primary'}
          onClick={() => setApproval(true, approvalId)}
        >
          {reviewRequests(count)}
        </Button>
      </div>
      {approval ? (
        <Fold label={SHOW_THE_CALL} open={callOpen} onToggle={() => setCallOpen((x) => !x)}>
          <CallFacts approval={approval} />
          <CallPreview approval={approval} />
        </Fold>
      ) : null}
    </div>
  );
}
