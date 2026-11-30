/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: Core's side
 *  Ref      |  roadmap DI1, GU1 · docs/api.md (Surfaces)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read the surface an answer's block refers to, and send
 *           |  back the person's answer to a question that waits.
 *  How      |  GET /surfaces/:id and POST /surfaces/:id/answer, parsed
 *           |  against the contract. The answer is ids and values,
 *           |  never labels.
 * ------------------------------------------------------------------
 */

import { Surface, type SurfaceAnswer, ViewResult } from '@nvx/contracts';
import { api } from '../lib/api';

export const surfaceKeys = {
  one: (id: string) => ['surface', id] as const,
};

export const getSurface = (id: string): Promise<Surface> => api.get<Surface>(`/surfaces/${id}`, Surface);

/** What a press comes to at the permission gate: nothing has run yet. */
export interface PressOutcome {
  outcome: 'allow' | 'ask' | 'deny';
  action: string;
  label: string;
  risk: string;
  reason?: string;
}

export const pressSurface = (id: string, actionId: string): Promise<PressOutcome> =>
  api.post<PressOutcome>(`/surfaces/${id}/press`, { action_id: actionId });

export const answerSurface = (
  id: string,
  body: { answer?: SurfaceAnswer; dismissed?: boolean },
): Promise<Surface> => api.post<Surface>(`/surfaces/${id}/answer`, body, Surface);

/* ---- DI3b: the data a view answers with (no model asked; only the name and the params are sent) ---- */

export interface ViewAskOptions {
  tz: string;
  thread?: string | null | undefined;
  notebook?: string | null | undefined;
  split?: string | undefined;
  lead?: string | undefined;
}

/** A view by its name and params: the Cockpit asks for Ancile's own data this way, as fromFlow does for a diagram. */
export const getView = (
  view: string,
  params: Record<string, unknown>,
  o: ViewAskOptions,
): Promise<ViewResult> => {
  const q = new URLSearchParams({ params: JSON.stringify(params), tz: o.tz });
  if (o.thread) q.set('thread', o.thread);
  if (o.notebook) q.set('notebook', o.notebook);
  if (o.split) q.set('split', o.split);
  if (o.lead) q.set('lead', o.lead);
  return api.get<ViewResult>(`/surface-views/${encodeURIComponent(view)}?${q}`, ViewResult);
};

/** The data of a stored surface, from its own view, params and scope. */
export const getSurfaceData = (id: string, tz: string): Promise<ViewResult> =>
  api.get<ViewResult>(`/surfaces/${id}/data?tz=${encodeURIComponent(tz)}`, ViewResult);
