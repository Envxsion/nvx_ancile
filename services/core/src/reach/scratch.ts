/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: a scratch folder for each thread
 *  Ref      |  RP2b item 7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each thread has a folder it can always write, for
 *           |  notes, downloads brought in and temporary files:
 *           |  <workspace>/scratch/<thread id>. It lives inside the
 *           |  shared workspace, so no reach rule (a limited project
 *           |  folder, a read only link) ever stands in its way. It
 *           |  is covered by undo (a baseline before the first write
 *           |  and before it is cleared) and cleared by tier.
 *  How      |  `tidyScratch` is one pass: for each thread's folder
 *           |  older than its tier keeps it (Manual: never on its
 *           |  own, Balanced 14 days, Auto 3 days since the last
 *           |  change), it takes a checkpoint and then removes the
 *           |  folder. A folder with a file changed since the pass
 *           |  began is left alone.
 *  Note     |  The thread id is checked as a plain id before it
 *           |  becomes part of a path. Scratch follows the tier like
 *           |  the rest of the workspace: this does not add a
 *           |  permission, it only means reach never blocks it.
 * ------------------------------------------------------------------
 */

import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SCRATCH_KEEP_DAYS } from '@nvx/contracts';
import { reachErrors } from './errors';
import type { ReachTier } from './policy';
import { scratchFolder } from './service';

const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** The thread's scratch folder (made when asked for). Refuses an id that is not a plain id. */
export async function ensureScratch(workspaceDir: string, threadId: string): Promise<string> {
  if (!ID.test(threadId)) throw reachErrors.notAFolder();
  const dir = scratchFolder(workspaceDir, threadId);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** The newest change anywhere in a scratch folder (two levels deep is plenty: it holds notes and copies). */
async function lastChange(dir: string): Promise<number> {
  let newest = (await stat(dir)).mtimeMs;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const st = await stat(join(dir, e.name)).catch(() => null);
    if (st) newest = Math.max(newest, st.mtimeMs);
    if (e.isDirectory())
      for (const f of await readdir(join(dir, e.name)).catch(() => [] as string[])) {
        const s2 = await stat(join(dir, e.name, f)).catch(() => null);
        if (s2) newest = Math.max(newest, s2.mtimeMs);
      }
  }
  return newest;
}

export interface TidyDeps {
  workspaceDir: string;
  tierOf(threadId: string): Promise<ReachTier>;
  /** A checkpoint of the folder, so what is cleared can be undone. When it fails nothing is cleared. */
  snapshot(a: { runId: string; folder: string }): Promise<void>;
  now?: () => number;
}

/** One pass over every thread's scratch folder. Returns the thread ids whose folder was cleared. */
export async function tidyScratch(d: TidyDeps): Promise<string[]> {
  const root = join(d.workspaceDir, 'scratch');
  const cleared: string[] = [];
  const now = (d.now ?? Date.now)();
  for (const id of await readdir(root).catch(() => [] as string[])) {
    if (!ID.test(id)) continue;
    const days = SCRATCH_KEEP_DAYS[await d.tierOf(id)];
    if (days === null) continue;
    const dir = join(root, id);
    const seen = await lastChange(dir).catch(() => null);
    if (seen === null || now - seen < days * 86_400_000) continue;
    try {
      await d.snapshot({ runId: `scratch-${id}`, folder: dir });
    } catch {
      continue; // No checkpoint, no clearing: it stays until one can be taken.
    }
    if ((await lastChange(dir).catch(() => now)) > seen) continue;
    await rm(dir, { recursive: true, force: true });
    cleared.push(id);
  }
  return cleared;
}
