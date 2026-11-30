/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: motion by intent
 *  Ref      |  roadmap D11 (Aperture intents), XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every block that moves does it through one of
 *           |  Aperture's intents, so a card obeys the same rules as
 *           |  the rest of NVX Ancile: still under Reduced motion,
 *           |  quiet in Performance mode, never a literal duration.
 *  How      |  `useArrive` plays `arrive` once when a block mounts;
 *           |  `play` plays one intent now (a tick, a value that grew)
 *           |  and returns at once when nothing can animate.
 * ------------------------------------------------------------------
 */

import { type Frames, type IntentName, playIntent } from '@nvx/aperture';
import { type RefObject, useEffect } from 'react';

/** Play one intent on an element now. A missing element, no animation support or a still world does nothing. */
export function play(el: Element | null | undefined, name: IntentName, frames?: Frames): void {
  if (el) playIntent(el, name, frames);
}

/** The block arrives once, when it is first drawn. */
export function useArrive(ref: RefObject<Element | null>, delay = 0): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useEffect(() => {
    if (ref.current) playIntent(ref.current, 'arrive', {}, { delay });
  }, []);
}
