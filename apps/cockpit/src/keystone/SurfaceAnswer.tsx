/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: a surface in the answer
 *  Ref      |  K4 · DI3c · spec DI3 §6.3, §6.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the surface an answer carries, in the bar, where the
 *           |  words go under it: a chart or a table Core drew from its
 *           |  own data, a choice or a comparison the model asked for,
 *           |  or an action card read as the preview row it is.
 *  How      |  The box for its kind is reserved the moment its kind is
 *           |  known (`data-box`), so the bar grows once and nothing
 *           |  moves when data arrives. The frame plays `arrive` once
 *           |  (Aperture's intent, which Still and Reduced already
 *           |  silence). Every kind but the action card is the surface
 *           |  host the thread uses, loaded when it is first needed and
 *           |  told it is in the bar (`quiet`: nothing waits and no
 *           |  default is used here). A choice made here goes back to
 *           |  Core as its id, and is kept on the surface Open as a
 *           |  thread carries.
 *  Note     |  Motion follows the answer's structure, never the
 *           |  tokens: one `arrive` for the frame per surface, no
 *           |  loop, nothing at rest. The action card is drawn by
 *           |  ActionCardRow (Aperture buttons, tokens only).
 * ------------------------------------------------------------------
 */

import { playIntent } from '@nvx/aperture';
import type { Surface } from '@nvx/contracts';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { SurfaceBuilding } from '../surfaces/building/SurfaceBuilding';
import { ActionCardRow } from './ActionCardRow';
import type { AskSurface } from './ask';

const SurfaceHost = lazy(() => import('../surfaces/SurfaceHost').then((m) => ({ default: m.SurfaceHost })));

export function SurfaceAnswer({ item }: { item: AskSurface }) {
  const frame = useRef<HTMLDivElement>(null);
  // What Core holds now: an answer given here replaces it, so the host draws "You chose".
  const [surface, setSurface] = useState<Surface>(item.surface);
  useEffect(() => setSurface(item.surface), [item.surface]);
  // The frame arrives once for each surface; the intent itself is silent in Still and Reduced.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the frame arrives once for each surface, so its id is the trigger
  useEffect(() => {
    if (frame.current) playIntent(frame.current, 'arrive');
  }, [item.surface.id]);

  return (
    <div
      ref={frame}
      className="keystone__surface"
      data-box={item.box}
      data-rung={item.rung}
      data-kind={surface.kind}
    >
      {surface.kind === 'action' ? (
        <ActionCardRow surface={surface} rung={item.rung} />
      ) : (
        <Suspense
          fallback={
            <div className="sf" data-state="loading" aria-busy="true">
              <SurfaceBuilding kind={surface.kind} size={item.box} />
            </div>
          }
        >
          <SurfaceHost key={surface.id} surface={surface} quiet onSettled={setSurface} />
        </Suspense>
      )}
    </div>
  );
}
