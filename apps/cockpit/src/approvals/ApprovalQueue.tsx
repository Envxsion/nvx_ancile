/**
 * ------------------------------------------------------------------
 *  Title    |  The other requests waiting (the approval card's queue)
 *  Ref      |  DESIGN.md §5.5 (batching) · QU1 (folded on the card)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When more than one request waits in the thread, list
 *           |  the others: each can be opened, or approved or declined
 *           |  once in place, or all at once.
 *  How      |  Drawn inside the card's fold for the others (the
 *           |  header badge already says how many are waiting). A
 *           |  critical request is only ever opened, never answered
 *           |  from here, and never approved in bulk.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { PendingApproval } from '../lib/types';
import { patternCovers } from './patterns';

const shortTarget = (a: PendingApproval) => {
  const r = a.resource.replace(/^(web:search\/|http:https?:\/\/|fs:|shell:|mcp:)/, '');
  return r.length > 60 ? `${r.slice(0, 59)}…` : r;
};

export function ApprovalQueue({
  others,
  waitingCount,
  approvable,
  blocked,
  editing,
  remembering,
  pattern,
  onOpen,
  onOne,
  onAll,
}: {
  others: PendingApproval[];
  waitingCount: number;
  /** How many of the waiting requests can be approved in bulk (not critical). */
  approvable: number;
  blocked: boolean;
  editing: boolean;
  remembering: boolean;
  pattern: string;
  onOpen: (id: string) => void;
  onOne: (id: string, decision: 'approve' | 'deny') => void;
  onAll: (decision: 'approve' | 'deny') => void;
}) {
  return (
    <section className="approval__queue" aria-label="Other requests waiting">
      <ul>
        {others.map((o) => (
          <li key={o.id} data-tier={o.tier}>
            <button
              type="button"
              className="approval__queue-open"
              onClick={() => onOpen(o.id)}
              title="Open this request"
            >
              <span className="approval__queue-tool">{o.tool}</span>
              <span data-num className="approval__queue-target">
                {shortTarget(o)}
              </span>
              {remembering && patternCovers(pattern, o) ? (
                <span className="approval__queue-match">Covered by your answer</span>
              ) : null}
            </button>
            {o.tier === 'critical' ? (
              <span className="approval__queue-note">Critical: open it to answer</span>
            ) : (
              <span className="approval__queue-acts">
                <Button type="button" variant="link" disabled={blocked} onClick={() => onOne(o.id, 'deny')}>
                  Decline
                </Button>
                <Button
                  type="button"
                  variant="link"
                  disabled={blocked}
                  onClick={() => onOne(o.id, 'approve')}
                >
                  Approve once
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {!editing ? (
        <div className="approval__queue-all">
          <Button type="button" size="sm" disabled={blocked} onClick={() => onAll('deny')}>
            Decline all {waitingCount}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={blocked || approvable === 0}
            onClick={() => onAll('approve')}
            title={
              remembering
                ? 'Remembers your answer on this request first, then approves the rest once'
                : 'Approves each of them once'
            }
          >
            Approve all {approvable}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
