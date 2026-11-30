/**
 * ------------------------------------------------------------------
 *  Title    |  The data of a bound surface
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3, §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A chart, table, timeline or figures surface holds a view
 *           |  and its params, never a row. This reads the data from
 *           |  Core when the surface is drawn and keeps it current
 *           |  while (and only while) the surface is on screen.
 *  How      |  A stored surface reads GET /surfaces/:id/data (its own
 *           |  view, params and scope); one the Cockpit made itself
 *           |  (surfaceFor: Usage, the receipt) reads GET
 *           |  /surface-views/:view. The answer goes to the
 *           |  surface's processor as an updateDataModel at /data, so
 *           |  only what reads it draws again. The query keys sit under
 *           |  ['usage', 'report', ...] and ['runs', ...], the keys the
 *           |  window's own stream already marks stale when a run
 *           |  settles or the run ledger moves (lib/events.ts), so the
 *           |  surface refreshes by itself and no timer or poll runs.
 *           |  A query that is not mounted is not run again.
 *  Note     |  A failed refresh keeps what was drawn and says it could
 *           |  not refresh, with the time the data is as of.
 * ------------------------------------------------------------------
 */

import { type Surface, updateDataModel, VIEW_KINDS, type ViewResult } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { localZone } from '../usage/api';
import { getSurfaceData, getView } from './api';
import type { ViewState } from './kinds/types';
import type { SurfaceProcessor } from './processor';

export const isDataKind = (kind: string): boolean => (VIEW_KINDS as readonly string[]).includes(kind);

/** Where a view's queries live so the window's stream already knows when to mark them stale. */
export function viewKeyBase(view: string): readonly string[] {
  if (view.startsWith('usage.') || view.startsWith('cache.')) return ['usage', 'report', 'view'];
  if (view.startsWith('runs.')) return ['runs', 'view'];
  return ['surface', 'view'];
}

interface Spec {
  view?: string;
  params?: Record<string, unknown>;
  split?: string;
  lead?: string;
}

/** Data a story or a test hands the surface in place of Core: the answer, or the state it is in. */
export interface ViewSeed {
  result?: ViewResult;
  state?: 'loading' | 'error' | 'ready';
  error?: string;
}

export function useViewData(
  surface: Surface,
  p: SurfaceProcessor,
  o: { direct?: boolean | undefined; seed?: ViewSeed | undefined } = {},
): ViewState {
  const bound = isDataKind(surface.kind);
  const spec = surface.spec as Spec;
  const view = spec.view ?? '';
  const tz = localZone();
  const q = useQuery({
    queryKey: [
      ...viewKeyBase(view),
      o.direct ? 'direct' : 'stored',
      o.direct ? view : surface.id,
      o.direct ? JSON.stringify(spec.params ?? {}) : '',
      o.direct ? (surface.thread_id ?? '') : '',
      spec.split ?? '',
      spec.lead ?? '',
      tz,
    ],
    enabled: bound && view !== '' && o.seed === undefined,
    retry: false,
    staleTime: 15_000,
    queryFn: (): Promise<ViewResult> =>
      o.direct
        ? getView(view, spec.params ?? {}, {
            tz,
            thread: surface.thread_id,
            notebook: surface.notebook_id,
            split: spec.split,
            lead: spec.lead,
          })
        : getSurfaceData(surface.id, tz),
  });

  useEffect(() => {
    const d = o.seed ? o.seed.result : q.data;
    if (d) p.apply(updateDataModel(surface.id, '/data', d));
  }, [q.data, o.seed, p, surface.id]);

  const msg =
    (q.error as { body?: { error?: { hint?: string; title?: string } }; message?: string } | null) ?? null;
  const error = msg?.body?.error?.hint ?? msg?.body?.error?.title ?? msg?.message;
  if (o.seed)
    return {
      status: o.seed.state ?? (o.seed.result ? 'ready' : 'loading'),
      fetching: false,
      ...(o.seed.error ? { error: o.seed.error } : {}),
      refresh: () => undefined,
    };
  return {
    status: q.isError ? 'error' : q.data ? 'ready' : 'loading',
    fetching: q.isFetching,
    ...(q.isError && error ? { error } : {}),
    refresh: () => void q.refetch(),
  };
}
