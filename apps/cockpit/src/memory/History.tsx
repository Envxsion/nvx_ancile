/**
 * ------------------------------------------------------------------
 *  Title    |  Memory history
 *  Ref      |  DESIGN.md §6.4 · HI1 (the one History view)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When did it learn this, who changed it, and what did it
 *           |  believe before? Every change to memory is a commit.
 *  How      |  Memory no longer draws its own timeline: it is the one
 *           |  History view (history/HistoryView.tsx) over the memory
 *           |  adapter. A file's history restores a version of that
 *           |  file as a new commit; the timeline of all memory ('*')
 *           |  undoes one change with a revert commit, as before.
 *           |  Who made each change comes from the commit's trailers
 *           |  (agent and run, you, or "Before authorship was
 *           |  recorded").
 * ------------------------------------------------------------------
 */

import { HistoryView } from '../history/HistoryView';

export function Timeline({ path }: { path: string | null }) {
  return <HistoryView kind="memory" objectId={path ?? '*'} />;
}

export function FileHistory({ path }: { path: string }) {
  return <Timeline path={path} />;
}
