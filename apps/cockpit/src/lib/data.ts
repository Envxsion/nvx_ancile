/**
 * ------------------------------------------------------------------
 *  Title    |  Data hooks
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every screen reads through these, so the switch from
 *           |  demo fixtures to the real API is one file.
 *  How      |  Each hook asks Core. Wire shapes become view shapes in
 *           |  lib/mappers.ts. A browser that has never reached Core
 *           |  shows the sample workspace ("Demo data"); once Core has
 *           |  answered, an outage keeps your last data on screen with
 *           |  the offline banner, and fixtures never enter the cache.
 * ------------------------------------------------------------------
 */

import type {
  Approval,
  ModelInfo,
  Note,
  Notebook,
  SetupStatus,
  Source,
  SourceContent,
  SourceDiff,
  SourceVersions,
  ThreadSummary as WireThreadSummary,
} from '@nvx/contracts';
import { queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useUi } from '../state/ui';
import { ApiCallError, api, OfflineError } from './api';
import { useConnection } from './connection';
import { loadClaudeCodeDemo, loadDemo } from './demoData';
import { dropHeld, useHeldIds } from './heldDeletes';
import {
  hideTryout,
  keepTestModelsInDev,
  toModelView,
  toNotebookView,
  toPendingApproval,
  toSourceView,
  toThreadSummary,
} from './mappers';
import { fetchThreadTail } from './threadPages';
import type {
  ModelView,
  NotebookView,
  PendingApproval,
  SourceView,
  ThreadSummary,
  ThreadView,
} from './types';

/**
 * Demo data stands in only on a browser that has never reached Core: the
 * sample workspace shows what NVX Ancile is before it is installed, and
 * the status bar says "Demo data". After Core has answered once, being
 * offline throws, so React Query keeps the last real data and the banner
 * says Core is not answering. A route Core answers 501 for (planned for a
 * later phase) is simply empty: sample notebooks in a real session would
 * pass fiction off as yours. Every other error is real.
 */
export async function orDemo<T>(
  call: () => Promise<T>,
  fixture: T | (() => Promise<T>),
  notBuilt?: T,
): Promise<T> {
  try {
    const value = await call();
    useUi.getState().setDemo(false);
    return value;
  } catch (error) {
    if (error instanceof OfflineError && !useConnection.getState().everOnline) {
      useUi.getState().setDemo(true);
      return typeof fixture === 'function' ? (fixture as () => Promise<T>)() : fixture;
    }
    if (
      error instanceof ApiCallError &&
      (error.body.error.code === 'not_implemented' || error.status === 501)
    )
      return notBuilt ?? (typeof fixture === 'function' ? (fixture as () => Promise<T>)() : fixture);
    throw error;
  }
}

export const keys = {
  threads: ['threads'] as const,
  archived: ['archived-threads'] as const,
  trash: ['trash-threads'] as const,
  recentlyDeleted: ['recently-deleted'] as const,
  notebooks: ['notebooks'] as const,
  thread: (id: string) => ['thread', id] as const,
  sources: (notebookId: string) => ['sources', notebookId] as const,
  source: (id: string) => ['source', id] as const,
  /** One version's text; without a version, the current one. Removing `['source-content', id]` clears both. */
  sourceContent: (id: string, version?: number | null) =>
    (version == null ? ['source-content', id] : ['source-content', id, version]) as readonly unknown[],
  sourceVersions: (id: string) => ['source-versions', id] as const,
  sourceDiff: (id: string, from: number, to: number) => ['source-diff', id, from, to] as const,
  notes: (notebookId: string) => ['notes', notebookId] as const,
  models: ['models'] as const,
  approvals: ['approvals'] as const,
  setup: ['setup'] as const,
};

interface ThreadPage {
  items: ThreadSummary[];
  next: string | null;
}

/**
 * Threads, newest first, a page at a time. `data` is the flat list loaded
 * so far; `more()` fetches the next page when the rail nears its end.
 */
export function useThreads() {
  const q = useInfiniteQuery({
    queryKey: keys.threads,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      orDemo<ThreadPage>(
        () =>
          api
            .get<{ items: WireThreadSummary[]; next_cursor: string | null }>(
              `/threads?limit=100${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
            )
            .then((r) => ({ items: r.items.map(toThreadSummary), next: r.next_cursor ?? null })),
        async () => {
          const [demo, { ccSummary }] = await Promise.all([loadDemo(), loadClaudeCodeDemo()]);
          return { items: [...demo.threads, ccSummary], next: null };
        },
      ),
    getNextPageParam: (last) => last.next,
  });
  const data = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  return {
    data,
    isPending: q.isPending,
    /** Only an error with nothing to show: a failed refresh keeps the list. */
    isError: q.isError && !data,
    error: q.error,
    refetch: q.refetch,
    hasMore: hasNextPage,
    loadingMore: isFetchingNextPage,
    more: () => {
      if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
    },
  };
}

export function useArchivedThreads(enabled: boolean) {
  return useQuery({
    queryKey: keys.archived,
    enabled,
    queryFn: () =>
      api
        .get<{ items: WireThreadSummary[] }>('/threads?archived=1&limit=200')
        .then((r) => r.items.map(toThreadSummary)),
  });
}

export function useNotebooks() {
  // A notebook deleted a moment ago, still inside its Undo window, is not listed (lib/undoDelete.ts).
  const held = useHeldIds('notebook');
  return useQuery({
    queryKey: keys.notebooks,
    select: useCallback((list: NotebookView[]) => dropHeld(list, held), [held]),
    queryFn: () =>
      orDemo<NotebookView[]>(
        () => api.get<{ items: Notebook[] }>('/notebooks').then((r) => r.items.map(toNotebookView)),
        () => loadDemo().then((m) => m.notebooks),
        [],
      ),
  });
}

/** Shared so a hover can prefetch exactly the query the notebook page asks (lib/prefetch.ts). */
export const notesQuery = (notebookId: string) =>
  queryOptions({
    queryKey: keys.notes(notebookId),
    queryFn: () =>
      orDemo<Note[]>(
        () => api.get<{ items: Note[] }>(`/notebooks/${notebookId}/notes`).then((r) => r.items),
        [],
        [],
      ),
  });

export function useNotes(notebookId: string | null | undefined) {
  return useQuery({ ...notesQuery(notebookId ?? 'none'), enabled: Boolean(notebookId) });
}

/** Shared so a hover can prefetch exactly this query (lib/prefetch.ts). */
export const threadQuery = (id: string) =>
  queryOptions({
    queryKey: keys.thread(id),
    queryFn: () =>
      // The last page only; earlier pages load as you scroll up (lib/threadPages.ts).
      orDemo<ThreadView>(
        () => fetchThreadTail(id),
        () => demoThread(id),
      ),
  });

/** The one fully written demo thread, or an empty one with the right title. */
async function demoThread(id: string): Promise<ThreadView> {
  const [demo, { ccThread }] = await Promise.all([loadDemo(), loadClaudeCodeDemo()]);
  if (id === demo.thread.id) return demo.thread;
  if (id === ccThread.id) return ccThread;
  const summary = demo.threads.find((t) => t.id === id);
  return { id, title: summary?.title ?? 'New thread', notebookId: summary?.notebookId ?? null, messages: [] };
}

export function useThread(id: string | undefined) {
  return useQuery({ ...threadQuery(id ?? 'none'), enabled: Boolean(id) });
}

/** A model that can answer a message now: a chat model that is ready (demo data has no status). */
export const canAnswer = (m: ModelView | undefined): boolean =>
  !!m && m.chat !== false && (m.status === undefined || m.status === 'ready');

/**
 * What every picker offers: only models that can answer now. A model that
 * needs its key, is switched off or is not in Ollama is never offered; Settings →
 * Models lists it with what it needs. The test models (no AI) leave once a
 * real model is ready (TO2: no setting; a dev build can keep them).
 */
export function pickable(models: ModelView[], keepTryout: boolean = keepTestModelsInDev()): ModelView[] {
  return hideTryout(
    models.filter((m) => canAnswer(m) && !m.unlisted),
    keepTryout,
  );
}

/**
 * The models pickers offer (pickable). Pass `all` where every configured
 * model must show with its state (Settings → Models, Settings → Health).
 * Looking a model up by id (modelById) always sees every model.
 */
export function useModels(opts: { all?: boolean } = {}) {
  const all = opts.all === true;
  const select = useCallback((ms: ModelView[]) => (all ? ms : pickable(ms)), [all]);
  return useQuery({
    queryKey: keys.models,
    staleTime: 60_000,
    select,
    queryFn: () =>
      orDemo<ModelView[]>(
        () =>
          api
            .get<{ items: ModelInfo[] }>('/models')
            .then((r) =>
              r.items
                .filter((m) => !m.capabilities.includes('embeddings') && !m.capabilities.includes('rerank'))
                .map(toModelView),
            ),
        () => loadDemo().then((m) => m.models),
      ),
  });
}

/** Decisions the agent is waiting on, oldest first. */
export function useApprovals() {
  return useQuery({
    queryKey: keys.approvals,
    queryFn: () =>
      orDemo<PendingApproval[]>(
        () => api.get<{ items: Approval[] }>('/approvals').then((r) => r.items.map(toPendingApproval)),
        () => loadDemo().then((m) => [m.approval]),
      ),
  });
}

export function useSetup() {
  return useQuery({
    queryKey: keys.setup,
    staleTime: 0,
    queryFn: () => api.get<SetupStatus>('/setup'),
    retry: false,
  });
}

export interface SystemHealth {
  status: 'ok' | 'degraded' | 'down';
  /** Plain words for the status bar, naming the service when one is unwell. */
  summary: string;
  services: { service: string; status: string; last_error: string | null; needs_attention: boolean }[];
}

const SERVICE_NAMES: Record<string, string> = {
  postgres: 'The database',
  knowledge: 'Knowledge',
  notebook: 'Notebooks',
  agent: 'The lab',
  controller: 'The Controller',
  disk: 'Disk space',
};

function summarise(services: SystemHealth['services']): SystemHealth {
  const down = services.filter((s) => s.status === 'down');
  const degraded = services.filter((s) => s.status === 'degraded' || s.status === 'restarting');
  const name = (s: { service: string }) => SERVICE_NAMES[s.service] ?? s.service;
  const [firstDown] = down;
  const [firstDegraded] = degraded;
  if (firstDown)
    return {
      status: 'down',
      summary: down.length === 1 ? `${name(firstDown)} is down` : `${down.length} services are down`,
      services,
    };
  if (firstDegraded)
    return {
      status: 'degraded',
      summary:
        degraded.length === 1 ? `${name(firstDegraded)} is degraded` : `${degraded.length} services degraded`,
      services,
    };
  return { status: 'ok', summary: 'All systems well', services };
}

/** The status bar's health dot: Core's supervisor, asked again when a service's state changes (health.changed). */
export function useSystemHealth() {
  return useQuery({
    queryKey: ['system-health'],
    queryFn: async (): Promise<SystemHealth> => {
      try {
        const r = await api.get<{ services: SystemHealth['services'] }>('/system/health');
        return summarise(r.services);
      } catch (error) {
        if (error instanceof OfflineError)
          return { status: 'down', summary: 'Core is not answering', services: [] };
        throw error;
      }
    },
  });
}

/** A notebook's sources. While any is still being read, poll gently as a backstop to progress events. */
export const sourcesQuery = (notebookId: string) =>
  queryOptions({
    queryKey: keys.sources(notebookId),
    refetchInterval: (q) =>
      q.state.data?.some((s) => !['ready', 'failed', 'stale'].includes(s.status)) ? 4_000 : false,
    queryFn: () =>
      orDemo<SourceView[]>(
        () =>
          api
            .get<{ items: Source[] }>(`/notebooks/${notebookId}/sources`)
            .then((r) => r.items.map(toSourceView)),
        () => loadDemo().then((m) => (notebookId === m.notebooks[0]?.id ? m.sources : [])),
        [],
      ),
  });

export function useSources(notebookId: string | null | undefined) {
  // A source deleted a moment ago, still inside its Undo window, is not listed (lib/undoDelete.ts).
  const held = useHeldIds('source');
  return useQuery({
    ...sourcesQuery(notebookId ?? 'none'),
    enabled: Boolean(notebookId),
    select: useCallback((list: SourceView[]) => dropHeld(list, held), [held]),
  });
}

/** The extracted text of one source, for the viewer and citation jumps. */
export function useSourceContent(sourceId: string | null | undefined, version?: number | null) {
  return useQuery({
    queryKey: keys.sourceContent(sourceId ?? 'none', version),
    enabled: Boolean(sourceId),
    staleTime: 5 * 60_000,
    queryFn: () =>
      api.get<SourceContent>(`/sources/${sourceId}/content${version != null ? `?version=${version}` : ''}`),
  });
}

/** SR2: every version of a source, newest first, and what the earlier ones use. */
export function useSourceVersions(sourceId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: keys.sourceVersions(sourceId ?? 'none'),
    enabled: Boolean(sourceId) && enabled,
    staleTime: 30_000,
    queryFn: () => api.get<SourceVersions>(`/sources/${sourceId}/versions`),
  });
}

/** SR2: two versions compared, paragraph by paragraph and word by word. */
export function useSourceDiff(sourceId: string | null | undefined, from: number | null, to: number | null) {
  return useQuery({
    queryKey: keys.sourceDiff(sourceId ?? 'none', from ?? 0, to ?? 0),
    enabled: Boolean(sourceId) && from != null && to != null && from !== to,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => api.get<SourceDiff>(`/sources/${sourceId}/diff?from=${from}&to=${to}`),
  });
}

export function useSource(sourceId: string | null | undefined) {
  return useQuery({
    queryKey: keys.source(sourceId ?? 'none'),
    enabled: Boolean(sourceId),
    queryFn: () => api.get<Source>(`/sources/${sourceId}`).then(toSourceView),
  });
}
