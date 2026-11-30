/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: what the card says
 *  Ref      |  worktrees/service.ts · RP2a item 4, RP2c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read a worktree record and answer the questions its
 *           |  card asks: how much changed, is it in any other
 *           |  branch, which files did something else touch, and
 *           |  which buttons are offered. Kept out of service.ts so
 *           |  that file stays under its line limit.
 *  How      |  Plain functions over a record; the git questions go
 *           |  through gitwork.ts, the copy's through snapshot.ts.
 * ------------------------------------------------------------------
 */

import { WORKTREE_NOT_SANDBOX, type WorktreeCard, type WorktreeChanges } from '@nvx/contracts';
import * as extras from './extras';
import * as gw from './gitwork';
import { exists } from './names';
import { manifestOf, changesOf as snapChanges } from './snapshot';
import { cardTarget, mergeBlocked } from './target';
import type { WorktreeRecord } from './types';

/** The branch's work is in the folder's current branch, or in the branch the run started from. */
export async function isMerged(rec: WorktreeRecord, tip: string): Promise<boolean> {
  const root = rec.repo_root as string;
  if (await gw.isAncestor(root, tip, 'HEAD')) return true;
  if (rec.base_branch && (await gw.tipOf(root, rec.base_branch)))
    return gw.isAncestor(root, tip, rec.base_branch);
  return false;
}

/** Files a copy changed that the project folder also changed since the copy was made. */
export async function snapshotOverlap(rec: WorktreeRecord, mine: string[]): Promise<string[]> {
  if (!rec.manifest || !mine.length || !(await exists(rec.project_dir))) return [];
  const there = snapChanges(rec.manifest, await manifestOf(rec.project_dir));
  const theirs = new Set([...there.added, ...there.changed, ...there.removed]);
  return mine.filter((f) => theirs.has(f));
}

export async function changesOf(rec: WorktreeRecord): Promise<WorktreeChanges | null> {
  if (rec.mode === 'snapshot') {
    if (!rec.manifest || rec.dir_removed) return null;
    const mine = snapChanges(rec.manifest, await manifestOf(rec.dir));
    const names = [...mine.added, ...mine.changed, ...mine.removed];
    const overlap = rec.state === 'merged' ? [] : await snapshotOverlap(rec, names);
    return {
      files: names.length,
      additions: null,
      deletions: null,
      commits: 0,
      uncommitted: names.length > 0,
      unmerged: names.length > 0 && rec.state !== 'merged',
      overlap,
    };
  }
  const root = rec.repo_root as string;
  const tip = rec.branch ? await gw.tipOf(root, rec.branch) : null;
  if (!tip || !rec.base_sha) return null;
  const base = rec.base_sha;
  // These read git and do not depend on each other, so they run together (each call is a process start).
  const [commits, size, dirty, since] = await Promise.all([
    gw.countBetween(root, base, tip),
    gw.sizeBetween(root, base, tip),
    (async () => !rec.dir_removed && (await exists(rec.dir)) && (await gw.isDirty(rec.dir, rec.links)))(),
    // What the project folder's branch changed since this run's start (a stacked run starts from another's work).
    gw.mergeBase(root, base, 'HEAD'),
  ]);
  const merged = commits > 0 && (await isMerged(rec, tip));
  const mine = merged || commits === 0 ? [] : await gw.changedBetween(root, base, tip);
  const theirs = mine.length
    ? new Set(await gw.changedBetween(root, since ?? base, 'HEAD'))
    : new Set<string>();
  return {
    files: size.files,
    additions: size.additions,
    deletions: size.deletions,
    commits,
    uncommitted: dirty,
    unmerged: !merged && (commits > 0 || dirty),
    overlap: mine.filter((f) => theirs.has(f)),
  };
}

export async function toCard(rec: WorktreeRecord): Promise<WorktreeCard> {
  const status = rec.state === 'active' ? (rec.end ?? 'running') : rec.state;
  const hidden =
    status === 'running' || status === 'discarded' || (rec.dir_removed && rec.mode === 'snapshot');
  const changes = hidden ? null : await changesOf(rec).catch(() => null);
  const offers: WorktreeCard['offers'] = [];
  if (status === 'finished' || status === 'interrupted' || status === 'kept') {
    offers.push('review');
    if (changes && (changes.commits > 0 || changes.files > 0)) offers.push('merge');
    if (status !== 'kept' && changes && (changes.commits > 0 || changes.files > 0)) offers.push('keep');
    offers.push('discard');
  }
  if (rec.setup.state === 'needs_approval' && status !== 'discarded') offers.push('setup');
  // RP2c: where Merge goes, and why it cannot go now. Only worked out when Merge is on offer.
  const merging = offers.includes('merge') && rec.mode === 'worktree' && rec.repo_root;
  const merge_target = merging ? await cardTarget(rec).catch(() => null) : null;
  const merge_blocked = merging ? await mergeBlocked(rec.repo_root as string).catch(() => null) : null;
  return {
    id: rec.id,
    run_id: rec.run_id,
    engine: rec.engine,
    model: rec.model,
    mode: rec.mode,
    status,
    branch: rec.branch,
    base_branch: rec.base_branch,
    base_sha: rec.base_sha,
    path: rec.folder,
    rel: rec.rel,
    project_dir: rec.project_dir,
    created_at: rec.created_at,
    ended_at: rec.ended_at,
    setup: rec.setup,
    notes: rec.notes,
    changes,
    layout: rec.layout,
    resources: Object.keys(rec.env),
    overlaps: rec.overlaps,
    queue: extras.queueView(rec),
    merge_target,
    merge_blocked,
    seam: rec.seam ?? null,
    finishing_later:
      rec.cleanup_pending && !rec.dir_removed
        ? 'Some files in this run\u2019s folder are still in use, so NVX Ancile will finish removing it on the next daily pass.'
        : null,
    offers: [...offers, ...extras.moreOffers(rec, status, changes)],
    not_sandbox: WORKTREE_NOT_SANDBOX,
  };
}
