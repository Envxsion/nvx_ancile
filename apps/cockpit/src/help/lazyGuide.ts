/**
 * ------------------------------------------------------------------
 *  Title    |  Guide chapters that load on demand
 *  Ref      |  ROADMAP GD1, P1 (bundle budget)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the guide's text (the core articles in coreGuide.ts
 *           |  and the 180 KB "Providers and paying" chapter) out of the
 *           |  first download. It loads the first time the guide opens,
 *           |  the palette searches the guide, or a "Read more" link is
 *           |  followed.
 *  How      |  loadGuide() imports help/coreGuide.ts and
 *           |  help/providersGuide.ts once, in that order, and adds
 *           |  their chapters to the guide's lists (registerChapter), so
 *           |  searchHelp, articleById and citeGuide find them. A view
 *           |  that shows the guide calls useGuideLoaded() to draw again
 *           |  when the chapters arrive.
 *  Note     |  Nothing here may be imported by the stores or the event
 *           |  handler (test/lazyBoundary.test.ts).
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';
import { registerChapter } from './articles';
import { guideChanged, subscribeGuide } from './guideState';
import { withReleases } from './whatsNew';

export { useGuideVersion } from './guideState';

let loaded = false;
let pending: Promise<void> | null = null;

/**
 * Load the lazy chapters (once). Resolves when they are in the guide; a failed load can be tried again.
 * They go in as the free text. Pro's topics join them (help/guideState.ts) when the build has Pro and the
 * licence unlocks a feature, and they are put in as the chapters arrive or whenever that changes.
 */
export function loadGuide(): Promise<void> {
  pending ??= Promise.all([import('./coreGuide'), import('./providersGuide'), import('./workspaceGuide')])
    .then(([core, providers, workspace]) => {
      for (const c of core.CORE_CHAPTERS) registerChapter(withReleases(c));
      registerChapter(providers.PROVIDERS_CHAPTER);
      registerChapter(workspace.WORKSPACE_CHAPTER); // K5: windows, the agents board, surfaces
      loaded = true;
      guideChanged();
    })
    .catch((e: unknown) => {
      pending = null;
      throw e;
    });
  return pending;
}

/** Whether the lazy chapters are in the guide yet. */
export const guideLoaded = (): boolean => loaded;

/** True once the lazy chapters are in; a component that reads the guide draws again when it flips. */
export function useGuideLoaded(): boolean {
  return useSyncExternalStore(subscribeGuide, guideLoaded, guideLoaded);
}
