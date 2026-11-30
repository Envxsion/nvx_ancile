/**
 * ------------------------------------------------------------------
 *  Title    |  Delete a notebook from the sidebar
 *  Ref      |  CX1b (spec CX1b) · PW1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The sidebar row's Delete notebook: the same Undo-first
 *           |  flow as the notebook page, so a run going in the
 *           |  notebook is asked about before anything is held.
 *  How      |  Mounted by the row when the person chooses Delete. It
 *           |  runs startNotebookDelete once; with a run going it
 *           |  shows StopRunsDialog, and "Stop and delete" stops the
 *           |  runs, then deletes with Undo. `onClose` says it is
 *           |  over; `leave` is called when the notebook was held
 *           |  (the row leaves the page if it was the one open).
 *  Note     |  Loaded on use: none of this is in the first download.
 * ------------------------------------------------------------------
 */

import type { NotebookLiveRuns } from '@nvx/contracts';
import { useEffect, useRef, useState } from 'react';
import { deleteNotebookWithUndo, startNotebookDelete, stopRuns } from '../lib/notebookDelete';
import { StopRunsDialog } from './StopRunsDialog';

export function DeleteNotebook({
  n,
  everything,
  onClose,
  leave,
  restore,
}: {
  n: { id: string; title: string };
  everything: boolean;
  onClose: () => void;
  /** The notebook is held for deletion. */
  leave: () => void;
  /** Undo was chosen: go back to the notebook. */
  restore: () => void;
}) {
  const [runs, setRuns] = useState<NotebookLiveRuns['items'] | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void startNotebookDelete(n, {
      everything,
      blocked: setRuns,
      onUndone: restore,
    }).then((went) => {
      if (went === 'held') {
        leave();
        onClose();
      }
    });
  }, [n, everything, leave, onClose, restore]);
  if (!runs) return null;
  return (
    <StopRunsDialog
      title={n.title}
      runs={runs}
      stop={() => stopRuns(runs)}
      onClose={onClose}
      onStopped={() => {
        deleteNotebookWithUndo(n, { everything, onUndone: restore });
        leave();
        onClose();
      }}
    />
  );
}
