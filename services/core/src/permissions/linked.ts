/**
 * ------------------------------------------------------------------
 *  Title    |  Linked folders, as the gate sees them
 *  Ref      |  RP2b item 1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook may link folders beside its project folder,
 *           |  each read only or read and write. The gate reads a
 *           |  linked folder as part of the project folder (its roots),
 *           |  so a read there is a read inside the workspace and a
 *           |  read and write folder follows the tier as the project
 *           |  folder does. A read only folder must still ask for any
 *           |  change: this is that floor.
 *  How      |  `linkedFloor` is called first by `reachFloor` (project.ts).
 *           |  A file tool's write or delete under a read only folder
 *           |  asks, and so does a shell command that names a path in
 *           |  one (or runs inside one, or cannot be read) unless the
 *           |  command only reads (the read-only list, with the
 *           |  project's roots). It is a floor: no grant and no
 *           |  reviewer turns it into an allow, as with a limited
 *           |  folder's excluded parts.
 *  Note     |  This only ever adds an ask. A project with no linked
 *           |  folder, or only read and write ones, is untouched.
 * ------------------------------------------------------------------
 */

import { READ_ACTIONS } from './auto/floors';
import { readOnlyShell } from './auto/readonly';
import { parseShell } from './auto/shell';
import { type ProjectFolder, posixOf, within } from './project';
import { placeOf, realOf } from './reachShell';

/** One linked folder as the gate is given it (a real path). */
export interface LinkedRoot {
  path: string;
  mode: 'read' | 'write';
}

export interface LinkedHit {
  verdict: 'ask';
  rule: 'floor.linked_read_only';
  reason: string;
}

const HIT: LinkedHit = {
  verdict: 'ask',
  rule: 'floor.linked_read_only',
  reason: 'It would change a read only folder linked to this notebook',
};

const PATH_LIKE = /[\\/]|^\.|^~|^[a-zA-Z]:/;
const LAUNCHERS = new Set(['xargs', 'pushd', 'popd', 'eval', 'source', '.', 'exec', 'parallel']);
const flagValue = (w: string) =>
  w.startsWith('-') ? (w.includes('=') ? w.slice(w.indexOf('=') + 1) : '') : w;

/** The read only folders of a project, in the posix form paths use. */
export const readOnlyRoots = (project: ProjectFolder | null | undefined): string[] =>
  (project?.linked ?? []).filter((l) => l.mode === 'read').map((l) => posixOf(l.path));

/** Is this path in one of the folders, by its name or once its links are followed? */
const inAny = (p: string, roots: string[]): boolean => {
  const real = realOf(p);
  return roots.some((r) => within(p, r) || within(real, realOf(r)));
};

/**
 * Does the command name a path in a read only folder, run inside one, or hold something this reader cannot
 * follow (a substitution, a variable, a heredoc, a launcher)? It fails closed, as the limited-reach floor does.
 */
export function touchesReadOnly(command: string, ro: string[], start: string): boolean {
  const parsed = parseShell(command);
  if (parsed.broken || parsed.grouped || parsed.subs.length) return true;
  let cwd = posixOf(start);
  for (const sc of parsed.commands) {
    if (sc.heredocs.length || sc.herestrings.length) return true;
    if (sc.assigns.some((a) => a.dynamic)) return true;
    if (sc.words.some((w) => w.dynamic) || sc.redirects.some((r) => r.target?.dynamic)) return true;
    const words = sc.words.map((w) => w.value);
    const name = (words[0] ?? '').toLowerCase();
    if (LAUNCHERS.has(name)) return true;
    // Inside a read only folder every plain word may be a file in it.
    if (inAny(cwd, ro)) return true;
    const named = [...words.slice(1), ...sc.redirects.map((r) => r.target?.value ?? '')];
    for (const w of named) {
      const v = flagValue(w);
      if (!v || !(PATH_LIKE.test(v) || name === 'cd')) continue;
      const p = placeOf(cwd, v);
      if (p === null || p === '~') continue;
      if (inAny(p, ro)) return true;
    }
    if (name === 'cd' && words[1]) cwd = placeOf(cwd, words[1]) ?? cwd;
  }
  return false;
}

/**
 * The ask for a change in a read only linked folder, or null. `start` is where the shell starts. A read passes:
 * only a file change, or a shell command that is not read-only and reaches such a folder, asks.
 */
export function linkedFloor(
  call: { action: string; resource: string },
  project: ProjectFolder | null | undefined,
  start?: string,
): LinkedHit | null {
  const ro = readOnlyRoots(project);
  if (!project || ro.length === 0) return null;
  if (call.resource.startsWith('fs:')) {
    if (READ_ACTIONS.test(call.action)) return null;
    return inAny(call.resource.slice(3), ro) ? HIT : null;
  }
  if (!call.resource.startsWith('shell:')) return null;
  const command = call.resource.slice(6);
  const from = start ?? project.dir;
  if (!touchesReadOnly(command, ro, from)) return null;
  // A command that only reads, inside the folders the notebook reaches, is not a change.
  return readOnlyShell(command, {
    root: from,
    roots: project.roots,
    linked: (project.linked ?? []).map((l) => l.path),
  })
    ? null
    : HIT;
}
