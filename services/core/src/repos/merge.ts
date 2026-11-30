/**
 * ------------------------------------------------------------------
 *  Title    |  Merge with a preview
 *  Ref      |  DESIGN.md §17 · RP1a item 2 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Merge one branch into the current one, with the files
 *           |  that would conflict listed before anything is touched,
 *           |  and a clear stopped state with Abort when it does
 *           |  conflict.
 *  How      |  `git merge-tree --write-tree --name-only --no-messages
 *           |  -z HEAD <branch>` runs the real merge in memory: exit 0
 *           |  is clean, exit 1 lists the conflicting files, and the
 *           |  work tree is never touched. It needs Git 2.38 or newer;
 *           |  older Git says "Update Git to preview conflicts" and the
 *           |  merge itself still works. A merge that stops leaves git's
 *           |  own merge state, which the panel reads as `operation`.
 *  Note     |  Idea from GitHub Desktop's merge-tree preview (MIT);
 *           |  written here, not copied.
 * ------------------------------------------------------------------
 */

import { AncileError, type MergePreview } from '@nvx/contracts';
import { gitFailed, gitVersion, operationOf, requireCommit, runGit, safeRef } from './git';

const MIN_MAJOR = 2;
const MIN_MINOR = 38;

/** What a merge or a pull-with-merge did: it finished, or it stopped on these files. */
export interface MergeOutcome {
  output: string;
  /** Files with conflicts when the merge stopped half way; empty when it finished. */
  conflicts: string[];
}

export async function conflictedFiles(root: string): Promise<string[]> {
  const r = await runGit(root, ['diff', '--name-only', '--diff-filter=U', '-z'], { timeoutMs: 10_000 });
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : [];
}

/**
 * Read the end of a git command that may stop on conflicts. Conflicts are an outcome the person can see and abort,
 * not an error; any other failure is git's own words with a fix.
 */
export async function finishMerge(
  root: string,
  args: string[],
  r: { code: number; stdout: string; stderr: string },
): Promise<MergeOutcome> {
  if (r.code === 0) return { output: r.stdout.trim().slice(0, 4_000), conflicts: [] };
  if ((await operationOf(root)) === 'merge') {
    const files = await conflictedFiles(root);
    return { output: (r.stdout || r.stderr).trim().slice(0, 4_000), conflicts: files };
  }
  throw gitFailed(args, r);
}

export async function previewMerge(
  root: string,
  into: string | null,
  branchName: string,
  readVersion: typeof gitVersion = gitVersion,
): Promise<MergePreview> {
  const branch = safeRef(branchName);
  await requireCommit(root, branch);
  const base = { branch, into, supported: true, message: null, git_version: null as string | null };
  const count = await runGit(root, ['rev-list', '--count', `HEAD..${branch}`], { timeoutMs: 15_000 });
  const commits = count.code === 0 ? Number(count.stdout.trim()) || 0 : 0;
  if (commits === 0)
    return {
      ...base,
      state: 'up_to_date',
      conflicts: [],
      commits: 0,
      message: `${into ?? 'This branch'} already has everything in ${branch}.`,
    };
  const ff = await runGit(root, ['merge-base', '--is-ancestor', 'HEAD', branch], { timeoutMs: 10_000 });
  const v = await readVersion();
  if (!v || v.major < MIN_MAJOR || (v.major === MIN_MAJOR && v.minor < MIN_MINOR))
    return {
      ...base,
      supported: false,
      message: 'Update Git to preview conflicts',
      git_version: v?.text ?? null,
      state: ff.code === 0 ? 'fast_forward' : 'unknown',
      conflicts: [],
      commits,
    };
  const withVersion = { ...base, git_version: v.text };
  // A fast-forward cannot conflict, and merge-tree would only repeat that.
  if (ff.code === 0) return { ...withVersion, state: 'fast_forward', conflicts: [], commits };
  const r = await runGit(
    root,
    ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', branch],
    {
      timeoutMs: 30_000,
      maxBytes: 4 * 1024 * 1024,
    },
  );
  if (r.code === 0) return { ...withVersion, state: 'clean', conflicts: [], commits };
  if (r.code === 1) {
    // <tree id> NUL then one NUL-terminated name per conflicted file.
    const names = [...new Set(r.stdout.split('\0').slice(1).filter(Boolean))];
    return { ...withVersion, state: 'conflicts', conflicts: names, commits };
  }
  if (/unrelated histories/i.test(r.stderr))
    return {
      ...withVersion,
      state: 'unrelated',
      conflicts: [],
      commits,
      message: `${branch} and this branch share no history, so git will not merge them.`,
    };
  return {
    ...withVersion,
    state: 'unknown',
    conflicts: [],
    commits,
    message: 'Git could not preview this merge.',
  };
}

/** Merge a branch into the current one. Conflicts stop it half way, with Abort available. */
export async function mergeInto(root: string, branchName: string): Promise<MergeOutcome> {
  const branch = safeRef(branchName);
  await requireCommit(root, branch);
  const args = ['merge', '--no-edit', branch];
  return finishMerge(root, args, await runGit(root, args, { timeoutMs: 60_000 }));
}

/** Give up a merge, rebase, cherry-pick or revert that stopped, putting the branch back as it was. */
export async function abortMerge(root: string): Promise<string> {
  const op = await operationOf(root);
  if (!op)
    throw new AncileError({
      code: 'repo.no_merge',
      title: 'There is no merge to abort',
      hint: 'A merge that stopped on conflicts can be aborted. Nothing is half done here.',
      status: 409,
      errorClass: 'permanent',
    });
  const args = [op, '--abort'];
  const r = await runGit(root, args, { timeoutMs: 30_000 });
  if (r.code !== 0) throw gitFailed(args, r);
  return `The ${op} was aborted. Your branch is as it was before.`;
}
