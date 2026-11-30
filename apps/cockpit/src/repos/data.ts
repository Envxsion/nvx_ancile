/**
 * ------------------------------------------------------------------
 *  Title    |  Repository data
 *  Ref      |  DESIGN.md §17 · services/core/src/repos/routes.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the status bar, the Repo panel and the palette read
 *           |  about repositories: the list, the one this screen works
 *           |  in, its status, diffs, history, GitHub.
 *  How      |  React Query. repo.changed from the event stream
 *           |  invalidates the repository's queries, so a commit made
 *           |  in a terminal shows here within seconds.
 * ------------------------------------------------------------------
 */

import type {
  BranchCompare,
  BranchInfo,
  CommitDetail,
  CommitInfo,
  ConflictFile,
  ConflictList,
  ConflictSuggestion,
  FileHunks,
  GhostCommits,
  GitHubAccess,
  GraphPage,
  MergePreview,
  PullRequestInfo,
  PushCheck,
  RepoActionRequest,
  RepoInfo,
  RepoStatus,
  RepoSync,
  StashEntry,
  UndoCommitInfo,
  WorkflowRunInfo,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { useThreads } from '../lib/data';
import { queryClient } from '../lib/query';
import { useUi } from '../state/ui';

export const repoKeys = {
  all: ['repos'] as const,
  linked: (threadId: string | null, notebookId: string | null) =>
    ['repos', 'linked', threadId, notebookId] as const,
  repo: (id: string) => ['repos', id] as const,
  status: (id: string) => ['repos', id, 'status'] as const,
  diff: (id: string, path: string | null, staged: boolean) => ['repos', id, 'diff', path, staged] as const,
  log: (id: string) => ['repos', id, 'log'] as const,
  branches: (id: string) => ['repos', id, 'branches'] as const,
  pulls: (id: string) => ['repos', id, 'pulls'] as const,
  runs: (id: string) => ['repos', id, 'runs'] as const,
  access: ['github', 'access'] as const,
  // RP1a: all under the repository's own key, so repo.changed refreshes them with the rest.
  sync: (id: string) => ['repos', id, 'sync'] as const,
  mergePreview: (id: string, branch: string) => ['repos', id, 'merge-preview', branch] as const,
  compare: (id: string, base: string, head: string) => ['repos', id, 'compare', base, head] as const,
  undo: (id: string) => ['repos', id, 'undo'] as const,
  stashes: (id: string, branch: string | null) => ['repos', id, 'stashes', branch] as const,
  hunks: (id: string, path: string, staged: boolean) => ['repos', id, 'hunks', path, staged] as const,
  // RP1bc
  graph: (id: string) => ['repos', id, 'graph'] as const,
  commit: (id: string, sha: string) => ['repos', id, 'commit', sha] as const,
  ghosts: (id: string) => ['repos', id, 'ghosts'] as const,
  conflicts: (id: string) => ['repos', id, 'conflicts'] as const,
  conflict: (id: string, path: string) => ['repos', id, 'conflict', path] as const,
};

/** The thread and notebook this screen is about, from the route. */
export function useRepoScope(): { threadId: string | null; notebookId: string | null } {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const threads = useThreads();
  const [, kind, id] = pathname.split('/');
  if (kind === 't' && id) {
    const t = threads.data?.find((x) => x.id === id);
    return { threadId: id, notebookId: t?.notebookId ?? null };
  }
  if (kind === 'n' && id) return { threadId: null, notebookId: id };
  return { threadId: null, notebookId: null };
}

export function useRepos() {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: repoKeys.all,
    queryFn: () => api.get<{ items: RepoInfo[] }>('/repos').then((r) => r.items),
    enabled: !demo,
    staleTime: 10_000,
  });
}

export function useLinkedRepo(scope: { threadId: string | null; notebookId: string | null }) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: repoKeys.linked(scope.threadId, scope.notebookId),
    queryFn: () => {
      const q = new URLSearchParams();
      if (scope.threadId) q.set('thread_id', scope.threadId);
      if (scope.notebookId) q.set('notebook_id', scope.notebookId);
      return api.get<{ repo: RepoInfo | null }>(`/repos/linked?${q}`).then((r) => r.repo);
    },
    enabled: !demo && !!(scope.threadId || scope.notebookId),
    staleTime: 5_000,
  });
}

export function useRepoStatus(id: string | null | undefined) {
  return useQuery({
    queryKey: repoKeys.status(id ?? ''),
    queryFn: () => api.get<RepoStatus>(`/repos/${id}/status`),
    enabled: !!id,
    staleTime: 3_000,
  });
}

export function useRepoDiff(id: string | null | undefined, path: string | null, staged: boolean) {
  return useQuery({
    queryKey: repoKeys.diff(id ?? '', path, staged),
    queryFn: () => {
      const q = new URLSearchParams({ staged: String(staged) });
      if (path) q.set('path', path);
      return api.get<{ diff: string; truncated: boolean }>(`/repos/${id}/diff?${q}`);
    },
    enabled: !!id && !!path,
  });
}

export function useRepoLog(id: string | null | undefined) {
  return useQuery({
    queryKey: repoKeys.log(id ?? ''),
    queryFn: () => api.get<{ items: CommitInfo[] }>(`/repos/${id}/log?limit=20`).then((r) => r.items),
    enabled: !!id,
  });
}

export function useRepoBranches(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: repoKeys.branches(id ?? ''),
    queryFn: () => api.get<{ items: BranchInfo[] }>(`/repos/${id}/branches`).then((r) => r.items),
    enabled: !!id && enabled,
  });
}

export function useGitHubAccess(enabled = true) {
  return useQuery({
    queryKey: repoKeys.access,
    queryFn: () => api.get<GitHubAccess>('/github/access'),
    enabled,
    staleTime: 60_000,
  });
}

export function usePulls(id: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: repoKeys.pulls(id ?? ''),
    queryFn: () => api.get<{ items: PullRequestInfo[] }>(`/repos/${id}/pulls`).then((r) => r.items),
    enabled: !!id && enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useRuns(id: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: repoKeys.runs(id ?? ''),
    queryFn: () => api.get<{ items: WorkflowRunInfo[] }>(`/repos/${id}/runs`).then((r) => r.items),
    enabled: !!id && enabled,
    staleTime: 20_000,
    retry: false,
  });
}

/** What an operation answers: its output, and what a merge or an undo adds. */
export interface RepoActionResult {
  ok: true;
  output: string;
  /** A merge that stopped on these files: the repository is mid-merge. */
  conflicts?: string[];
  /** An undone commit: its message goes back to the commit box. */
  undone?: { sha: string; subject: string; message: string };
}

/** Run an operation, then refresh everything about that repository. */
export async function repoAction(id: string, req: RepoActionRequest): Promise<RepoActionResult> {
  try {
    return await api.post<RepoActionResult>(`/repos/${id}/actions`, req);
  } finally {
    await refreshRepo(id);
  }
}

/** The single next step of the Sync button. */
export function useSync(id: string | null | undefined) {
  return useQuery({
    queryKey: repoKeys.sync(id ?? ''),
    queryFn: () => api.get<RepoSync>(`/repos/${id}/sync`),
    enabled: !!id,
    staleTime: 3_000,
  });
}

/** The files a merge would conflict on, read when a branch is chosen. */
export function useMergePreview(id: string | null | undefined, branch: string | null) {
  return useQuery({
    queryKey: repoKeys.mergePreview(id ?? '', branch ?? ''),
    queryFn: () =>
      api.get<MergePreview>(`/repos/${id}/merge-preview?branch=${encodeURIComponent(branch ?? '')}`),
    enabled: !!id && !!branch,
    staleTime: 0,
    retry: false,
  });
}

export function useCompare(id: string | null | undefined, base: string | null, head: string | null) {
  return useQuery({
    queryKey: repoKeys.compare(id ?? '', base ?? '', head ?? ''),
    queryFn: () =>
      api.get<BranchCompare>(
        `/repos/${id}/compare?base=${encodeURIComponent(base ?? '')}&head=${encodeURIComponent(head ?? '')}`,
      ),
    enabled: !!id && !!base && !!head && base !== head,
    retry: false,
  });
}

/** Can the top commit be undone, and if not, why. */
export function useUndoInfo(id: string | null | undefined) {
  return useQuery({
    queryKey: repoKeys.undo(id ?? ''),
    queryFn: () => api.get<UndoCommitInfo>(`/repos/${id}/undo-commit`),
    enabled: !!id,
    staleTime: 3_000,
  });
}

/** Changes left on this branch by "leave them here", offered back on return. */
export function useStashes(id: string | null | undefined, branch: string | null) {
  return useQuery({
    queryKey: repoKeys.stashes(id ?? '', branch),
    queryFn: () =>
      api
        .get<{ items: StashEntry[] }>(
          `/repos/${id}/stashes${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`,
        )
        .then((r) => r.items),
    enabled: !!id && !!branch,
    staleTime: 3_000,
  });
}

/** A file's hunks and numbered lines, for staging by part or line. */
export function useHunks(id: string | null | undefined, path: string | null, staged: boolean) {
  return useQuery({
    queryKey: repoKeys.hunks(id ?? '', path ?? '', staged),
    queryFn: () =>
      api.get<FileHunks>(`/repos/${id}/hunks?path=${encodeURIComponent(path ?? '')}&staged=${staged}`),
    enabled: !!id && !!path,
    staleTime: 0,
  });
}

/** How many commits one range of the tree asks for. */
const RANGE = 200;

/**
 * The branch tree's commits, a range at a time: the first range is a query (so a change in the repository
 * refreshes it), later ranges are asked for as the person scrolls and sent with the first range's fingerprint.
 * When the branches move under a later range, the tree starts again from the top.
 */
export function useGraph(id: string | null | undefined) {
  const first = useQuery({
    queryKey: repoKeys.graph(id ?? ''),
    queryFn: () => api.get<GraphPage>(`/repos/${id}/graph?limit=${RANGE}`),
    enabled: !!id,
    staleTime: 2_000,
    retry: false,
  });
  const tip = first.data?.tip ?? null;
  const [more, setMore] = useState<MoreRanges>({ tip: null, pages: NO_PAGES, loading: false, failed: false });
  // A moved branch is a new tree: the later ranges of the old one are forgotten.
  const fresh = more.tip === tip;
  const pages = fresh ? more.pages : NO_PAGES;
  const loading = fresh && more.loading;
  const failed = fresh && more.failed;
  const next = (pages.at(-1) ?? first.data)?.next ?? null;
  const inflight = useRef<string | null>(null);
  const loadMore = useCallback(async () => {
    if (!id || !tip || next === null || loading || failed) return;
    // One ask for one range, however many times the screen wonders.
    const key = `${tip}:${next}`;
    if (inflight.current === key) return;
    inflight.current = key;
    setMore((m) => ({ tip, pages: m.tip === tip ? m.pages : NO_PAGES, loading: true, failed: false }));
    try {
      const page = await api.get<GraphPage>(
        `/repos/${id}/graph?skip=${next}&limit=${RANGE}&tip=${encodeURIComponent(tip)}`,
      );
      setMore((m) => {
        if (m.tip !== tip) return m;
        const dup = m.pages.some((p) => p.commits[0]?.sha === page.commits[0]?.sha);
        return { tip, pages: dup ? m.pages : [...m.pages, page], loading: false, failed: false };
      });
    } catch (e) {
      // Stopped, not retried in a loop: a new tree (the branches moved) clears it, and so does Try again.
      setMore((m) => ({ tip, pages: m.tip === tip ? m.pages : NO_PAGES, loading: false, failed: true }));
      if (e instanceof ApiCallError && e.body.error.code === 'repo.graph_changed')
        void queryClient.invalidateQueries({ queryKey: repoKeys.graph(id) });
    } finally {
      inflight.current = null;
    }
  }, [id, tip, next, loading, failed]);
  const retry = useCallback(() => setMore((m) => ({ ...m, failed: false })), []);
  const commits = useMemo(
    () => [...(first.data?.commits ?? []), ...pages.flatMap((p) => p.commits)],
    [first.data, pages],
  );
  return {
    commits,
    total: first.data?.total ?? null,
    head: first.data?.head ?? null,
    detached: first.data?.detached ?? false,
    hasMore: next !== null,
    loading,
    failed,
    pending: first.isPending,
    error: first.error,
    loadMore,
    retry,
  };
}

interface MoreRanges {
  tip: string | null;
  pages: GraphPage[];
  loading: boolean;
  failed: boolean;
}
const NO_PAGES: GraphPage[] = [];

/** One commit opened from the tree: its message and files. */
export function useCommitDetail(id: string | null | undefined, sha: string | null) {
  return useQuery({
    queryKey: repoKeys.commit(id ?? '', sha ?? ''),
    queryFn: () => api.get<CommitDetail>(`/repos/${id}/commits/${sha}`),
    enabled: !!id && !!sha,
    staleTime: 60_000,
    retry: false,
  });
}

/** Work above HEAD that is not a commit yet: an agent's unfinished work, and other changes in the folder. */
export function useGhosts(id: string | null | undefined) {
  return useQuery({
    queryKey: repoKeys.ghosts(id ?? ''),
    queryFn: () => api.get<GhostCommits>(`/repos/${id}/ghosts`),
    enabled: !!id,
    staleTime: 2_000,
    retry: false,
  });
}

/** The files a stopped merge (or rebase) is in conflict on. */
export function useConflicts(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: repoKeys.conflicts(id ?? ''),
    queryFn: () => api.get<ConflictList>(`/repos/${id}/conflicts`),
    enabled: !!id && enabled,
    staleTime: 0,
    retry: false,
  });
}

/** One conflicting file, split into parts, side by side. */
export function useConflictFile(id: string | null | undefined, path: string | null) {
  return useQuery({
    queryKey: repoKeys.conflict(id ?? '', path ?? ''),
    queryFn: () =>
      api.get<ConflictFile>(`/repos/${id}/conflicts/file?path=${encodeURIComponent(path ?? '')}`),
    enabled: !!id && !!path,
    staleTime: 0,
    retry: false,
  });
}

/** Ask a model for advice on a file's parts. It answers choices and a reason each; it never writes the file. */
export function suggestResolution(id: string, path: string, digest: string): Promise<ConflictSuggestion> {
  return api.post<ConflictSuggestion>(`/repos/${id}/conflicts/suggest`, { path, digest });
}

/** What the commits a push would send hold (secrets, files over 50 MB). Asked just before a push. */
export function fetchPushCheck(id: string): Promise<PushCheck> {
  return api.get<PushCheck>(`/repos/${id}/push-check`);
}

export function refreshRepo(id: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: repoKeys.repo(id) }),
    queryClient.invalidateQueries({ queryKey: ['repos', 'linked'] }),
  ]);
}

export async function linkRepo(scope: 'notebook' | 'thread', scopeRef: string, repoId: string | null) {
  await api.post('/repos/link', { scope, scope_ref: scopeRef, repo_id: repoId });
  await queryClient.invalidateQueries({ queryKey: ['repos', 'linked'] });
}

export async function addRepo(path: string, name?: string): Promise<RepoInfo> {
  const r = await api.post<RepoInfo>('/repos', { path, ...(name && { name }) });
  await queryClient.invalidateQueries({ queryKey: repoKeys.all });
  return r;
}

/**
 * Stop tracking a repository. Core forgets the record and every thread
 * or notebook link to it; the folder on disk is never touched.
 */
export async function removeRepo(id: string): Promise<void> {
  await api.del(`/repos/${id}`);
  queryClient.removeQueries({ queryKey: repoKeys.repo(id) });
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: repoKeys.all }),
    queryClient.invalidateQueries({ queryKey: ['repos', 'linked'] }),
  ]);
}
