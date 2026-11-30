/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook's folders, as one project folder
 *  Ref      |  RP2b item 1 · wiring/qf15.ts projectFolderFor
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The file tools, the terminal and the gate each ask for
 *           |  "the notebook's project folder": a folder and the
 *           |  roots inside it that may be reached. A linked folder
 *           |  becomes one more root, so every one of them reaches it
 *           |  at once, and the gate also learns which are read only.
 *  How      |  `mergeLinked` adds each linked folder's path to the
 *           |  roots (once, by name) and lists them as `linked`.
 *  Note     |  Device-only: paths are read for a decision and never
 *           |  logged or sent. The system prompt names the linked
 *           |  folders with `linkedLine`, so a model knows what it can
 *           |  reach and which are read only.
 * ------------------------------------------------------------------
 */

import type { ProjectFolder } from '../permissions/project';
import { posixOf } from '../permissions/project';

export interface LinkedPath {
  path: string;
  mode: 'read' | 'write';
}

/** The project folder with the linked folders added (a folder already among the roots is not added twice). */
export function mergeLinked<P extends { dir: string; roots: string[] }>(
  project: P,
  links: readonly LinkedPath[],
): P & Pick<ProjectFolder, 'linked'> {
  if (links.length === 0) return project;
  const roots = [...project.roots];
  for (const l of links)
    if (!roots.some((r) => posixOf(r).toLowerCase() === posixOf(l.path).toLowerCase())) roots.push(l.path);
  return { ...project, roots, linked: links.map((l) => ({ path: l.path, mode: l.mode })) };
}

/** Where the thread's own scratch folder is, for the model (it is inside the shared workspace). */
export const scratchLine = (threadId: string): string =>
  `Scratch: /workspace/scratch/${threadId} is this thread's own folder for notes and temporary files. It is always yours to write, and it is cleared later.`;

/** One sentence for the model: which linked folders it can reach, and which it may only read. */
export function linkedLine(links: readonly LinkedPath[] | undefined): string {
  if (!links?.length) return '';
  const name = (l: LinkedPath) =>
    `${l.path.split('\\').join('/')} (${l.mode === 'read' ? 'read only' : 'read and write'})`;
  return `Linked folders: this notebook can also reach ${links.map(name).join(', ')}. Use the full path. A read only folder asks the person before any change; do not try to work around that.`;
}
