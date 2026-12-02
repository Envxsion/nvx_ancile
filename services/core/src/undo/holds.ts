/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: can Undo put a deleted file back?
 *  Ref      |  plan row AZ1 · undo/service.ts (holds, ensureBaseline)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The checks behind a delete in Auto: is the file one
 *           |  Undo covers, is it one a build makes again, and has the
 *           |  run's baseline of its folder been taken.
 *  How      |  Functions over the disk and the run's record; the
 *           |  service wraps them. Every doubt is a no: Undo off or
 *           |  paused, a file outside the covered folders (by its real
 *           |  path too), a protected or excluded file, one too large
 *           |  to store, a baseline that was not taken.
 * ------------------------------------------------------------------
 */

import { realpath, stat } from 'node:fs/promises';
import { isExcludedPath, isProtectedPath, MAX_FILE_BYTES } from './rules';

const flat = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');

/** Is this an ordinary file inside a covered folder (by its real path too) that Undo can store? `on`: Undo is on and not paused. */
export async function fileHeld(
  on: () => Promise<boolean>,
  file: string,
  roots: readonly string[],
): Promise<boolean> {
  if (!(await on())) return false;
  const target = flat(file);
  for (const root of roots) {
    const base = flat(root);
    if (!base || !target.startsWith(`${base}/`)) continue;
    const rel = target.slice(base.length + 1);
    if (rel.split('/').includes('..') || isProtectedPath(rel) || isExcludedPath(rel)) return false;
    const info = await stat(file).catch(() => null);
    if (info?.isFile() !== true || info.size > MAX_FILE_BYTES) return false;
    const [real, realRoot] = await Promise.all([
      realpath(file).catch(() => null),
      realpath(root).catch(() => null),
    ]);
    return real !== null && realRoot !== null && flat(real).startsWith(`${flat(realRoot)}/`);
  }
  return false;
}

/** A file inside a covered folder that a build makes again. */
export function isRebuildable(file: string, roots: readonly string[]): boolean {
  const target = flat(file);
  return roots.some(
    (r) => target.startsWith(`${flat(r)}/`) && isExcludedPath(target.slice(flat(r).length + 1)),
  );
}

/** Does this run's record hold a baseline of the folder? */
export function hasBaseline(
  run: { folders: Record<string, { path: string }> } | null | undefined,
  folder: string,
): boolean {
  const same = (p: string) => flat(p).toLowerCase();
  return !!run && Object.values(run.folders).some((f) => same(f.path) === same(folder));
}
