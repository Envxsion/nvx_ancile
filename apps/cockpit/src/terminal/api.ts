/**
 * ------------------------------------------------------------------
 *  Title    |  Terminal data
 *  Ref      |  docs/api.md (Terminal)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The list of terminals (and the helper's state), opening
 *           |  and closing, and answering an agent that wants to type.
 *  How      |  React Query. The list is read every two seconds while
 *           |  the dock is open, so a new agent tab or a question
 *           |  appears without waiting for a stream. The stream of the
 *           |  tab on screen brings a question faster still.
 *  Note     |  Only counts, ids and titles live here; output never
 *           |  passes through the query cache.
 * ------------------------------------------------------------------
 */

import { type TerminalInfo, TerminalList } from '@nvx/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { api } from '../lib/api';
import { useThread } from '../lib/data';
import { useTerminalUi } from './store';

export const TERMINALS_KEY = ['terminals'] as const;

/**
 * The list, every two seconds while the dock is open. EH1b: once the dock has been opened, a hidden one still
 * reads it every five seconds while a tab is running, so an agent in a tab that waits on you is noticed
 * (`watchHidden`). With nothing running, a hidden dock reads nothing.
 */
export function useTerminals(enabled = true, watchHidden = false) {
  return useQuery({
    queryKey: TERMINALS_KEY,
    queryFn: () => api.get<TerminalList>('/terminals', TerminalList),
    enabled: enabled || watchHidden,
    refetchInterval: (q) =>
      enabled
        ? 2000
        : watchHidden && (q.state.data?.items ?? []).some((t) => t.state === 'running')
          ? 5000
          : false,
    refetchOnWindowFocus: false,
    staleTime: 1000,
  });
}

/** The notebook this screen belongs to, whose project folder a new shell opens in. Null on a screen with none. */
export function useCurrentNotebookId(): string | null {
  const [kind, id] = useRouterState({ select: (s) => s.location.pathname.split('/').slice(1, 3) });
  const thread = useThread(kind === 't' ? id : undefined);
  if (kind === 'n') return id ?? null;
  if (kind === 't') return thread.data?.notebookId ?? null;
  return null;
}

export function useOpenShell() {
  const qc = useQueryClient();
  const notebookId = useCurrentNotebookId();
  return useMutation({
    mutationFn: () =>
      api.post<TerminalInfo>('/terminals', { ...(notebookId ? { notebook_id: notebookId } : {}) }),
    onSuccess: (info) => {
      useTerminalUi.getState().setActive(info.id);
      void qc.invalidateQueries({ queryKey: TERMINALS_KEY });
    },
  });
}

export function useCloseTerminal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/terminals/${encodeURIComponent(id)}`),
    onSuccess: (_d, id) => {
      if (useTerminalUi.getState().activeId === id) useTerminalUi.getState().setActive(null);
      void qc.invalidateQueries({ queryKey: TERMINALS_KEY });
    },
  });
}

export function useAnswerAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { terminal: string; ask: string; answer: 'allow' | 'deny' }) =>
      api.post<void>(`/terminals/${encodeURIComponent(v.terminal)}/asks/${encodeURIComponent(v.ask)}`, {
        answer: v.answer,
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: TERMINALS_KEY }),
  });
}
