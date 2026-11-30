/**
 * ------------------------------------------------------------------
 *  Title    |  Decline and Approve once, where a request is shown
 *  Ref      |  QU1 · docs/permissions.md · app/protected.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The two answers to one waiting request, for any place
 *           |  that shows the request without opening the approval
 *           |  card: a card on the agents board, the thread where the
 *           |  run is paused. One component, so both say the same
 *           |  words, answer through the same route and are held to
 *           |  the same protection.
 *  How      |  Approve once and Decline go to POST /approvals/:id with
 *           |  scope "once": never a remembered grant, never a pattern,
 *           |  exactly as the card's own buttons do for "just this
 *           |  once". Core decides again on the real call. The request
 *           |  is shown in the protected way (custom CSS off, answers
 *           |  paused while something covers it), judged as a whole:
 *           |  `request` is the card or message that holds the
 *           |  sentence and these buttons, not only their row. The
 *           |  buttons carry data-protected-action, so a cover, a
 *           |  transparent cover or the other button moved over one is
 *           |  found. The request scrolls, so one scrolled out of view
 *           |  is not judged (app/protected.ts, scrolls).
 *  Note     |  Draws a fragment: the caller's own row lays it out. A
 *           |  critical request, or one a rule paused, is never
 *           |  answered here; its caller opens the approval card.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { type RefObject, useState } from 'react';
import { useProtect, useVisibilityCheck } from '../app/protected';
import { ApiCallError, api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { APPROVE_ONCE, COVERED_WORDS, DECLINE } from './words';

const errorText = (error: unknown) =>
  error instanceof ApiCallError
    ? { title: error.body.error.title, body: error.body.error.hint }
    : { title: 'That answer did not go through', body: 'Check that NVX Ancile is running, then try again.' };

export function AnswerOnce({
  approvalId,
  request,
  onAnswered,
}: {
  approvalId: string;
  /** The whole request as it is drawn (its sentence and these buttons): what the visibility check measures. */
  request: RefObject<HTMLElement | null>;
  /** After Core took the answer, for the caller's own lists. */
  onAnswered?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  useProtect(true);
  const visible = useVisibilityCheck(request, true, { scrolls: true });
  const decide = async (decision: 'approve' | 'deny') => {
    setBusy(true);
    try {
      await api.post(`/approvals/${approvalId}`, { decision, scope: 'once' });
      void queryClient.invalidateQueries({ queryKey: keys.approvals });
      onAnswered?.();
    } catch (error) {
      notify({ level: 'error', ...errorText(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={busy || !visible}
        data-protected-action
        onClick={() => void decide('deny')}
      >
        {DECLINE}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="primary"
        disabled={busy || !visible}
        data-protected-action
        onClick={() => void decide('approve')}
      >
        {APPROVE_ONCE}
      </Button>
      {visible ? null : (
        <p className="approval__hidden" role="alert">
          {COVERED_WORDS}
        </p>
      )}
    </>
  );
}
