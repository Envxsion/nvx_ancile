/**
 * ------------------------------------------------------------------
 *  Title    |  The repository tools, on a run's own copy
 *  Ref      |  RP2c item 1 · repos/tools.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A run that works in its own git worktree must see its
 *           |  own branch and changes when it asks for status, diff,
 *           |  stage or commit, not the project folder's. The tools
 *           |  resolve the repository by name, so the same name has
 *           |  to mean a different folder for that one call.
 *  How      |  `repoViewIn` makes a view of the repository service
 *           |  whose folder for that repository is the worktree. It
 *           |  has its own status cache and no event bus, so a run's
 *           |  calls never move what the repository panel shows or
 *           |  raise a branch-switch notice. `scopedRepos` is a
 *           |  stand-in for the service that answers from the view
 *           |  of the call it is running inside (an async-local
 *           |  store), so the tool definitions keep saying `repos.`.
 *  Note     |  Everything else (the registry, the rewrite record for
 *           |  a force push, the saved links) is the service's own,
 *           |  shared. The fixed check for pushes (repos/guard.ts)
 *           |  still reads the project folder: TODO(phase-5).
 * ------------------------------------------------------------------
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { RepoRecord, RepoService } from '../repos/service';

interface Inner {
  get(idOrName: string): Promise<RepoRecord>;
  statuses: Map<string, unknown>;
  deps: Record<string, unknown>;
}

/** The service as it would be if the repository's folder were `folder`. Nothing is published from it. */
export function repoViewIn(repos: RepoService, folder: string): RepoService {
  const view = Object.create(repos) as Inner;
  view.get = async (idOrName: string) => ({ ...(await repos.get(idOrName)), root: folder });
  view.statuses = new Map();
  view.deps = { ...(repos as unknown as Inner).deps, bus: undefined };
  return view as unknown as RepoService;
}

export interface ScopedRepos {
  /** Looks like the service; answers from the view of the call it is running inside, else from the service. */
  repos: RepoService;
  /** Run `fn` with `view` standing in for the service (or the service itself when `view` is null). */
  within<T>(view: RepoService | null, fn: () => Promise<T>): Promise<T>;
}

export function scopedRepos(base: RepoService): ScopedRepos {
  const current = new AsyncLocalStorage<RepoService>();
  const repos = new Proxy(base, {
    get(target, prop) {
      const on = current.getStore() ?? target;
      const v = Reflect.get(on, prop) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(on) : v;
    },
  });
  return { repos, within: (view, fn) => (view ? current.run(view, fn) : fn()) };
}
