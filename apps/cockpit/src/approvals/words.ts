/**
 * ------------------------------------------------------------------
 *  Title    |  The words of an approval, said one way
 *  Ref      |  QU1 · DESIGN.md §5 · 30 Nov reviews (look and feel, fit and load)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every place a person answers a request from an agent
 *           |  says Decline and Approve once: the approval card, the
 *           |  agents board, the thread where a request waits, the
 *           |  terminal's question, an Auto plan's cards and the card's
 *           |  menu. The board said "Allow once" and "Deny" while the
 *           |  card said "Approve once" and "Decline", and a person
 *           |  could not tell they were the same answer.
 *  How      |  Plain constants and two small functions, imported where
 *           |  a button or a line is drawn, so a change is made once.
 *  Note     |  Permission rules keep their own word: a grant allows or
 *           |  denies. This file is for the answer to one request.
 * ------------------------------------------------------------------
 */

/** The answer that lets this one request run, and is never remembered. */
export const APPROVE_ONCE = 'Approve once';

/** The answer that refuses this request. */
export const DECLINE = 'Decline';

/** The fold that holds the raw call: its tool, its action, what it is on and its arguments. */
export const SHOW_THE_CALL = 'Show the call';

/** Opens the full card, where a request can be remembered, changed or read in full. */
export const REVIEW_THE_REQUEST = 'Review the request';

/** "Review the request", or "Review 3 requests" when more than one waits in the thread. */
export const reviewRequests = (count: number): string =>
  count > 1 ? `Review ${count} requests` : REVIEW_THE_REQUEST;

/** Said when something draws over a request, and its answers pause until it is gone. */
export const COVERED_WORDS =
  'Something is covering this request, so its answers are paused. Close what is on top of it.';
