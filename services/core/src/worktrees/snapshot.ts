/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: a copy for a folder without git
 *  Ref      |  RP2a item 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A folder with no git (or no commit yet) cannot have a
 *           |  worktree, so a second run gets a copy of it. What the
 *           |  run changes is found by comparing the copy with a list
 *           |  of what it held at the start, and Merge copies those
 *           |  files back after a checkpoint in the undo store.
 *  How      |  `copyTree` walks the folder (never following links),
 *           |  skips dependency folders (linked instead) and secret
 *           |  files (unless the project's list names them), keeps
 *           |  each file's modified time, and returns the list of
 *           |  [size, modified ms]. `changesOf` compares two lists.
 *  Note     |  Capped at 20,000 files and 500 MB: past that the run
 *           |  shares the folder, and says so. Differences are by
 *           |  size and modified time, so a file written with the
 *           |  same text counts as changed; the diff is not exact.
 * ------------------------------------------------------------------
 */

import { copyFile, lstat, mkdir, readdir, rm, stat, utimes } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { DEPENDENCY_DIRS } from './ready';

export const SNAPSHOT_MAX_FILES = 20_000;
export const SNAPSHOT_MAX_BYTES = 500 * 1024 * 1024;

export type Manifest = Record<string, [number, number]>;

/** Files that hold secrets are never copied by walking; a project's own list can still name one. */
const SECRET_NAME =
  /^(\.env(\..*)?|.*\.pem|.*private-key.*|secrets\.json|credentials(\..*)?|id_(rsa|ed25519)(\.pub)?)$/i;

export class TooBig extends Error {
  constructor() {
    super('too big');
  }
}

const skipDir = (name: string) => DEPENDENCY_DIRS.includes(name) || name === '.git';

/** A list of what is in a folder now: path (forward slashes) to [size, modified ms]. */
export async function manifestOf(root: string): Promise<Manifest> {
  const out: Manifest = {};
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (!skipDir(e.name)) await walk(full);
      } else if (e.isFile()) {
        // Secret files are neither copied nor compared, so they are never merged back.
        if (SECRET_NAME.test(e.name)) continue;
        const rel = relative(root, full).split(sep).join('/');
        const s = await stat(full);
        out[rel] = [s.size, Math.floor(s.mtimeMs)];
      }
    }
  };
  await walk(root);
  return out;
}

/** Copy a folder for a run. Returns what it held. Throws TooBig past the caps. */
export async function copyTree(src: string, dst: string): Promise<Manifest> {
  const manifest: Manifest = {};
  let bytes = 0;
  let files = 0;
  await mkdir(dst, { recursive: true });
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const from = join(dir, e.name);
      const rel = relative(src, from).split(sep).join('/');
      if (e.isDirectory()) {
        if (skipDir(e.name)) continue;
        await mkdir(join(dst, rel), { recursive: true });
        await walk(from);
      } else if (e.isFile()) {
        if (SECRET_NAME.test(e.name)) continue;
        const s = await lstat(from);
        files += 1;
        bytes += s.size;
        if (files > SNAPSHOT_MAX_FILES || bytes > SNAPSHOT_MAX_BYTES) throw new TooBig();
        await mkdir(dirname(join(dst, rel)), { recursive: true });
        await copyFile(from, join(dst, rel));
        // Keep the modified time, so "changed since" means something.
        await utimes(join(dst, rel), s.atime, s.mtime);
        manifest[rel] = [s.size, Math.floor(s.mtimeMs)];
      }
    }
  };
  await walk(src);
  return manifest;
}

export interface TreeChanges {
  added: string[];
  changed: string[];
  removed: string[];
}

/** What differs between two lists of one folder's files. */
export function changesOf(before: Manifest, now: Manifest): TreeChanges {
  const out: TreeChanges = { added: [], changed: [], removed: [] };
  for (const [p, v] of Object.entries(now)) {
    const b = before[p];
    if (!b) out.added.push(p);
    else if (b[0] !== v[0] || Math.abs(b[1] - v[1]) > 2) out.changed.push(p);
  }
  for (const p of Object.keys(before)) if (!now[p]) out.removed.push(p);
  return out;
}

/**
 * Put a copy's changes into the original folder: new and changed files are copied, removed ones are deleted.
 * The caller has taken a checkpoint first. Returns the number of files written or removed.
 */
export async function applyChanges(from: string, to: string, c: TreeChanges): Promise<number> {
  let n = 0;
  for (const p of [...c.added, ...c.changed]) {
    await mkdir(dirname(join(to, p)), { recursive: true });
    await copyFile(join(from, p), join(to, p));
    n += 1;
  }
  for (const p of c.removed) {
    await rm(join(to, p), { force: true });
    n += 1;
  }
  return n;
}
