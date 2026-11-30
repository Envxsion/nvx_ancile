/**
 * ------------------------------------------------------------------
 *  Title    |  A notebook with a run going
 *  Ref      |  CX1 §1 (undo-first) · CX1b (spec CX1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Deleting a notebook is Undo-first, with no question,
 *           |  except when a thread in it is answering: it says so,
 *           |  and offers to stop the run first. Nothing is ever
 *           |  deleted under a live run.
 *  How      |  Shown by the notebook page when Core lists runs still
 *           |  going in its threads (GET /notebooks/:id/live-runs).
 *           |  "Stop and delete" stops each run, then deletes with
 *           |  Undo as usual. "Keep working" closes it and changes
 *           |  nothing. Core refuses the delete under a live run
 *           |  as well (409 notebook.delete_blocked).
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import type { NotebookLiveRuns } from '@nvx/contracts';
import { useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { Icon } from '../ui/Icon';

export function StopRunsDialog({
  title,
  runs,
  stop,
  onClose,
  onStopped,
}: {
  /** The notebook's name. */
  title: string;
  runs: NotebookLiveRuns['items'];
  /** Stop them; resolves true when every one stopped. */
  stop: () => Promise<boolean>;
  onClose: () => void;
  /** Every run stopped: go on and delete. */
  onStopped: () => void;
}) {
  useLayer(true);
  const [busy, setBusy] = useState(false);
  const names = [...new Set(runs.map((r) => r.title))];
  return (
    <Dialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="nbk-stop" aria-describedby="nbk-stop-desc">
          <Dialog.Title>
            {names.length === 1
              ? 'A thread in this notebook is answering'
              : 'Threads in this notebook are answering'}
          </Dialog.Title>
          <div id="nbk-stop-desc" className="ap-dialog__lede">
            <p>
              {names.slice(0, 3).join(', ')}
              {names.length > 3 ? ` and ${names.length - 3} more` : ''} {names.length === 1 ? 'is' : 'are'}{' '}
              still writing. Stop {names.length === 1 ? 'it' : 'them'} to delete {title}. What was written so
              far stays in the {names.length === 1 ? 'thread' : 'threads'}.
            </p>
          </div>
          <div className="ap-dialog__actions">
            <Button type="button" disabled={busy} onClick={onClose}>
              Keep working
            </Button>
            <Button
              type="button"
              variant="danger"
              data-busy={busy || undefined}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const ok = await stop();
                setBusy(false);
                if (ok) onStopped();
              }}
            >
              <Icon name="stop" size={14} />
              Stop and delete
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
