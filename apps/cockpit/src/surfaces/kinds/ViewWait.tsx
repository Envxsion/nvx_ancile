/**
 * ------------------------------------------------------------------
 *  Title    |  A bound surface before its data is there
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the place a chart, table, timeline or figures
 *           |  surface will fill, so nothing below it jumps when the
 *           |  data arrives, and say plainly when it could not be read.
 *  How      |  A box of the kind's own height (one box per kind), a
 *           |  quiet line while it loads (no spinner that moves), and,
 *           |  when the read failed, what went wrong in the server's
 *           |  words with a way to try again.
 * ------------------------------------------------------------------
 */

import { SurfaceBuilding } from '../building/SurfaceBuilding';
import type { ViewState } from './types';

export function ViewWait({
  view,
  height,
  kind,
}: {
  view: ViewState | undefined;
  height: number;
  kind: string;
}) {
  if (view?.status === 'error')
    return (
      <div className="sf-wait" data-state="failed" style={{ minHeight: height }}>
        <p className="sf__state sf__state--bad" role="alert">
          {view.error ?? 'This could not be read just now.'}{' '}
          <button type="button" className="sf__link" onClick={view.refresh}>
            Try again
          </button>
        </p>
      </div>
    );
  return (
    <div
      className="sf-wait"
      data-state="loading"
      data-kind={kind}
      aria-busy="true"
      style={{ minHeight: height }}
    >
      <SurfaceBuilding kind={kind} delayMs={250} />
    </div>
  );
}
