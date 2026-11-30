/**
 * ------------------------------------------------------------------
 *  Title    |  How the model reads a notebook's sources
 *  Ref      |  ROADMAP.md S1, S2 · packages/contracts/src/source-tools.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Choose how a notebook's sources reach the model (read
 *           |  up front, let the model look, or both), and mark a
 *           |  source "Always include". Read what Always include did
 *           |  last, so the panel can say when a source did not fit.
 *  How      |  Both choices are saved on the notebook and refresh the
 *           |  notebook list. The Always include state is read only
 *           |  while something is marked.
 * ------------------------------------------------------------------
 */

import type { AlwaysIncludeState, SourcesMode } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

export const readingKeys = {
  always: (notebookId: string) => ['always-include', notebookId] as const,
};

const failed = (err: unknown, what: string) => {
  const e = err instanceof ApiCallError ? err.body.error : null;
  notify({ level: 'warn', title: e?.title ?? `${what} could not be changed`, body: e?.hint });
  return false;
};

/** null follows the model. */
export async function setSourcesMode(notebookId: string, mode: SourcesMode | null): Promise<boolean> {
  try {
    await api.patch(`/notebooks/${notebookId}`, { sources_mode: mode });
    await queryClient.invalidateQueries({ queryKey: ['notebooks'] });
    return true;
  } catch (err) {
    return failed(err, 'How sources are read');
  }
}

export async function setAlwaysInclude(notebookId: string, sourceId: string, on: boolean): Promise<boolean> {
  try {
    const state = await api.put<AlwaysIncludeState>(
      `/notebooks/${notebookId}/sources/${sourceId}/always-include`,
      {
        on,
      },
    );
    queryClient.setQueryData(readingKeys.always(notebookId), state);
    await queryClient.invalidateQueries({ queryKey: ['notebooks'] });
    // The warning is on the panel; a toast says the one thing the person cannot see there.
    const left = state.items.find((i) => i.source_id === sourceId && i.state === 'left_out');
    if (on && left)
      notify({
        level: 'warn',
        title: `${left.title} is marked, but it does not fit`,
        body: state.warning ?? undefined,
      });
    return true;
  } catch (err) {
    return failed(err, 'Always include');
  }
}

/** What Always include did in a notebook; only asked while a source is marked. */
export function useAlwaysInclude(notebookId: string | null | undefined, marked: boolean) {
  return useQuery({
    queryKey: readingKeys.always(notebookId ?? 'none'),
    enabled: !!notebookId && marked,
    staleTime: 30_000,
    retry: false,
    queryFn: () => api.get<AlwaysIncludeState>(`/notebooks/${notebookId}/always-include`),
  });
}
