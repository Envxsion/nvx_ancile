/**
 * ------------------------------------------------------------------
 *  Title    |  The queued message, above the composer
 *  Ref      |  ROADMAP.md CH7 · thread/queue.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Shows the message that waits behind a running answer,
 *           |  what it waits for, and the three things you can do:
 *           |  let it wait, stop the answer and send it now, or take
 *           |  it back. With Pro, a waiting message may be offered to
 *           |  the running answer as a note (thread/SteerSlot.tsx).
 *  How      |  Same line as Claude Code's queue (claudecode/LiveBar):
 *           |  "Queued", the words, "Sends when this turn ends". A
 *           |  message that will not send by itself (the answer ended
 *           |  in an error, or you moved to another branch) says why
 *           |  and offers Send now. Esc in the composer removes it;
 *           |  Remove puts its words back into the composer.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { Icon } from '../ui/Icon';
import { HELD_WORDS, useQueue } from './queue';
import { SteerSlot } from './SteerSlot';
import { RANK } from './track';
import { TrackItem } from './trackStore';
import '../styles/cclive.css';

export function ModelQueue({
  threadId,
  busy,
  onSendNow,
  onRemove,
}: {
  threadId: string;
  /** An answer is still being written. */
  busy: boolean;
  onSendNow: () => void;
  onRemove: () => void;
}) {
  const q = useQueue((s) => s.byThread[threadId]);
  if (!q) return <TrackItem id="model-queue" n={null} />;
  const held = q.state === 'held';
  const body = (
    <div
      className="hint-line cc-queued"
      data-failed={held || undefined}
      role={held ? 'alert' : 'status'}
      aria-live={held ? 'assertive' : 'polite'}
    >
      <Icon name={held ? 'warn' : 'clock'} size={12} className="hint-line__icon" />
      <span className="hint-line__text">
        <strong>Queued</strong> {q.text}
      </span>
      {held && q.why ? (
        <span className="mute cc-queued__when">{HELD_WORDS[q.why]}</span>
      ) : (
        <SteerSlot threadId={threadId} q={q} busy={busy} />
      )}
      {held || busy ? (
        <Button type="button" variant="link" onClick={onSendNow}>
          {held ? (q.why === 'branch' ? 'Send here' : 'Send now') : 'Stop and send now'}
        </Button>
      ) : null}
      <IconButton
        type="button"
        size="xs"
        className="hint-line__close"
        label="Remove the queued message"
        onClick={onRemove}
      >
        <Icon name="close" size={11} />
      </IconButton>
    </div>
  );
  // A message waiting its turn is yours and safe: a pill. One that will not go by itself holds the send key
  // (the composer allows one queued message) until you send it or take it back: a blocker.
  return (
    <TrackItem
      id="model-queue"
      n={{
        tier: held ? 'blocker' : 'pill',
        rank: held ? RANK.queueHeld : RANK.queued,
        icon: held ? 'warn' : 'clock',
        label: held ? 'A queued message did not send' : 'Message queued',
        tone: held ? 'warn' : 'calm',
        body,
      }}
    />
  );
}
