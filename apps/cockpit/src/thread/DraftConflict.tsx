/**
 * ------------------------------------------------------------------
 *  Title    |  Two copies of a draft
 *  Ref      |  0.2.0 row DR1 · lib/draftSync.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  After a crash the draft on this device and the one in
 *           |  Core can differ; two windows can edit one draft. Say
 *           |  so in one line above the box and let you choose. Only
 *           |  drawn when there is something to choose.
 *  How      |  `diverged`: Keep this device's, Keep the other, Keep
 *           |  both. `window`: another window wrote a newer text, it
 *           |  is shown, and yours is kept as a copy: Restore my
 *           |  text, or Dismiss.
 *  Note     |  Never sends anything. Buttons are Aperture's.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import '../styles/recovered.css';

export type DraftConflictKind = 'diverged' | 'window';

export function DraftConflict({
  kind,
  onKeepMine,
  onKeepOther,
  onKeepBoth,
  onDismiss,
}: {
  kind: DraftConflictKind;
  onKeepMine: () => void;
  onKeepOther?: () => void;
  onKeepBoth?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div className="draft-conflict" role="status" data-kind={kind}>
      <span className="draft-conflict__text">
        {kind === 'diverged'
          ? 'There are two copies of this draft: one on this device, one saved before NVX Ancile stopped.'
          : 'Another window changed this draft. Showing its newer text; yours is kept as a copy.'}
      </span>
      {kind === 'diverged' ? (
        <>
          <Button type="button" size="sm" onClick={onKeepMine}>
            Keep this device&apos;s
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={onKeepOther}>
            Keep the other
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={onKeepBoth}>
            Keep both
          </Button>
        </>
      ) : (
        <>
          <Button type="button" size="sm" onClick={onKeepMine}>
            Restore my text
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={onDismiss}>
            Dismiss
          </Button>
        </>
      )}
    </div>
  );
}
