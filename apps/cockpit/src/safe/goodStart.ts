/**
 * ------------------------------------------------------------------
 *  Title    |  The last good start
 *  Ref      |  ST1 §5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "Find the cause" blames what changed since the last
 *           |  good start. A start counts as good once the app has
 *           |  stayed up for 30 seconds in the normal way.
 *  How      |  The runtime asks for stampGoodStart after 30 seconds
 *           |  (never in safe mode); the bisect reads the time.
 * ------------------------------------------------------------------
 */

const KEY = 'nvx.ancile.good-start';

export function stampGoodStart(): void {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* not kept: every change then counts */
  }
}

export function lastGoodStart(): number {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}
