/**
 * ------------------------------------------------------------------
 *  Title    |  surfaceFor: Ancile's own data, drawn by the host with no model
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Most surfaces a person sees are not a model's: Usage,
 *           |  the receipt's timeline and (in DI3c) Keystone's answers
 *           |  are NVX Ancile's own data. They go through the same
 *           |  renderer, in the same frame, with the same checks, so a
 *           |  chart looks the same wherever it comes from, and no
 *           |  model is asked and no token is spent.
 *  How      |  surfaceFor(view, params, options) builds the surface a
 *           |  model's call would have stored (kind from what the view
 *           |  draws, source "ancile", an id that is the same for the
 *           |  same question) without storing it. <ViewSurface/> draws
 *           |  it with the host in `direct` mode: the data is asked of
 *           |  Core by view and params (GET /surface-views/:view), never
 *           |  by a stored id, and the host is loaded the first time
 *           |  one is on screen. The ids and params of the views are
 *           |  the ones in contracts (surface-views.ts); Keystone's
 *           |  matcher (DI3c) names them the same way.
 *  Note     |  The result is checked by the same checker a stored
 *           |  surface is, so a view or param that does not exist draws
 *           |  as the failing surface, not as a blank.
 * ------------------------------------------------------------------
 */

import {
  type ChartMark,
  type ChartQuestion,
  drawableViews,
  type Surface,
  type ViewFinding,
  type ViewKind,
} from '@nvx/contracts';
import { lazy, Suspense, useMemo } from 'react';

export interface SurfaceForOptions {
  /** The kind to draw it as, when the view can draw more than one. Default: the view's own. */
  kind?: ViewKind;
  threadId?: string | null;
  notebookId?: string | null;
  question?: ChartQuestion;
  mark?: ChartMark;
  lead?: ViewFinding;
  split?: string;
  columns?: string[];
  sort?: { by: string; dir?: 'asc' | 'desc' };
  note?: string;
}

/** Two 32-bit FNV-1a hashes in base 36: sixteen characters that are the same for the same question. */
export function stableId(s: string): string {
  const h = (seed: number) => {
    let x = seed >>> 0;
    for (let i = 0; i < s.length; i++) {
      x ^= s.charCodeAt(i);
      x = Math.imul(x, 16777619) >>> 0;
    }
    return x.toString(36).padStart(8, '0').slice(-8);
  };
  return `sf_${h(2166136261)}${h(40503)}`;
}

/** The surface a model's call would have stored for this view, made here and never stored. */
export function surfaceFor(
  view: string,
  params: Record<string, unknown> = {},
  o: SurfaceForOptions = {},
): Surface {
  const def = drawableViews.get(view);
  const kind = o.kind ?? def?.kinds[0] ?? 'chart';
  const spec: Record<string, unknown> = { view, params };
  if (kind === 'chart') {
    if (o.question) spec.question = o.question;
    if (o.mark) spec.mark = o.mark;
    if (o.lead) spec.lead = o.lead;
    if (o.split) spec.split = o.split;
  }
  if (kind === 'table') {
    if (o.columns) spec.columns = o.columns;
    if (o.sort) spec.sort = o.sort;
  }
  if (o.note) spec.note = o.note;
  return {
    id: stableId(JSON.stringify([view, params, o.threadId ?? null, o.notebookId ?? null, spec])),
    thread_id: o.threadId ?? null,
    notebook_id: o.notebookId ?? null,
    run_id: null,
    kind,
    spec,
    catalog: 0,
    source: 'ancile',
    private: false,
    tainted: false,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: '',
    answered_at: null,
  };
}

const Host = lazy(() => import('./SurfaceHost').then((m) => ({ default: m.SurfaceHost })));

/** Draw Ancile's own view where a screen wants it: the same frame, checks and marks as a model's surface. */
export function ViewSurface({
  view,
  params,
  ...o
}: { view: string; params?: Record<string, unknown> } & SurfaceForOptions) {
  const key = JSON.stringify([view, params ?? {}, o]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the whole question, so the surface is made once for it
  const surface = useMemo(() => surfaceFor(view, params ?? {}, o), [key]);
  return (
    <Suspense fallback={<div className="sf__wait" style={{ height: 96 }} />}>
      <Host direct surface={surface} />
    </Suspense>
  );
}
