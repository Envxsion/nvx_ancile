/**
 * ------------------------------------------------------------------
 *  Title    |  An MCP result that is A2UI, drawn in the thread
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §12.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an MCP tool's step in the thread would show the
 *           |  result as raw JSON, show the surface it carried.
 *  How      |  outsideSurfaceId (outsideId.ts) reads the short result
 *           |  Core hands the step; this draws that surface through
 *           |  the same block an answer uses (surfaces/SurfaceBlock),
 *           |  so it has the same frame, the same provenance
 *           |  ("From <server>") and the same rules. The block loads
 *           |  only when a step has one; this file is small so the
 *           |  step cards can name it without carrying the surfaces.
 *           |  A result that is anything else draws nothing here.
 * ------------------------------------------------------------------
 */

import { lazy, Suspense } from 'react';
import { outsideSurfaceId } from './outsideId';

const SurfaceBlock = lazy(() => import('../SurfaceBlock').then((m) => ({ default: m.SurfaceBlock })));

/** Is this tool result the one Core hands back for A2UI? */
export const isOutside = (result: unknown): boolean => outsideSurfaceId(result) !== null;

export function OutsideResult({ result }: { result: unknown }) {
  const id = outsideSurfaceId(result);
  return id ? (
    <Suspense fallback={null}>
      <SurfaceBlock body={id} />
    </Suspense>
  ) : null;
}
