/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: review, merge preview, merge, discard
 *  Ref      |  worktrees/service.ts · RP2a item 4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the card's buttons do when a run ends. Kept out
 *           |  of service.ts so that file stays under its line limit.
 *  How      |  Plain functions over the service (`OpsHost`).
 * ------------------------------------------------------------------
 */

import { rm } from 'node:fs/promises';
import type { WorktreeCard, WorktreeChanges, WorktreeMergePreview, WorktreeReview } from '@nvx/contracts';
import { compareBranches } from '../repos/compare';
import { mergeInto, previewMerge } from '../repos/merge';
import * as gw from './gitwork';
import { exists } from './names';
import { applyChanges, changesOf, manifestOf } from './snapshot';
import type { WorktreeStore } from './store';
import { cardTarget, mergeBlocked, mergeIntoOther, overlapWith, pickTarget, previewInto } from './target';
import { worktreeErrors as E, type WorktreeRecord } from './types';

/** The parts of the service these functions use. */
export interface OpsHost {
  store: WorktreeStore;
  deps: {
    checkpoint?(c: { runId: string; folder: string; engine: string; model: string | null }): Promise<void>;
  };
  emptyHooks: string;
  iso(): string;
  must(id: string): Promise<WorktreeRecord>;
  settle(rec: WorktreeRecord): Promise<WorktreeRecord>;
  changesOf(rec: WorktreeRecord): Promise<WorktreeChanges | null>;
  snapshotOverlap(rec: WorktreeRecord, mine: string[]): Promise<string[]>;
  removeFolder(rec: WorktreeRecord): Promise<void>;
}

export async function review(h: OpsHost, rec: WorktreeRecord): Promise<WorktreeReview> {
  if (rec.mode === 'snapshot') {
    const mine = rec.manifest
      ? changesOf(rec.manifest, await manifestOf(rec.dir))
      : { added: [], changed: [], removed: [] };
    const files = [
      ...mine.added.map((path) => ({ path, status: 'A', additions: null, deletions: null })),
      ...mine.changed.map((path) => ({ path, status: 'M', additions: null, deletions: null })),
      ...mine.removed.map((path) => ({ path, status: 'D', additions: null, deletions: null })),
    ];
    return { id: rec.id, files: files.slice(0, 300), more: Math.max(0, files.length - 300), commits: [] };
  }
  const root = rec.repo_root as string;
  const cmp = await compareBranches(root, rec.base_sha as string, rec.branch as string);
  return {
    id: rec.id,
    files: cmp.files.map((f) => ({
      path: f.path,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
    })),
    more: cmp.truncated ? 1 : 0,
    commits: cmp.commits_ahead.map((c) => ({
      sha: c.sha,
      subject: c.subject,
      who: c.authorship?.author ?? null,
    })),
  };
}

/** What Merge would do, with the base check, before anything moves. `into` is the branch the person is looking at. */
export async function mergePreview(h: OpsHost, id: string, into?: string): Promise<WorktreeMergePreview> {
  const rec = await h.settle(await h.must(id));
  const changes = await h.changesOf(rec);
  const overlap = changes?.overlap ?? [];
  if (rec.mode === 'snapshot')
    return {
      id,
      into: null,
      state: changes && changes.files ? 'clean' : 'up_to_date',
      conflicts: [],
      overlap,
      commits: 0,
      message: changes?.files ? null : 'There is nothing to copy back.',
    };
  const root = rec.repo_root as string;
  const blocked = await mergeBlocked(root);
  if (blocked)
    return { id, into: null, state: 'unknown', conflicts: [], overlap, commits: 0, message: blocked };
  const head = await gw.headOf(root);
  const started = (await cardTarget(rec))?.started_on;
  if (into && started && into === started && head?.branch !== started) {
    // The branch the run started from is not the one the folder is on: read it without checking it out.
    const p = await previewInto(root, started, rec.branch as string);
    return { id, into: started, ...p, overlap: await overlapWith(rec, root, started) };
  }
  const p = await previewMerge(root, head?.branch ?? null, rec.branch as string);
  const moved =
    head?.branch && started
      ? `This run started on ${started}; your folder is on ${head.branch} now. Choose which branch to merge into.`
      : null;
  return {
    id,
    into: p.into,
    state: p.state,
    conflicts: p.conflicts,
    overlap,
    commits: p.commits,
    message: p.message ?? moved,
  };
}

export async function merge(
  h: OpsHost,
  rec: WorktreeRecord,
  acknowledge: boolean,
  into?: string,
): Promise<{ output: string; conflicts: string[] }> {
  if (rec.state === 'merged' || rec.state === 'discarded')
    return { output: 'Already merged.', conflicts: [] };
  if (rec.mode === 'snapshot') return mergeSnapshot(h, rec, acknowledge);
  const root = rec.repo_root as string;
  const op = await gw.currentOperation(root);
  if (op) throw E.busy(op);
  // Where it goes: the branch it started from or the one the folder is on, and the person says which when they differ.
  const plan = await pickTarget(rec, root, into);
  if (!rec.dir_removed && (await exists(rec.dir))) {
    await gw
      .commitWork(
        rec.dir,
        rec.links,
        `Run work: ${(rec.branch ?? '').replace(/^ancile\/[a-z0-9]+-/, '').replace(/-/g, ' ')}`,
        {
          run: rec.run_id,
          engine: rec.engine,
          model: rec.model,
        },
        h.emptyHooks,
      )
      .catch(() => undefined);
  }
  const overlap = plan.current
    ? ((await h.changesOf(rec))?.overlap ?? [])
    : await overlapWith(rec, root, plan.branch);
  if (overlap.length && !acknowledge) throw E.overlap(overlap);
  const out = plan.current
    ? await mergeInto(root, rec.branch as string)
    : await mergeIntoOther(root, plan.branch, rec.branch as string, h.store.root, rec.id);
  if (!out.conflicts.length) {
    rec.state = 'merged';
    rec.decided_at = h.iso();
    await h.store.put(rec);
  }
  return out;
}

async function mergeSnapshot(
  h: OpsHost,
  rec: WorktreeRecord,
  acknowledge: boolean,
): Promise<{ output: string; conflicts: string[] }> {
  if (!(await exists(rec.dir))) throw E.gone(rec.dir);
  if (!(await exists(rec.project_dir))) throw E.gone(rec.project_dir);
  const mine = changesOf(rec.manifest ?? {}, await manifestOf(rec.dir));
  const names = [...mine.added, ...mine.changed, ...mine.removed];
  const overlap = await h.snapshotOverlap(rec, names);
  if (overlap.length && !acknowledge) throw E.overlap(overlap);
  // One click undoes it: the undo store holds the folder as it is before anything is copied back.
  await h.deps.checkpoint?.({
    runId: rec.run_id,
    folder: rec.project_dir,
    engine: rec.engine,
    model: rec.model,
  });
  const n = await applyChanges(rec.dir, rec.project_dir, mine);
  rec.state = 'merged';
  rec.decided_at = h.iso();
  await h.store.put(rec);
  return { output: `Copied ${n} file${n === 1 ? '' : 's'} back into your folder.`, conflicts: [] };
}

export async function discard(h: OpsHost, rec: WorktreeRecord, confirm: boolean): Promise<void> {
  if (rec.state === 'discarded') return;
  const changes = await h.changesOf(rec).catch(() => null);
  if (changes?.unmerged && !confirm) throw E.unmerged(changes.commits, changes.uncommitted);
  if (rec.mode === 'worktree' && rec.repo_root && rec.branch) {
    rec.discarded_tip = await gw.tipOf(rec.repo_root, rec.branch);
    await h.removeFolder(rec);
    // The work is still in git under this name's commit; the id is kept in the record for a way back. A folder that
    // is still held keeps its branch until the next daily pass has removed it (git will not drop a branch in use).
    if (!rec.cleanup_pending) await gw.g(rec.repo_root, ['branch', '-D', rec.branch], { timeoutMs: 20_000 });
  } else await h.removeFolder(rec);
  rec.state = 'discarded';
  rec.decided_at = h.iso();
  await h.store.put(rec);
}
