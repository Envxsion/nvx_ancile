/**
 * ------------------------------------------------------------------
 *  Title    |  The raw call of a request, as the approval card shows it
 *  Ref      |  QU1 · DESIGN.md §13 (quiet by default)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Behind "Show the call": the tool, the action, what it is
 *           |  on, and the arguments in the lines a person reads (not
 *           |  escaped JSON). The approval card and the thread where a
 *           |  request waits both draw it from here, so they cannot
 *           |  drift apart.
 *  How      |  Two plain pieces. The card puts its own row (the thread
 *           |  it belongs to, a link that closes the card) first, and
 *           |  swaps the arguments for an editor while they are being
 *           |  changed; the thread has neither.
 *  Note     |  Read only. Nothing here answers the request.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import type { PendingApproval } from '../lib/types';

/** What the call is: tool, action and target, one fact to a line. */
export function CallFacts({
  approval,
  first,
}: {
  approval: PendingApproval;
  /** Facts the caller adds before these (the card names the thread). */
  first?: ReactNode;
}) {
  return (
    <dl className="approval__facts">
      {first}
      <dt>Tool</dt>
      <dd data-num>{approval.tool}</dd>
      <dt>Action</dt>
      <dd data-num>{approval.action}</dd>
      <dt>On</dt>
      <dd data-num className="approval__resource">
        {approval.resource}
      </dd>
    </dl>
  );
}

/** The arguments the agent sent, one field to a line. */
export function CallPreview({ approval }: { approval: PendingApproval }) {
  return <pre className="approval__preview">{approval.argsPreview}</pre>;
}
