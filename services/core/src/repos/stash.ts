/**
 * ------------------------------------------------------------------
 *  Title    |  Stash on switch
 *  Ref      |  DESIGN.md §17 · RP1a item 4 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Switching branch with changes in the folder asks what
 *           |  to do with them: bring them along, or leave them on
 *           |  this branch. What is left is a tagged stash, offered
 *           |  back when you return to that branch.
 *  How      |  Leave: `git stash push --include-untracked` with the
 *           |  tag "Ancile: changes left here" (git writes it as
 *           |  "On <branch>: <tag>", which names the branch), then
 *           |  switch. Bring: plain `git switch` carries what can be
 *           |  carried; when git would overwrite something, stash,
 *           |  switch, pop, and if the pop clashes put everything back
 *           |  exactly as it was and say so. A person's own stashes
 *           |  are never listed, applied or dropped here.
 *  Note     |  Stash-per-branch marker idea from GitHub Desktop (MIT);
 *           |  written here, not copied.
 * ------------------------------------------------------------------
 */

import { AncileError, type RepoStatus, type StashEntry } from '@nvx/contracts';
import { gitFailed, runGit, safeRef } from './git';

/** The tag on a stash NVX Ancile made; git prefixes it with "On <branch>: ". */
export const STASH_TAG = 'Ancile: changes left here';
const OWN = /^On (.+): Ancile: changes left here$/;
const OVERWRITE = /would be overwritten|commit your changes or stash|untracked working tree files/i;
const MAX_FILES = 50;

const clash = (target: string, restored: boolean) =>
  new AncileError({
    code: 'repo.switch_conflict',
    title: `Your changes clash with ${target.slice(0, 80)}`,
    hint: restored
      ? 'Nothing was moved: your changes are back where they were. Commit them, or choose Leave them here, then switch.'
      : 'Your changes are kept in a stash. Run `git stash list` to find them.',
    status: 409,
    errorClass: 'permanent',
  });

async function stashPush(root: string, message: string): Promise<string | null> {
  const before = await runGit(root, ['rev-parse', '--verify', '--quiet', 'refs/stash'], { timeoutMs: 5_000 });
  const r = await runGit(root, ['stash', 'push', '--include-untracked', '-m', message], {
    timeoutMs: 60_000,
  });
  if (r.code !== 0) throw gitFailed(['stash', 'push'], r);
  const after = await runGit(root, ['rev-parse', '--verify', '--quiet', 'refs/stash'], { timeoutMs: 5_000 });
  // "No local changes to save" makes no entry.
  if (after.code !== 0 || after.stdout.trim() === before.stdout.trim()) return null;
  return after.stdout.trim();
}

async function stashIndexOf(root: string, sha: string): Promise<number> {
  const r = await runGit(root, ['stash', 'list', '--format=%H'], { timeoutMs: 10_000 });
  const i = r.stdout
    .split('\n')
    .filter(Boolean)
    .findIndex((h) => h.startsWith(sha));
  return r.code === 0 ? i : -1;
}

async function popBySha(root: string, sha: string): Promise<{ ok: boolean; output: string }> {
  const i = await stashIndexOf(root, sha);
  if (i < 0) return { ok: false, output: 'That stash is gone.' };
  const r = await runGit(root, ['stash', 'pop', `stash@{${i}}`], { timeoutMs: 60_000 });
  return { ok: r.code === 0, output: (r.stdout || r.stderr).trim() };
}

/** Switch branch, handling changes in the folder as the person chose. Without a choice it is plain git. */
export async function switchWithChanges(
  root: string,
  status: RepoStatus,
  req: { branch: string; create?: boolean; changes?: 'bring' | 'leave' },
): Promise<string> {
  const target = safeRef(req.branch);
  const plain = req.create ? ['switch', '-c', target] : ['switch', target];
  const dirty = status.files.length > 0;
  if (!dirty || !req.changes) {
    const r = await runGit(root, plain, { timeoutMs: 30_000 });
    if (r.code !== 0) throw gitFailed(plain, r);
    return (r.stdout || r.stderr).trim();
  }
  const from = status.branch;

  if (req.changes === 'leave') {
    const sha = await stashPush(root, STASH_TAG);
    const r = await runGit(root, plain, { timeoutMs: 30_000 });
    if (r.code !== 0) {
      // The switch did not happen: take the changes back so nothing is hidden.
      if (sha) await popBySha(root, sha);
      throw gitFailed(plain, r);
    }
    return sha
      ? `On ${target}. Your changes stay on ${from ?? 'the old branch'}; they are offered back when you return.`
      : (r.stdout || r.stderr).trim();
  }

  // Bring: git carries what it safely can.
  const first = await runGit(root, plain, { timeoutMs: 30_000 });
  if (first.code === 0) return (first.stdout || first.stderr).trim();
  if (!OVERWRITE.test(first.stderr || first.stdout)) throw gitFailed(plain, first);

  const sha = await stashPush(root, 'Ancile: moving changes');
  if (!sha) throw gitFailed(plain, first);
  const moved = await runGit(root, plain, { timeoutMs: 30_000 });
  if (moved.code !== 0) {
    await popBySha(root, sha);
    throw gitFailed(plain, moved);
  }
  const pop = await popBySha(root, sha);
  if (pop.ok) return `On ${target}, with your changes.`;
  // They clash: undo the half-applied pop, go back, and put the changes where they were.
  await runGit(root, ['reset', '--hard', '--quiet', 'HEAD'], { timeoutMs: 30_000 });
  // The pop may have written the stash's new files before it clashed: they came from the stash, so clear them.
  const loose = await runGit(root, ['ls-tree', '-r', '--name-only', '-z', `${sha}^3`], { timeoutMs: 10_000 });
  const names = loose.code === 0 ? loose.stdout.split('\0').filter(Boolean) : [];
  for (let i = 0; i < names.length; i += 100)
    await runGit(root, ['clean', '-fq', '--', ...names.slice(i, i + 100)], { timeoutMs: 30_000 });
  if (!req.create && from) await runGit(root, ['switch', '--quiet', from], { timeoutMs: 30_000 });
  const back = await popBySha(root, sha);
  throw clash(target, back.ok);
}

/** The stashes NVX Ancile made on `branch`, newest first. A person's own stashes are not listed. */
export async function leftBehind(root: string, branch: string | null): Promise<StashEntry[]> {
  if (!branch) return [];
  const r = await runGit(root, ['stash', 'list', '--format=%H%x1f%gs%x1f%cI'], { timeoutMs: 10_000 });
  if (r.code !== 0) return [];
  const out: StashEntry[] = [];
  for (const line of r.stdout.split('\n').filter(Boolean)) {
    const [sha = '', subject = '', at = ''] = line.split('\x1f');
    const m = OWN.exec(subject);
    if (!m || m[1] !== branch) continue;
    const tracked = await runGit(root, ['diff', '--name-only', '-z', `${sha}^1`, sha], { timeoutMs: 10_000 });
    const loose = await runGit(root, ['ls-tree', '-r', '--name-only', '-z', `${sha}^3`], {
      timeoutMs: 10_000,
    });
    const files = [
      ...new Set([
        ...tracked.stdout.split('\0').filter(Boolean),
        ...(loose.code === 0 ? loose.stdout.split('\0').filter(Boolean) : []),
      ]),
    ].slice(0, MAX_FILES);
    out.push({ sha, branch, at, files });
  }
  return out;
}

/** Bring a left-behind stash back (one of ours only), dropping it when it applies cleanly. */
export async function applyLeftBehind(
  root: string,
  sha: string,
): Promise<{ output: string; conflicts: string[] }> {
  const r = await runGit(root, ['stash', 'list', '--format=%H%x1f%gs'], { timeoutMs: 10_000 });
  const own = r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\x1f'))
    .some(([h = '', s = '']) => h.startsWith(sha) && OWN.test(s));
  if (!own)
    throw new AncileError({
      code: 'repo.stash_gone',
      title: 'Those changes are no longer kept here',
      hint: 'They may have been brought back already. Check `git stash list` in a terminal.',
      status: 404,
      errorClass: 'permanent',
    });
  const pop = await popBySha(root, sha);
  if (pop.ok) return { output: 'Your changes are back.', conflicts: [] };
  const conflicted = await runGit(root, ['diff', '--name-only', '--diff-filter=U', '-z'], {
    timeoutMs: 10_000,
  });
  const files = conflicted.stdout.split('\0').filter(Boolean);
  if (files.length)
    return { output: 'Some of your changes clash with this branch. The stash is kept.', conflicts: files };
  throw gitFailed(['stash', 'pop'], { stdout: '', stderr: pop.output });
}
