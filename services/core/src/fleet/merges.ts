/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: worktree runs that wait for a decision
 *  Ref      |  roadmap AB1 · RP2a, RP2c (the finished-run card)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name the runs whose own copy of a project holds work
 *           |  that is neither merged, kept nor discarded, so the board
 *           |  can put them in Needs you and the finished-run card can
 *           |  be opened from there.
 *  How      |  Reads the worktree records (small files) and asks the
 *           |  run store whether each run is over; only a record whose
 *           |  run is over, and whose branch or folder holds changes,
 *           |  counts. What the changes are is asked of git once a
 *           |  minute at most per record (a board that is open and a
 *           |  run that moves must not start a git process each time).
 * ------------------------------------------------------------------
 */

import type { WorktreeChanges } from '@nvx/contracts';
import type { WorktreeRecord } from '../worktrees/types';
import type { PendingMerge } from './types';

/** The part of the worktree service the board reads. */
export interface MergeSource {
  store: { all(): Promise<WorktreeRecord[]> };
  deps: { runState(runId: string): Promise<'live' | 'completed' | 'ended' | 'unknown'> };
  changesOf(rec: WorktreeRecord): Promise<WorktreeChanges | null>;
}

const CHANGES_FOR_MS = 60_000;
const MOST_ASKED = 30;

export function pendingMerges(source: MergeSource, now: () => number = Date.now) {
  const seen = new Map<string, { at: number; has: boolean }>();
  return async (): Promise<PendingMerge[]> => {
    const out: PendingMerge[] = [];
    const records = (await source.store.all()).filter(
      (r) => r.state === 'active' && !r.reserved_for && !r.dir_removed,
    );
    let asked = 0;
    for (const rec of records) {
      // The record says it ended; otherwise the run store does. A run still working has nothing to decide yet.
      let ended = rec.end;
      if (ended === null) {
        const st = await source.deps.runState(rec.run_id).catch(() => 'unknown' as const);
        if (st === 'live' || st === 'unknown') continue;
        ended = st === 'completed' ? 'finished' : 'interrupted';
      }
      const key = `${rec.id}|${ended}`;
      const hit = seen.get(key);
      let has: boolean;
      if (hit && now() - hit.at < CHANGES_FOR_MS) has = hit.has;
      else if (asked >= MOST_ASKED) has = true;
      else {
        asked++;
        const c = await source.changesOf(rec).catch(() => null);
        // Unknown: ask the person rather than lose work from sight.
        has = c === null || c.unmerged || c.uncommitted || c.files > 0 || c.commits > 0;
        seen.set(key, { at: now(), has });
        if (seen.size > 500) seen.delete(seen.keys().next().value as string);
      }
      if (has)
        out.push({
          worktree_id: rec.id,
          run_id: rec.run_id,
          branch: rec.branch,
          interrupted: ended === 'interrupted',
        });
    }
    return out;
  };
}
