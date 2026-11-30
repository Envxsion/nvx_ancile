/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything (status bar)
 *  Ref      |  ROADMAP.md RL1 section 6 · QU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One button beside the running count that stops all the
 *           |  work, and says what it did. Also the way back for held
 *           |  automations.
 *  How      |  The segment shows only while something runs, or while
 *           |  your automations are held, or while the popover is open
 *           |  (Ctrl+K opens it). The popover body is `StopBody`, loaded
 *           |  when first opened so the entry bundle does not grow by it.
 *  Note     |  Counts only; no title of a thread or notebook, so a
 *           |  private notebook is never named. GPU nodes are listed
 *           |  with a link to their own stop.
 * ------------------------------------------------------------------
 */

import { Popover, segmentClass } from '@nvx/aperture';
import { lazy, Suspense } from 'react';
import { Icon } from '../ui/Icon';
import { useActivityPanel } from './api';
import { useStopAllPreview, useStopAllUi } from './stopAll';
import '../styles/activity.css';

const StopBody = lazy(() => import('./StopBody'));

export function StopEverythingSegment() {
  const running = useActivityPanel((s) => s.running);
  const open = useStopAllUi((s) => s.open);
  const setOpen = useStopAllUi((s) => s.setOpen);
  // Asked once at start and when the answer changes; this is how a held state survives a refresh.
  const preview = useStopAllPreview(true);
  const held = preview.data?.automations_held ?? false;
  if (running <= 0 && !held && !open) return null;
  const label = running > 0 ? 'Stop everything' : 'Automations held';
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={segmentClass({}, 'stop-seg')}
          title={label}
          aria-label={
            running > 0 ? 'Stop everything. Show what will stop' : 'Automations are held. Show how to resume'
          }
          data-held={held && running <= 0 ? 'true' : undefined}
        >
          <Icon name="stop" size={12} />
          <span className="stop-seg__label">{label}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="stop-pop" side="top" align="end" sideOffset={8} collisionPadding={12}>
          <Suspense fallback={<p className="mute">Looking at what is running.</p>}>
            <StopBody onDone={() => setOpen(false)} />
          </Suspense>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
