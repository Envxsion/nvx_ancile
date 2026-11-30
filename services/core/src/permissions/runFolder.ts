/**
 * ------------------------------------------------------------------
 *  Title    |  The gate reads a run's own folder
 *  Ref      |  RP2a · permissions/gate.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A run that works in its own worktree must be judged
 *           |  against that folder, not against the notebook's project
 *           |  folder: inside it, ordinary files are the run's to write
 *           |  as they are in the project folder, and nothing outside
 *           |  it is any closer.
 *  How      |  The finder the gate holds may take the run id as a
 *           |  second argument. `projectForRun` passes it; a finder
 *           |  that takes one argument ignores it, so nothing else
 *           |  changes. The wiring supplies a finder that answers with
 *           |  the worktree for a run that has one.
 *  Note     |  This is the whole change to permissions/: gate.ts calls
 *           |  this in place of `projectFor`. No grant, tier or floor
 *           |  is touched.
 * ------------------------------------------------------------------
 */

import type { ProjectFolder, ProjectFolderFinder } from './project';

/** A finder that can tell which run is asking. */
export type RunAwareFinder = (notebookId: string, runId?: string | null) => Promise<ProjectFolder | null>;

/** The project folder to judge a call against, read now: the run's own worktree, else the notebook's folder. */
export const projectForRun = async (
  find: ProjectFolderFinder | undefined,
  notebookId: string | null | undefined,
  runId: string | null | undefined,
): Promise<ProjectFolder | null> => {
  return find && notebookId ? await (find as RunAwareFinder)(notebookId, runId).catch(() => null) : null;
};
