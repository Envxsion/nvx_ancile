/**
 * ------------------------------------------------------------------
 *  Title    |  Undo the last commit
 *  Ref      |  DESIGN.md §17 · RP1a item 3 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Take back the top commit while it is still only on this
 *           |  computer: its changes stay in the folder (unstaged) and
 *           |  its message goes back to the commit box.
 *  How      |  Offered only when the top commit is on no remote branch
 *           |  (git for-each-ref --contains), is not a merge commit or
 *           |  the first commit, and no merge or rebase is half done.
 *           |  The undo is a mixed reset to the parent; the commit stays
 *           |  in the reflog, so even a mistaken undo is recoverable.
 *  Note     |  The restored message drops Ancile-* trailers: they said
 *           |  who made that commit, not the next one.
 * ------------------------------------------------------------------
 */

import { AncileError, type RepoStatus, type UndoCommitInfo } from '@nvx/contracts';
import { gitFailed, runGit } from './git';
import { messageWithoutTrailers } from './trailers';

const no = (reason: string): UndoCommitInfo => ({ available: false, reason, sha: null, subject: null });

export async function undoInfo(root: string, status: RepoStatus): Promise<UndoCommitInfo> {
  if (status.operation) return no(`A ${status.operation} is in progress. Finish it or abort it first.`);
  if (!status.branch) return no('You are not on a branch. Switch to one to undo a commit.');
  const head = await runGit(root, ['log', '-1', '--format=%H%x1f%P%x1f%s', 'HEAD'], { timeoutMs: 10_000 });
  if (head.code !== 0) return no('This branch has no commits yet.');
  const [sha = '', parents = '', subject = ''] = head.stdout.trim().split('\x1f');
  const on = await runGit(root, ['for-each-ref', '--contains', sha, '--format=%(refname)', 'refs/remotes'], {
    timeoutMs: 15_000,
  });
  if (on.code === 0 && on.stdout.trim())
    return no('This commit has been pushed. Undo only works while a commit is on this computer alone.');
  if (!parents.trim())
    return no('This is the first commit of the repository, so there is nothing to go back to.');
  if (parents.trim().split(/\s+/).length > 1)
    return no('This is a merge commit. Undo works on a normal commit; reset the merge from a terminal.');
  return { available: true, reason: null, sha, subject };
}

export interface Undone {
  sha: string;
  subject: string;
  /** The full message, to put back in the commit box. */
  message: string;
}

export async function undoLastCommit(root: string, status: RepoStatus): Promise<Undone> {
  const info = await undoInfo(root, status);
  if (!info.available || !info.sha)
    throw new AncileError({
      code: 'repo.undo_unavailable',
      title: 'That commit cannot be undone',
      hint: info.reason ?? 'Only the top commit that is not pushed can be undone.',
      status: 409,
      errorClass: 'permanent',
    });
  const body = await runGit(root, ['log', '-1', '--format=%B', info.sha], { timeoutMs: 10_000 });
  const args = ['reset', '--mixed', '--quiet', `${info.sha}~1`];
  const r = await runGit(root, args, { timeoutMs: 30_000 });
  if (r.code !== 0) throw gitFailed(args, r);
  return { sha: info.sha, subject: info.subject ?? '', message: messageWithoutTrailers(body.stdout) };
}
