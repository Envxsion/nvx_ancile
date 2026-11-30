/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: which branch Merge goes into
 *  Ref      |  RP2c item 3 · repos/merge.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A run's work belongs in the branch it started from.
 *           |  The project folder may have moved to another branch
 *           |  since, so the card asks which one, and Merge can send
 *           |  the work to either without moving the folder. A merge,
 *           |  rebase, cherry-pick or revert half done in the folder
 *           |  refuses with its reason.
 *  How      |  `pickTarget` decides from the base branch the record
 *           |  holds, the branch the folder is on, and what the
 *           |  person chose. Merging into the branch the folder is
 *           |  on is RP1a's merge. Merging into the other one checks
 *           |  that branch out in a short-lived folder of its own
 *           |  (never the person's), merges there, and removes the
 *           |  folder; a merge that stops on conflicts is aborted
 *           |  there, so nothing is left half done anywhere.
 *  Note     |  `previewInto` is `git merge-tree` against the chosen
 *           |  branch (Git 2.38 or newer, as RP1a's preview).
 * ------------------------------------------------------------------
 */

import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gitVersion } from '../repos/git';
import type { MergeOutcome } from '../repos/merge';
import * as gw from './gitwork';
import { worktreeErrors as E, type WorktreeRecord } from './types';

export interface TargetPlan {
  branch: string;
  /** The folder is on it: the plain merge applies. */
  current: boolean;
}

/** The branch the run started from, when it still exists. */
async function startedOn(rec: WorktreeRecord, root: string): Promise<string | null> {
  return rec.base_branch && (await gw.tipOf(root, rec.base_branch)) ? rec.base_branch : null;
}

/** What the card asks when the folder has moved: both branches, or null when there is nothing to choose. */
export async function cardTarget(
  rec: WorktreeRecord,
): Promise<{ started_on: string; now_on: string | null } | null> {
  if (rec.mode !== 'worktree' || !rec.repo_root) return null;
  const started = await startedOn(rec, rec.repo_root);
  const now = (await gw.headOf(rec.repo_root))?.branch ?? null;
  return started && now !== started ? { started_on: started, now_on: now } : null;
}

/** Why Merge cannot be pressed now (a half done merge, rebase, cherry-pick or revert), in words; else null. */
export async function mergeBlocked(root: string): Promise<string | null> {
  const op = await gw.currentOperation(root);
  if (!op) return null;
  const e = E.busy(op);
  return `${e.title}. ${e.hint}`;
}

/** Where a merge goes. Throws when the folder has moved and the person has not said which. */
export async function pickTarget(rec: WorktreeRecord, root: string, into?: string): Promise<TargetPlan> {
  const now = (await gw.headOf(root))?.branch ?? null;
  const started = await startedOn(rec, root);
  if (into) {
    if (into === now) return { branch: now, current: true };
    if (into === started) return { branch: started, current: false };
    throw E.chooseTarget(started ?? now ?? into, now);
  }
  if (!now) throw E.noBranch();
  if (started && started !== now) throw E.chooseTarget(started, now);
  return { branch: now, current: true };
}

/** Files this run changed that the target changed too since the run started (the base check, for a branch that is not checked out). */
export async function overlapWith(rec: WorktreeRecord, root: string, target: string): Promise<string[]> {
  if (!rec.branch || !rec.base_sha) return [];
  const tip = await gw.tipOf(root, rec.branch);
  if (!tip) return [];
  const mine = await gw.changedBetween(root, rec.base_sha, tip);
  if (!mine.length) return [];
  const since = (await gw.mergeBase(root, rec.base_sha, target)) ?? rec.base_sha;
  const theirs = new Set(await gw.changedBetween(root, since, target));
  return mine.filter((f) => theirs.has(f));
}

export interface IntoPreview {
  state: 'clean' | 'fast_forward' | 'conflicts' | 'up_to_date' | 'unknown' | 'unrelated';
  conflicts: string[];
  commits: number;
  message: string | null;
}

/** What merging `branch` into `target` would do, without checking `target` out. */
export async function previewInto(root: string, target: string, branch: string): Promise<IntoPreview> {
  const count = await gw.g(root, ['rev-list', '--count', `${target}..${branch}`], { timeoutMs: 15_000 });
  const commits = count.code === 0 ? Number(count.stdout.trim()) || 0 : 0;
  if (commits === 0)
    return { state: 'up_to_date', conflicts: [], commits: 0, message: `${target} already has everything.` };
  const ff = await gw.g(root, ['merge-base', '--is-ancestor', target, branch], { timeoutMs: 10_000 });
  if (ff.code === 0) return { state: 'fast_forward', conflicts: [], commits, message: null };
  const v = await gitVersion();
  if (!v || v.major < 2 || (v.major === 2 && v.minor < 38))
    return { state: 'unknown', conflicts: [], commits, message: 'Update Git to preview conflicts' };
  const r = await gw.g(
    root,
    ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', target, branch],
    { timeoutMs: 30_000, maxBytes: 4 * 1024 * 1024 },
  );
  if (r.code === 0) return { state: 'clean', conflicts: [], commits, message: null };
  if (r.code === 1) {
    const names = [...new Set(r.stdout.split('\0').slice(1).filter(Boolean))];
    return { state: 'conflicts', conflicts: names, commits, message: null };
  }
  if (/unrelated histories/i.test(r.stderr))
    return {
      state: 'unrelated',
      conflicts: [],
      commits,
      message: `${branch} and ${target} share no history.`,
    };
  return { state: 'unknown', conflicts: [], commits, message: 'Git could not preview this merge.' };
}

/**
 * Merge `branch` into `target` while the folder is on another branch: `target` is checked out in a folder of its own
 * for the length of the merge. Conflicts abort it there and are reported; nothing is left half done.
 */
export async function mergeIntoOther(
  root: string,
  target: string,
  branch: string,
  tmpRoot: string,
  id: string,
): Promise<MergeOutcome> {
  const tmp = join(tmpRoot, `merge-${id.slice(3, 9)}`);
  await rm(tmp, { recursive: true, force: true });
  const add = await gw.g(root, ['worktree', 'add', '--quiet', tmp, target], { timeoutMs: 120_000 });
  if (add.code !== 0) throw E.targetBusy(target, add.stderr);
  try {
    const named = (await gw.g(tmp, ['config', 'user.name'], { timeoutMs: 5_000 })).stdout.trim();
    const identity = named ? [] : ['-c', 'user.name=NVX Ancile', '-c', 'user.email=ancile@localhost'];
    const done = await gw.g(tmp, [...identity, 'merge', '--no-edit', branch], { timeoutMs: 120_000 });
    if (done.code === 0) return { output: done.stdout.trim().slice(0, 4_000), conflicts: [] };
    const files = (
      await gw.g(tmp, ['diff', '--name-only', '--diff-filter=U', '-z'], { timeoutMs: 10_000 })
    ).stdout
      .split('\0')
      .filter(Boolean);
    await gw.g(tmp, ['merge', '--abort'], { timeoutMs: 30_000 });
    if (!files.length) throw E.unreadable((done.stderr || done.stdout).trim());
    return {
      output: `The merge into ${target} stopped on conflicts, so nothing changed there. Switch your folder to ${target} and merge from the repository panel to settle them side by side.`,
      conflicts: files,
    };
  } finally {
    await gw.g(root, ['worktree', 'remove', '--force', tmp], { timeoutMs: 60_000 });
    await gw.g(root, ['worktree', 'prune'], { timeoutMs: 20_000 });
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}
