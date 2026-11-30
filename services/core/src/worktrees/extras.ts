/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: pause, stack, queue, confirm
 *  Ref      |  RP2a items 6, 8, 9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The buttons the card gains when runs overlap or wait
 *           |  in line: Pause this run, Move it onto the other run's
 *           |  branch, Add to the merge queue, and the yes to what
 *           |  the queue is waiting on.
 *  How      |  `run` does one of them for a record. Stacking takes
 *           |  the other run's work into this run's own worktree by
 *           |  a merge (never a rebase), after saving this run's
 *           |  work, and stops without changing anything when the
 *           |  two conflict.
 * ------------------------------------------------------------------
 */

import type { WorktreeAction, WorktreeCard, WorktreeChanges, WorktreeQueue } from '@nvx/contracts';
import * as gw from './gitwork';
import type { PlaceHost } from './place';
import { commitFor } from './place';
import { confirm, drain, enqueue, type QueueHost } from './queue';
import { workSnapshot } from './snap';
import { worktreeErrors as E, type WorktreeRecord } from './types';

export interface ExtrasHost extends QueueHost, Omit<PlaceHost, 'deps'> {
  must(id: string): Promise<WorktreeRecord>;
}

const ID = ['-c', 'user.name=NVX Ancile', '-c', 'user.email=ancile@localhost', '-c', 'commit.gpgsign=false'];

export function queueView(rec: WorktreeRecord): WorktreeQueue | null {
  const q = rec.queue;
  if (!q) return null;
  return {
    state: q.state,
    position: null,
    joins: q.joins.map((j) => ({
      path: j.path,
      hunks: j.hunks,
      preview: `${j.hunks} place${j.hunks === 1 ? '' : 's'} where both sides added lines`,
    })),
    conflicts: q.conflicts,
    approval: q.approval,
    output_tail: q.output_tail,
    note: q.note,
  };
}

/** The buttons beyond review, merge, keep, discard and setup. */
export function moreOffers(
  rec: WorktreeRecord,
  status: WorktreeCard['status'],
  changes: WorktreeChanges | null,
): WorktreeCard['offers'] {
  const out: WorktreeCard['offers'] = [];
  const open = status === 'running' || status === 'finished' || status === 'interrupted' || status === 'kept';
  if (rec.overlaps.length && open && rec.mode === 'worktree') out.push('stack');
  if (rec.overlaps.length && status === 'running') out.push('pause');
  const blocked =
    !rec.queue || ['needs_resolution', 'checks_failed', 'merged_checks_failed'].includes(rec.queue.state);
  if (
    rec.mode === 'worktree' &&
    status !== 'running' &&
    status !== 'merged' &&
    status !== 'discarded' &&
    changes &&
    changes.commits > 0 &&
    blocked
  )
    out.push('queue');
  if (rec.queue && (rec.queue.state === 'needs_confirm' || rec.queue.state === 'merged_checks_failed'))
    out.push('confirm');
  return out;
}

export async function run(h: ExtrasHost, rec: WorktreeRecord, action: WorktreeAction): Promise<void> {
  switch (action.op) {
    case 'pause':
      await h.deps.pauseRun?.(rec.run_id);
      return;
    case 'stack':
      return stack(h, rec, action.onto_run);
    case 'queue':
      return enqueue(h, rec, action.into);
    case 'confirm':
      if (rec.queue?.state === 'merged_checks_failed') {
        rec.queue.state = 'merged';
        await h.store.put(rec);
        if (rec.repo_root) await drain(h, rec.repo_root);
        return;
      }
      return confirm(h, rec);
  }
}

/** Take another run's work into this run's worktree by a merge. Nothing changes if the two conflict. */
async function stack(h: ExtrasHost, rec: WorktreeRecord, ontoRun: string): Promise<void> {
  const root = rec.repo_root;
  if (rec.mode !== 'worktree' || !root) throw E.notFound();
  const other = (await h.store.all()).find(
    (r) => r.run_id === ontoRun && r.mode === 'worktree' && r.state === 'active' && !r.dir_removed,
  );
  const sha = other ? await commitFor(h)(other) : await workSnapshot(root, [], h.scratch);
  if (!sha) throw E.notFound();
  await gw
    .commitWork(
      rec.dir,
      rec.links,
      'Checkpoint before stacking',
      { run: rec.run_id, engine: rec.engine, model: rec.model },
      h.emptyHooks,
    )
    .catch(() => undefined);
  const merged = await gw.g(rec.dir, [...ID, 'merge', '--no-edit', sha]);
  if (merged.code !== 0) {
    const files = (await gw.g(rec.dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout
      .split('\0')
      .filter(Boolean);
    await gw.g(rec.dir, ['merge', '--abort']);
    throw E.stackConflicts(files);
  }
  rec.base_sha = sha;
  rec.layout = { kind: 'stacked', on: ontoRun, why: "You moved it onto the other run's branch." };
  rec.overlaps = rec.overlaps.filter((o) => o.run_id !== ontoRun);
  await h.store.put(rec);
}
