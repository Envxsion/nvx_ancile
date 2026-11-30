/**
 * ------------------------------------------------------------------
 *  Title    |  The bar's wireframe while the model writes a surface
 *  Ref      |  GEN2 · packages/contracts/src/keystone.ts (surface_building)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  From the moment the model that answers begins writing
 *           |  a surface until `surface_open`, the bar's box shows
 *           |  GEN1's wireframe, so the wait is not empty.
 *  How      |  AnswerView draws this while `state.building` is set and
 *           |  no surface has arrived. The box is the kind's own once
 *           |  the kind is named. When the surface opens, SurfaceAnswer
 *           |  holds the same wireframe in the same box while its
 *           |  chunk loads. Loaded only then (a lazy import).
 *  Note     |  Never drawn for a plain answer: the event is only sent
 *           |  when the model starts a surface_emit call.
 * ------------------------------------------------------------------
 */

import { boxOfKind } from '@nvx/contracts';
import { SurfaceBuilding } from '../surfaces/building/SurfaceBuilding';

export function BarBuilding({ kind }: { kind: string | null }) {
  const box = boxOfKind(kind ?? '');
  return (
    <div className="keystone__surface" data-box={box} data-building="" aria-busy="true">
      <div className="sf" data-state="loading" aria-busy="true">
        <SurfaceBuilding kind={kind ?? undefined} size={box} />
      </div>
    </div>
  );
}
