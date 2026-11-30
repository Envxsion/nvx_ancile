/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: the daily clean-up
 *  Ref      |  RP2a item 5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tidy the folders of merged and kept runs after a few
 *           |  days, and of finished runs that changed nothing.
 *  How      |  Runs on the existing daily pass (wiring/rp2a.ts wraps
 *           |  its storage step). Nothing with work in no other
 *           |  branch is ever removed; a branch is deleted only by
 *           |  `git branch -d`, which refuses an unmerged one. A kept
 *           |  run's branch always stays.
 * ------------------------------------------------------------------
 */

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeChanges } from '@nvx/contracts';
import * as gw from './gitwork';
import { DISCARDED_RECORD_DAYS, fold } from './names';
import type { WorktreeStore } from './store';
import type { WorktreeRecord } from './types';

export interface TidyHost {
  store: WorktreeStore;
  now(): number;
  iso(): string;
  settle(rec: WorktreeRecord): Promise<WorktreeRecord>;
  changes(rec: WorktreeRecord): Promise<WorktreeChanges | null>;
  removeFolder(rec: WorktreeRecord): Promise<void>;
  /** A discarded run whose folder was held: its branch goes once the folder has. */
  finishBranch?(rec: WorktreeRecord): Promise<void>;
}

export async function tidyWorktrees(
  host: TidyHost,
  days: number,
): Promise<{ removed: number; kept: number }> {
  let removed = 0;
  let kept = 0;
  for (const raw of await host.store.all()) {
    const rec = await host.settle(raw);
    const at = Date.parse(rec.decided_at ?? rec.ended_at ?? rec.created_at);
    const age = host.now() - at;
    // A folder that was held last time (Windows): stop what is in it again, try again, and let the branch go with it.
    if (rec.cleanup_pending && !rec.dir_removed) {
      await host.removeFolder(rec).catch(() => undefined);
      if (rec.dir_removed) {
        await host.finishBranch?.(rec).catch(() => undefined);
        removed += 1;
      } else kept += 1;
      await host.store.put(rec);
      continue;
    }
    if (rec.state === 'discarded') {
      if (age > DISCARDED_RECORD_DAYS * 86_400_000) await host.store.remove(rec.id);
      continue;
    }
    if (rec.dir_removed || age < days || (rec.state === 'active' && rec.end === null)) continue;
    const changes = await host.changes(rec).catch(() => null);
    const clean = !!changes && !changes.uncommitted;
    const empty =
      rec.state === 'active' && !!changes && changes.commits === 0 && changes.files === 0 && clean;
    if (rec.state === 'merged' || (rec.state === 'kept' && clean) || empty) {
      if (rec.mode === 'snapshot' && rec.state !== 'merged' && !empty) {
        kept += 1;
        continue;
      }
      await host.removeFolder(rec);
      if (rec.mode === 'worktree' && rec.repo_root && rec.branch && (rec.state === 'merged' || empty))
        await gw.g(rec.repo_root, ['branch', '-d', rec.branch], { timeoutMs: 20_000 });
      if (empty) {
        rec.state = 'discarded';
        rec.decided_at = host.iso();
      }
      await host.store.put(rec);
      removed += 1;
    } else kept += 1;
  }
  return { removed, kept };
}

/** Folders under the store that no record owns (a crash between making one and writing its record). */
export async function strayFolders(store: WorktreeStore): Promise<string[]> {
  const known = new Set((await store.all()).map((r) => fold(r.dir)));
  let names: string[] = [];
  try {
    names = await readdir(store.root);
  } catch {
    return [];
  }
  return names
    .filter((n) => n !== 'records' && n !== 'no-hooks')
    .map((n) => join(store.root, n))
    .filter((p) => !known.has(fold(p)));
}
