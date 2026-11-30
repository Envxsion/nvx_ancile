/**
 * ------------------------------------------------------------------
 *  Title    |  AB1 item 2: the worktree runs that wait for a decision
 *  Ref      |  roadmap AB1 · services/core/src/fleet/merges.ts · RP2a, RP2c
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Which worktree records count as "waiting for a merge
 *           |  decision": the run is over, the work is neither merged,
 *           |  kept nor discarded, and there is something to decide.
 * ------------------------------------------------------------------
 */

import type { WorktreeChanges } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type MergeSource, pendingMerges } from '../../src/fleet/merges';
import type { WorktreeRecord } from '../../src/worktrees/types';

const rec = (id: string, over: Partial<WorktreeRecord> = {}): WorktreeRecord =>
  ({
    id,
    run_id: `run_${id}`,
    branch: `ancile/${id}-x`,
    state: 'active',
    end: null,
    dir_removed: false,
    reserved_for: null,
    ...over,
  }) as WorktreeRecord;

const changes = (over: Partial<WorktreeChanges> = {}): WorktreeChanges => ({
  files: 2,
  additions: 3,
  deletions: 1,
  commits: 1,
  uncommitted: false,
  unmerged: true,
  overlap: [],
  ...over,
});

function source(
  records: WorktreeRecord[],
  states: Record<string, 'live' | 'completed' | 'ended' | 'unknown'>,
  c: Record<string, WorktreeChanges | null> = {},
) {
  const asked: string[] = [];
  const s: MergeSource = {
    store: { all: async () => records },
    deps: { runState: async (run) => states[run] ?? 'unknown' },
    changesOf: async (r) => {
      asked.push(r.id);
      return r.id in c ? (c[r.id] as WorktreeChanges | null) : changes();
    },
  };
  return { s, asked };
}

describe('worktree runs waiting for a merge decision', () => {
  it('counts a finished run with changes, and an interrupted one, and says which', async () => {
    const { s } = source([rec('a'), rec('b')], { run_a: 'completed', run_b: 'ended' });
    expect(await pendingMerges(s)()).toEqual([
      { worktree_id: 'a', run_id: 'run_a', branch: 'ancile/a-x', interrupted: false },
      { worktree_id: 'b', run_id: 'run_b', branch: 'ancile/b-x', interrupted: true },
    ]);
  });

  it('leaves out a run still working, one the run store does not know, and what is already decided or tidied', async () => {
    const { s } = source(
      [
        rec('live'),
        rec('unknown'),
        rec('merged', { state: 'merged' }),
        rec('kept', { state: 'kept' }),
        rec('discarded', { state: 'discarded' }),
        rec('tidied', { dir_removed: true }),
        rec('reserved', { reserved_for: 'thr_1' }),
      ],
      {
        run_live: 'live',
        run_unknown: 'unknown',
        run_merged: 'completed',
        run_kept: 'completed',
        run_discarded: 'completed',
        run_tidied: 'completed',
        run_reserved: 'completed',
      },
    );
    expect(await pendingMerges(s)()).toEqual([]);
  });

  it('leaves out a finished run with nothing to merge, and keeps one whose changes cannot be read', async () => {
    const { s } = source(
      [rec('empty'), rec('unreadable'), rec('uncommitted')],
      { run_empty: 'completed', run_unreadable: 'completed', run_uncommitted: 'completed' },
      {
        empty: changes({ files: 0, commits: 0, unmerged: false, uncommitted: false }),
        unreadable: null,
        uncommitted: changes({ files: 0, commits: 0, unmerged: false, uncommitted: true }),
      },
    );
    expect((await pendingMerges(s)()).map((m) => m.worktree_id)).toEqual(['unreadable', 'uncommitted']);
  });

  it('trusts the record when it already says how the run ended, without asking the run store', async () => {
    const { s } = source([rec('x', { end: 'interrupted' })], {});
    expect(await pendingMerges(s)()).toEqual([
      { worktree_id: 'x', run_id: 'run_x', branch: 'ancile/x-x', interrupted: true },
    ]);
  });

  it('does not start a git process on every look: what git said is kept for a minute', async () => {
    let now = 1_000;
    const { s, asked } = source([rec('a')], { run_a: 'completed' });
    const read = pendingMerges(s, () => now);
    await read();
    await read();
    await read();
    expect(asked).toEqual(['a']);
    now += 61_000;
    await read();
    expect(asked).toEqual(['a', 'a']);
  });
});
