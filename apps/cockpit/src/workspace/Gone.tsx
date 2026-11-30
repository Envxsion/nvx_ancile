/**
 * ------------------------------------------------------------------
 *  Title    |  A pane whose content was deleted
 *  Ref      |  WS4 (restoring a layout after a pane's content is deleted)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A thread pane whose thread is gone says so plainly and
 *           |  offers the two ways on: restore it from Recently
 *           |  deleted (an undo of the delete), or close the pane.
 *  How      |  The pane stays where it is, so the rest of the layout
 *           |  does not move under you. Restore goes through the
 *           |  Trash's own restore (lib/trash), which has its own
 *           |  notice; Close takes the pane out with Undo.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { restoreThreads } from '../lib/trash';
import { change } from './store';
import { close } from './tree';

export function DeletedThread({ id }: { id: string }) {
  const surface = `thread:${id}`;
  return (
    <div className="ws-gone" role="status">
      <p className="ws-gone__title">This thread was deleted.</p>
      <p className="ws-gone__body">Restore it from Recently deleted, or close this pane.</p>
      <div className="ws-gone__actions">
        <Button
          type="button"
          onClick={() => void Promise.resolve(restoreThreads([id])).catch(() => undefined)}
        >
          Restore
        </Button>
        <Button
          type="button"
          variant="quiet"
          onClick={() => change((l) => close(l, surface), { say: 'Pane closed' })}
        >
          Close pane
        </Button>
      </div>
    </div>
  );
}
