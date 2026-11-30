/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring the arbiter to the window
 *  Ref      |  UR2 · runtime/attention.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the arbiter which screen is in front, and when
 *           |  motion is still (Reduced motion, Performance), and let
 *           |  the shell's own state claim: agents at work, and an
 *           |  approval waiting.
 *  How      |  useAttentionWire(pathname, working, approvals) runs once
 *           |  in the app shell. The view is the first two parts of
 *           |  the path, so a thread is a view of its own. The mark's
 *           |  working state claims live work and merges with the bar's
 *           |  agent line; a waiting approval claims safety, so the
 *           |  composer's running edge gives way to it.
 * ------------------------------------------------------------------
 */

import { useEffect } from 'react';
import { reducedMotionNow, useReducedMotion } from '../lib/motion';
import { arbiter, setAttentionEnv, setCurrentView, useClaim } from './attention';
import { modeOn } from './fidelity';
import { feedAgentsWorking } from './signalFeed';

/** `/t/thr_1/anything` is the view `/t/thr_1`. */
export const viewOf = (pathname: string): string => pathname.split('/').slice(0, 3).join('/') || '/';

export function useAttentionWire(pathname: string, working: number, approvals: number): void {
  const reduced = useReducedMotion();
  const view = viewOf(pathname);

  useEffect(() => {
    setCurrentView(view);
  }, [view]);

  // Motion is still under Reduced motion and under Performance; a change of either works the views out again.
  useEffect(() => {
    setAttentionEnv(() => reducedMotionNow() || modeOn() === 'performance');
    const watch = new MutationObserver(() => arbiter.refresh());
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fid'] });
    return () => watch.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reduced` is the reason to look again
  useEffect(() => arbiter.refresh(), [reduced]);

  useEffect(() => feedAgentsWorking(working), [working]);

  useClaim(
    working > 0
      ? {
          id: 'mark-working',
          class: 'live',
          kind: 'motion',
          mergeKey: 'agents',
          count: working,
          text: 'agent working',
          plural: 'agents working',
          how: 'the mark',
        }
      : null,
  );
  useClaim(
    approvals > 0
      ? { id: 'approval-waiting', class: 'safety', kind: 'glow', text: 'approval waiting', how: 'the gate' }
      : null,
  );
}
