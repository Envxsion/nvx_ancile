/**
 * ------------------------------------------------------------------
 *  Title    |  "This thread's context will be sent to Claude Code"
 *  Ref      |  docs/engines.md (Claude Code)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One quiet line above the composer when a turn sends
 *           |  some of the thread to Claude Code. Not a modal, not a
 *           |  toast: it says what happened and steps aside.
 *  How      |  Reads engines/notice.ts; the close button dismisses it
 *           |  until the next turn that shares context.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { RANK } from '../thread/track';
import { TrackItem } from '../thread/trackStore';
import { Icon } from '../ui/Icon';
import { useContextNotices } from './notice';

export function ContextNotice({ threadId }: { threadId: string }) {
  const notice = useContextNotices((s) => s.byThread[threadId]);
  const dismiss = useContextNotices((s) => s.dismiss);
  const body = notice ? (
    <div className="hint-line ctx-notice" role="status">
      <Icon name="link" size={12} className="hint-line__icon" />
      <span className="hint-line__text">{notice.text}</span>
      <IconButton
        type="button"
        size="xs"
        className="hint-line__close"
        label="Dismiss this notice"
        onClick={() => dismiss(threadId)}
      >
        <Icon name="close" size={11} />
      </IconButton>
    </div>
  ) : null;
  // Said once, then it steps aside: a pill.
  return (
    <TrackItem
      id="shared-context"
      n={
        body && notice
          ? {
              tier: 'pill',
              rank: RANK.shared,
              icon: 'link',
              label: 'Context sent to Claude Code',
              tone: 'calm',
              body,
            }
          : null
      }
    />
  );
}
