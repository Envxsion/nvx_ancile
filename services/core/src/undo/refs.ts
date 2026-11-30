/**
 * ------------------------------------------------------------------
 *  Title    |  The project's own git, before and after a run
 *  Ref      |  spec LB5 (item 5) · repos/git.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A run that commits, moves a branch, resets or switches
 *           |  branches changes the project's own git, which the
 *           |  shadow store never touches. Before a run Undo records the
 *           |  project's HEAD, current branch and branch tips; after it,
 *           |  Undo can say what changed and, when the person agrees,
 *           |  put the refs back.
 *  How      |  `recordRefs` reads with `rev-parse`, `symbolic-ref` and
 *           |  `for-each-ref` (read-only, no locks). `planRefs` compares
 *           |  the record with now: a branch that moved on (commits the
 *           |  run made), one the run created, one it deleted, a branch
 *           |  switch. A commit that is already on a remote-tracking
 *           |  branch was pushed: it is named as not undone and its
 *           |  branch is left alone. `applyRefs` moves a branch with
 *           |  `update-ref` (only if it is still where the plan saw it),
 *           |  points HEAD at the recorded branch with `symbolic-ref`
 *           |  and brings the index in line with `reset --mixed`, which
 *           |  never touches a file.
 *  Note     |  Nothing here runs unless the folder is a git repository,
 *           |  and nothing is changed without the person's yes: the
 *           |  plan is shown first. A merge, rebase, cherry-pick or
 *           |  revert in progress stops it with a plain line.
 * ------------------------------------------------------------------
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { operationOf, runGit } from '../repos/git';

export interface RefsRecord {
  /** The commit HEAD points at; null in a repository with no commits. */
  head: string | null;
  /** The branch HEAD is on (`refs/heads/main`); null when detached. */
  branch: string | null;
  /** Every local branch and where it was. */
  tips: Record<string, string>;
}

export interface RefChange {
  kind: 'moved' | 'created' | 'deleted' | 'switched';
  /** The branch name without `refs/heads/`. */
  name: string;
  from: string | null;
  to: string | null;
  /** Commits the run made on this branch. */
  commits?: number;
  /** Of those, how many are already on a remote-tracking branch. */
  pushed?: number;
}

export interface RefsPlan {
  changes: RefChange[];
  /** What cannot be put back, in words ("2 commits already pushed to origin/main"). */
  not_undone: string[];
  /** Why nothing can be done now, when something is half done in the repository. */
  blocked: string | null;
}

const READ = { timeoutMs: 15_000 };

/** Is `dir` a git repository's top folder (it has a `.git`)? The project's own, read only. */
export const hasOwnGit = (dir: string) => existsSync(join(dir, '.git'));

export async function recordRefs(dir: string): Promise<RefsRecord | null> {
  if (!hasOwnGit(dir)) return null;
  const head = await runGit(dir, ['--no-optional-locks', 'rev-parse', '--verify', '-q', 'HEAD'], READ);
  const sym = await runGit(dir, ['--no-optional-locks', 'symbolic-ref', '-q', 'HEAD'], READ);
  const refs = await runGit(
    dir,
    ['--no-optional-locks', 'for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads'],
    READ,
  );
  if (refs.code !== 0) return null;
  const tips: Record<string, string> = {};
  for (const line of refs.stdout.split('\n')) {
    const [name, sha] = line.split('\0');
    if (name && sha) tips[name] = sha;
  }
  return {
    head: head.code === 0 ? head.stdout.trim() : null,
    branch: sym.code === 0 ? sym.stdout.trim() : null,
    tips,
  };
}

const short = (ref: string) => ref.replace(/^refs\/heads\//, '');
const n = (s: string) => Number(s.trim()) || 0;

export async function planRefs(dir: string, before: RefsRecord): Promise<RefsPlan> {
  const now = await recordRefs(dir);
  const plan: RefsPlan = { changes: [], not_undone: [], blocked: null };
  if (!now) return plan;
  const op = await operationOf(dir).catch(() => null);
  if (op) plan.blocked = `A ${op} is half done in this repository. Finish or abort it, then undo again.`;
  for (const [ref, tip] of Object.entries(before.tips)) {
    const cur = now.tips[ref];
    if (cur === undefined) {
      plan.changes.push({ kind: 'deleted', name: short(ref), from: null, to: tip });
    } else if (cur !== tip) {
      const total = await runGit(dir, ['rev-list', '--count', `${tip}..${cur}`], READ);
      const open = await runGit(dir, ['rev-list', '--count', `${tip}..${cur}`, '--not', '--remotes'], READ);
      const commits = total.code === 0 ? n(total.stdout) : 0;
      const unpushed = open.code === 0 ? n(open.stdout) : commits;
      const pushed = Math.max(0, commits - unpushed);
      if (pushed > 0) {
        plan.not_undone.push(
          `${pushed} ${pushed === 1 ? 'commit' : 'commits'} already pushed from ${short(ref)}`,
        );
        continue;
      }
      plan.changes.push({ kind: 'moved', name: short(ref), from: cur, to: tip, commits, pushed: 0 });
    }
  }
  for (const [ref, tip] of Object.entries(now.tips))
    if (before.tips[ref] === undefined) {
      const open = await runGit(dir, ['rev-list', '--count', tip, '--not', '--remotes'], READ);
      // A new branch whose commits are all on a remote was pushed; leave it.
      if (open.code === 0 && n(open.stdout) === 0) {
        plan.not_undone.push(`the branch ${short(ref)} (already pushed)`);
        continue;
      }
      plan.changes.push({ kind: 'created', name: short(ref), from: tip, to: null });
    }
  if (before.branch && now.branch !== before.branch)
    plan.changes.push({ kind: 'switched', name: short(before.branch), from: now.branch, to: before.branch });
  return plan;
}

export interface RefsApplied {
  applied: RefChange[];
  failed: { name: string; why: string }[];
}

/** Do what the plan says. A branch moves only if it is still where the plan saw it. */
export async function applyRefs(dir: string, plan: RefsPlan, before: RefsRecord): Promise<RefsApplied> {
  const out: RefsApplied = { applied: [], failed: [] };
  if (plan.blocked) {
    for (const c of plan.changes) out.failed.push({ name: c.name, why: plan.blocked });
    return out;
  }
  let moved = false;
  for (const c of plan.changes) {
    const ref = `refs/heads/${c.name}`;
    let r: Awaited<ReturnType<typeof runGit>> | null = null;
    if (c.kind === 'moved' && c.to && c.from)
      r = await runGit(dir, ['update-ref', '-m', 'NVX Ancile undo', ref, c.to, c.from], READ);
    else if (c.kind === 'deleted' && c.to)
      r = await runGit(
        dir,
        ['update-ref', '-m', 'NVX Ancile undo', ref, c.to, '0000000000000000000000000000000000000000'],
        READ,
      );
    else if (c.kind === 'created' && c.from) r = await runGit(dir, ['update-ref', '-d', ref, c.from], READ);
    if (r) {
      if (r.code === 0) {
        out.applied.push(c);
        moved = true;
      } else out.failed.push({ name: c.name, why: (r.stderr || r.stdout).trim().slice(0, 200) });
    }
  }
  const sw = plan.changes.find((c) => c.kind === 'switched');
  if (sw && before.branch) {
    const r = await runGit(dir, ['symbolic-ref', 'HEAD', before.branch], READ);
    if (r.code === 0) {
      out.applied.push(sw);
      moved = true;
    } else out.failed.push({ name: sw.name, why: (r.stderr || r.stdout).trim().slice(0, 200) });
  }
  // The files are already back; bring the index in line with HEAD (a mixed reset never touches a file).
  if (moved) await runGit(dir, ['reset', '-q', '--mixed'], { timeoutMs: 30_000 }).catch(() => undefined);
  return out;
}
