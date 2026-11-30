/**
 * ------------------------------------------------------------------
 *  Title    |  Delete a source or a notebook, Undo first: the actions
 *  Ref      |  CX1 section 1 · CX1b (spec CX1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a source's menu and a notebook's menu call to
 *           |  delete: gone at once, a ten-second Undo, then the
 *           |  delete that was always there (lib/notebooks.ts).
 *           |  A notebook with a run going is never deleted: the
 *           |  screen is told which runs, and may stop them first.
 *  How      |  The hold, the toast and the timer are
 *           |  lib/undoDelete.ts; these name what each kind runs when
 *           |  the window ends. Its own module so the first download
 *           |  does not carry it: a menu loads it when a delete is
 *           |  chosen.
 * ------------------------------------------------------------------
 */

import type { NotebookLiveRuns } from '@nvx/contracts';
import { api } from './api';
import { deleteNotebook, deleteSource } from './notebooks';
import { stopRun } from './runs';
import { restoreQuietly } from './trash';
import type { SourceView } from './types';
import { deleteWithUndo } from './undoDelete';

/**
 * Delete a source with Undo first (CX1b, HI1): it leaves every list at once and Core holds it in Recently deleted
 * (Knowledge keeps its file aside). An Undo toast stays for ten seconds and restores it from there; after that
 * Restore in Recently deleted still finds it for 30 days. A reload changes nothing: the delete already happened.
 */
export function deleteSourceWithUndo(s: SourceView): void {
  deleteWithUndo({
    kind: 'source',
    id: s.id,
    title: s.title,
    body: 'Answers that cited it keep the passage and say the source was removed.',
    run: () => deleteSource(s, { quiet: true }),
    restore: () => restoreQuietly({ kind: 'source', id: s.id }),
  });
}

/** The runs still going in a notebook's threads: what a delete must not run under. Empty when Core cannot say. */
export async function liveRunsIn(notebookId: string): Promise<NotebookLiveRuns['items']> {
  try {
    return (await api.get<NotebookLiveRuns>(`/notebooks/${notebookId}/live-runs`)).items;
  } catch {
    // An older Core, or none: Core refuses the delete itself while a thread is answering.
    return [];
  }
}

/** Stop these runs, and say whether every one stopped. */
export async function stopRuns(runs: NotebookLiveRuns['items']): Promise<boolean> {
  const done = await Promise.all(runs.filter((r) => r.run_id).map((r) => stopRun(r.run_id)));
  return done.every(Boolean);
}

/**
 * Begin deleting a notebook, the way every surface does: ask Core for runs still going in its threads first.
 * With any, nothing is deleted or held: `blocked` is told which, so the screen can say so and offer to stop
 * them. Without, it is deleted with Undo (below). Never under a live run.
 */
export async function startNotebookDelete(
  n: { id: string; title: string },
  o: {
    everything?: boolean;
    blocked: (runs: NotebookLiveRuns['items']) => void;
    onUndone?: () => void;
  },
): Promise<'held' | 'blocked'> {
  const live = await liveRunsIn(n.id);
  if (live.length) {
    o.blocked(live);
    return 'blocked';
  }
  deleteNotebookWithUndo(n, {
    ...(o.everything && { everything: true }),
    ...(o.onUndone && { onUndone: o.onUndone }),
  });
  return 'held';
}

/**
 * Delete a notebook with Undo first (CX1b, HI1). The notebook leaves every list at once and Core holds it in
 * Recently deleted; its threads and sources stay in the workspace. Undo restores it from there. Never under a
 * live run: ask `liveRunsIn` first, and offer to stop them.
 */
export function deleteNotebookWithUndo(
  n: { id: string; title: string },
  hooks: { onDone?: () => void; onUndone?: () => void; everything?: boolean } = {},
): void {
  const { everything, ...rest } = hooks;
  deleteWithUndo({
    kind: 'notebook',
    id: n.id,
    title: n.title,
    body: everything
      ? 'Its threads wait in Recently deleted for 30 days, and the sources only it used are deleted. You can restore it from there.'
      : 'Its threads and sources stay in your workspace. You can restore it from Recently deleted for 30 days.',
    run: () => deleteNotebook(n.id, { title: n.title, quiet: true, ...(everything && { everything: true }) }),
    restore: () => restoreQuietly({ kind: 'notebook', id: n.id }),
    ...rest,
  });
}
