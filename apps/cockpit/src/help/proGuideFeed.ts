/**
 * ------------------------------------------------------------------
 *  Title    |  Feeding the guide what Pro has unlocked
 *  Ref      |  DESIGN.md §9 · help/guideState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the live guide which Pro features this person's
 *           |  licence unlocks, and give it Pro's text once the build
 *           |  has loaded it, so the two guides read as one.
 *  How      |  One hook, used by the tour engine (always mounted, one
 *           |  lazy chunk with the offers). The licence is the one the
 *           |  Edition and every locked card read (/license/details);
 *           |  `license.changed` refreshes it, so unlocking, or a lapse,
 *           |  changes the guide in the open window with no reload. A
 *           |  failed read of the licence changes nothing. Pro's text is
 *           |  asked for only when something is unlocked, and a build
 *           |  without Pro asks for nothing.
 * ------------------------------------------------------------------
 */

import type { ProFeature } from '@nvx/contracts/pro';
import { useEffect } from 'react';
import { loadProGuide, proUiPresent, useUnlockedProFeatures } from '../pro/slot';
import { proGuideLoaded, setProGuide, setUnlocked } from './guideState';

export function useProGuideFeed(): void {
  const features = useUnlockedProFeatures();
  const key = features ? features.join(',') : null;
  const any = !!features?.length;

  // The list is made again on every draw; its key says whether it changed.
  useEffect(() => {
    if (key !== null) setUnlocked(key ? (key.split(',') as ProFeature[]) : []);
  }, [key]);

  useEffect(() => {
    if (!any || !proUiPresent || proGuideLoaded()) return;
    let live = true;
    void loadProGuide().then((g) => {
      if (live && g) setProGuide(g);
    });
    return () => {
      live = false;
    };
  }, [any]);
}
