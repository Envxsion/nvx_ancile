/**
 * ------------------------------------------------------------------
 *  Title    |  Sync: the one next action
 *  Ref      |  DESIGN.md §17 · RP1a item 1 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, from a repository's state, the single step one
 *           |  press of Sync takes: Fetch, Pull, Push or Publish
 *           |  branch. Nothing chains: a diverged branch shows Pull,
 *           |  and after the pull the button shows Push.
 *  How      |  A pure function over RepoStatus, in a fixed order of
 *           |  states (an operation half done, no remote, detached,
 *           |  no upstream, behind, ahead, level). Force push is not
 *           |  part of the order: it is offered beside the button only
 *           |  when NVX Ancile itself recorded a rewrite of the branch
 *           |  and the branch has diverged.
 *  Note     |  The order follows the study of GitHub Desktop (MIT):
 *           |  ideas, no code copied.
 * ------------------------------------------------------------------
 */

import type { RepoStatus, RepoSync } from '@nvx/contracts';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The remote a branch publishes to: origin when there is one, else the first. */
export function publishRemote(s: Pick<RepoStatus, 'remotes'>): string | null {
  return s.remotes.find((r) => r.name === 'origin')?.name ?? s.remotes[0]?.name ?? null;
}

export function syncAction(
  s: RepoStatus,
  opts: { rewritten: boolean; lastFetched: string | null },
): RepoSync {
  const diverged = s.ahead > 0 && s.behind > 0;
  const force: RepoSync['force'] =
    opts.rewritten && s.upstream && diverged
      ? { available: true, reason: null }
      : {
          available: false,
          reason: opts.rewritten
            ? 'The branch has not diverged from the remote, so a normal push is enough.'
            : 'Force push is only offered after NVX Ancile has rewritten this branch.',
        };
  const base = {
    ahead: s.ahead,
    behind: s.behind,
    merge_pull: false,
    force,
    last_fetched: opts.lastFetched,
  };
  const off = (why: string): RepoSync => ({
    ...base,
    action: 'none',
    label: 'Sync',
    detail: why,
    disabled_reason: why,
    // Nothing is offered while the repository cannot say where it stands.
    force: { available: false, reason: why },
  });

  if (s.operation) return off(`A ${s.operation} is in progress. Finish it or abort it first.`);
  const remote = publishRemote(s);
  if (!remote) return off('This repository has no remote. Add one to sync.');
  if (!s.branch) return off('You are not on a branch. Switch to one to sync.');
  if (!s.upstream)
    return {
      ...base,
      action: 'publish',
      label: 'Publish branch',
      detail: `Push ${s.branch} to ${remote} and keep it in step with the remote.`,
      disabled_reason: null,
    };
  if (s.behind > 0)
    return {
      ...base,
      action: 'pull',
      label: 'Pull',
      merge_pull: diverged,
      detail: diverged
        ? `Both sides have new commits. Pull brings in ${plural(s.behind, 'commit')} from ${s.upstream} as a merge; Push comes next.`
        : `Bring in ${plural(s.behind, 'commit')} from ${s.upstream}.`,
      disabled_reason: null,
    };
  if (s.ahead > 0)
    return {
      ...base,
      action: 'push',
      label: 'Push',
      detail: `Send ${plural(s.ahead, 'commit')} to ${s.upstream}.`,
      disabled_reason: null,
    };
  return {
    ...base,
    action: 'fetch',
    label: 'Fetch',
    detail: `Up to date with ${s.upstream}. Look for new commits on the remote.`,
    disabled_reason: null,
  };
}
