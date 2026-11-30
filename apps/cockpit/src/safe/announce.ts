/**
 * ------------------------------------------------------------------
 *  Title    |  The bad settings file notice
 *  Ref      |  ST1 §5.4, §7 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When a settings document failed to load and the last
 *           |  good copy is in use, say so once, plainly, with the
 *           |  way to see what differed.
 *  How      |  A notice with one action, "Show the difference", which
 *           |  opens This computer, Last good copy. Loaded only when
 *           |  something was recovered.
 * ------------------------------------------------------------------
 */

import { settingsPath } from '../lib/settingsAt';
import { notify } from '../state/notify';

const SEEN = 'nvx.ancile.recovery-told';

/** The time of a copy, in the person's own clock format. */
const clock = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** In-app navigation without a reload: the router listens for history changes. */
function go(path: string): void {
  history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** This browser's own copy was bad; `good` is the stored text that was used instead, or null. */
export function announceBrowser(good: string | null): void {
  const at = good ? ((JSON.parse(good) as { state?: { changedAt?: number } }).state?.changedAt ?? 0) : 0;
  announceRecovery(at, 'This browser');
}

export function announceRecovery(copyAt: number, where: 'Core' | 'This browser'): void {
  // Once per copy and place: a reload shows nothing new.
  const key = `${where}:${copyAt}`;
  try {
    if (sessionStorage.getItem(SEEN) === key) return;
    sessionStorage.setItem(SEEN, key);
  } catch {
    /* tell again */
  }
  notify({
    id: `settings-recovered-${where}`,
    level: 'warn',
    title: 'Settings had an error',
    body: copyAt
      ? `${where} is using the copy from ${clock(copyAt)}.`
      : `${where} had no earlier copy, so it started from the defaults.`,
    ttlMs: 20_000,
    action: { label: 'Show the difference', run: () => go(settingsPath('computer', 'lastGood')) },
  });
}
