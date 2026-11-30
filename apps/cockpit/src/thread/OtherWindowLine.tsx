/**
 * ------------------------------------------------------------------
 *  Title    |  "Also open in another window"
 *  Ref      |  ROADMAP W1 · lib/windows.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the person, quietly, that this thread is showing in
 *           |  another window as well, so a message sent from either
 *           |  is no surprise in the other.
 *  How      |  A pill on the composer's track (thread/ComposerTrack.tsx)
 *           |  while another window shows the same thread; its popover
 *           |  holds the 12 px line. The track announces it politely
 *           |  when it arrives. Outside a track the line is drawn where
 *           |  it is mounted, in a polite region of its own.
 *  Note     |  It says nothing else and offers no button: both windows
 *           |  are fully live, and each keeps its own draft.
 * ------------------------------------------------------------------
 */

import { useOpenElsewhere } from '../lib/windows';
import { RANK } from './track';
import { TrackItem } from './trackStore';

export function OtherWindowLine({ threadId }: { threadId: string }) {
  const elsewhere = useOpenElsewhere(threadId);
  return (
    <TrackItem
      id="other-window"
      n={
        elsewhere
          ? {
              tier: 'pill',
              rank: RANK.elsewhere,
              icon: 'thread',
              label: 'Open in another window',
              tone: 'calm',
              body: (
                <div role="status" aria-live="polite">
                  <p className="thread__also">Also open in another window</p>
                  <p className="thread__also">A message sent from either window shows in both.</p>
                </div>
              ),
            }
          : null
      }
    />
  );
}
