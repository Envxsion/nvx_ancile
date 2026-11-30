/**
 * ------------------------------------------------------------------
 *  Title    |  The count of messages waiting on a thread
 *  Ref      |  AM1 · design note: agent mail ("a count on the thread's sidebar card")
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A small inbox mark with a number on a thread's sidebar
 *           |  row while messages from other threads wait for its next
 *           |  turn, and nothing at all otherwise (QU1).
 *  How      |  Every row reads the one shared request
 *           |  (api.useWaitingCount) and takes only its own number, so
 *           |  a change redraws only the rows whose count changed.
 * ------------------------------------------------------------------
 */

import { Icon } from '../ui/Icon';
import { useWaitingCount } from './api';
import '../styles/mail.css';

export function MailCount({ threadId }: { threadId: string }) {
  const n = useWaitingCount(threadId);
  if (!n) return null;
  const words = n === 1 ? '1 message waiting for its next turn' : `${n} messages waiting for its next turn`;
  return (
    <span className="rail__meta rail__mail" title={words} role="img" aria-label={words}>
      <Icon name="inbox" size={12} />
      <span data-num>{n}</span>
    </span>
  );
}
