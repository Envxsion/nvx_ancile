/**
 * ------------------------------------------------------------------
 *  Title    |  The project folder, as the gate sees it
 *  Ref      |  QF15e · spec QF15e (item 4, call 2)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook may have a project folder on this computer.
 *           |  Its file tools and its terminal work there, so the gate
 *           |  must judge them there: a write inside the folder follows
 *           |  the tier as a workspace write does, a shell command is
 *           |  read against the folder (not against /workspace), and a
 *           |  limited-reach folder counts only inside its allowed parts.
 *  How      |  `ProjectFolder` is what the gate is given (the same shape
 *           |  the tools get: the folder and the real folders inside it
 *           |  that the notebook's reach allows). `projectCounts` says
 *           |  whether a normalised file resource sits inside it and is
 *           |  an ordinary file to write; a protected file, a secret in
 *           |  the call, or a path outside the allowed parts is not, and
 *           |  keeps asking as a write outside the workspace does.
 *  Note     |  Device-only: the folder's path is read by the gate for a
 *           |  decision and never stored in a record or sent anywhere.
 * ------------------------------------------------------------------
 */

import { type LinkedHit, type LinkedRoot, linkedFloor } from './linked';
import { PROJECT_PROTECTED_FILES } from './protected';
import { allowedPlaces, reachesOutside, realOf } from './reachShell';
import { callHoldsSecret } from './secretGuard';

/** The notebook's project folder (a real path) and the real folders inside it the notebook may reach. */
export interface ProjectFolder {
  dir: string;
  roots: string[];
  /** RP2b: folders linked beside this one (their paths are also in `roots`); the read only ones ask for a change. */
  linked?: LinkedRoot[];
}

/** What a project folder is looked up by, at a decision: the notebook it belongs to (absent: none). */
export type ProjectFolderFinder = (notebookId: string) => Promise<ProjectFolder | null>;

/** The notebook's project folder, read now (null: none, so the shared workspace). Device-only. */
export const projectFor = async (
  find: ProjectFolderFinder | undefined,
  notebookId: string | null | undefined,
): Promise<ProjectFolder | null> => (find && notebookId ? await find(notebookId).catch(() => null) : null);

/**
 * A shell command runs in the project folder, so it is read against that folder (and a limited-reach folder's
 * allowed parts); with no folder, against the workspace as before.
 */
export const shellContext = <S>(workspaceRoot: string, project: ProjectFolder | null, scope: S) =>
  project
    ? {
        root: shellStart(workspaceRoot, project),
        roots: project.roots,
        scope,
        limited: isLimited(project),
        ...(project.linked?.length && { linked: project.linked.map((l) => l.path) }),
      }
    : { root: workspaceRoot, scope };

/** Where the shell starts: an engine's own folder when it is inside the project folder, else the project folder. */
export const shellStart = (workspaceRoot: string, project: ProjectFolder): string =>
  within(posixOf(workspaceRoot), posixOf(project.dir)) ? workspaceRoot : project.dir;

/** Does the folder reach only some of its parts (the folder itself is not one of its roots)? */
export const isLimited = (project: ProjectFolder | null): boolean =>
  !!project && !project.roots.some((r) => posixOf(r) === posixOf(project.dir));

/** A real path in the posix form resources use ("C:\a\b" becomes "/C:/a/b"), no trailing slash. */
export function posixOf(p: string): string {
  const s = p.split('\\').join('/').replace(/\/+$/, '');
  return s.startsWith('/') ? s : `/${s}`;
}

const DRIVE = /^\/[a-zA-Z]:(\/|$)/;

/** Is `child` the same as or below `root`? Windows drive paths ignore letter case, as the disk does. */
export function within(child: string, root: string): boolean {
  const ci = DRIVE.test(root);
  const c = ci ? child.toLowerCase() : child;
  const r = ci ? root.toLowerCase() : root;
  return c === r || c.startsWith(`${r}/`);
}

/**
 * Files that stay critical in a project folder: they run code or steer an agent the next time anyone opens the
 * folder (git hooks and internals, CI workflows, shell start-up files, agent instruction and config files), or
 * they hold keys.
 */
export const PROJECT_PROTECTED = PROJECT_PROTECTED_FILES; // GH1b (A6): the one list, path form (protected.ts)

/**
 * Does this file resource ("fs:/C:/Users/me/proj/src/a.ts") count as the workspace for the gate? Only when it
 * sits inside the project folder's allowed parts, is not a protected file, and the call holds no secret.
 * Anything else stays outside the workspace, where a write is critical.
 */
export function projectCounts(
  resource: string,
  project: ProjectFolder | null | undefined,
  args?: unknown,
): boolean {
  if (!project || !resource.startsWith('fs:')) return false;
  const path = resource.slice(3);
  if (path.includes('/../') || path.endsWith('/..')) return false;
  // A limited-reach folder lists the parts it allows: only those count (the folder itself only when it is listed).
  const root = project.roots.map(posixOf).find((r) => within(path, r));
  if (root === undefined) return false;
  // What is protected is judged on the path below the folder: the folder may itself live under a ".claude".
  if (PROJECT_PROTECTED.test(path.slice(root.length))) return false;
  return args === undefined || !callHoldsSecret(args);
}

/* ---- the hard floor for a limited-reach folder (QF15e follow-up) ---- */

export interface ReachHit {
  verdict: 'ask';
  rule: 'floor.limited_reach';
  reason: string;
}
const REACH_HIT: ReachHit = {
  verdict: 'ask',
  rule: 'floor.limited_reach',
  reason: 'It touches a part of the project folder this notebook is not allowed to reach',
};

/**
 * In a folder that reaches only some of its parts, a call asks when any path it touches lies outside them: a
 * file tool's path (links followed), or a word of a shell command, resolved from where the shell starts (so ".."
 * and absolute paths count). A floor: no reviewer and no grant turns it into an allow, and only the person's own
 * words widen a folder's reach. QF15g: it fails closed. A command it cannot read (a broken quote, a
 * substitution, a variable, a glob, xargs) asks too; see reachShell.ts.
 */
export function reachFloor(
  call: { action: string; resource: string },
  project: ProjectFolder | null | undefined,
  start?: string,
): ReachHit | LinkedHit | null {
  // RP2b: a change in a read only linked folder asks (permissions/linked.ts); it only adds an ask.
  const linked = linkedFloor(call, project, start);
  if (linked) return linked;
  if (!project || !isLimited(project)) return null;
  const dir = posixOf(project.dir);
  if (call.resource.startsWith('fs:')) {
    const p = call.resource.slice(3);
    const allowed = allowedPlaces(project);
    return (within(p, dir) || within(realOf(p), realOf(dir))) && !allowed.ok(p) ? REACH_HIT : null;
  }
  if (!call.resource.startsWith('shell:')) return null;
  return reachesOutside(call.resource.slice(6), project, start) ? REACH_HIT : null;
}
