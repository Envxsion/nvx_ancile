/**
 * ------------------------------------------------------------------
 *  Title    |  The guide's version
 *  Ref      |  help/guideState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A number that moves whenever the guide's lists change
 *           |  (a chapter arrives, Pro's text is merged, a feature is
 *           |  unlocked or lapses), and a hook that draws a view again
 *           |  when it does.
 *  How      |  Kept apart from guideState.ts, which pulls in the tours
 *           |  and the merge, so a small piece that is always on screen
 *           |  (a glossary word) can listen without carrying them.
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

export const subscribeGuide = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Tell the views the guide changed. */
export function guideChanged(): void {
  version++;
  for (const l of listeners) l();
}

export const guideVersion = (): number => version;

/** A number that changes whenever the guide's lists do; a view that reads them depends on it. */
export function useGuideVersion(): number {
  return useSyncExternalStore(subscribeGuide, guideVersion, guideVersion);
}
