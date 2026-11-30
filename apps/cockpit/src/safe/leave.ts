/**
 * ------------------------------------------------------------------
 *  Title    |  Leave safe mode
 *  Ref      |  ST1 §5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Safe mode ends and the app starts again as it was
 *           |  stored: the look, the layout and the custom CSS were
 *           |  never changed, only left undrawn.
 *  How      |  Clears the tab's flag and the run, tells Core to
 *           |  start normally too (DR1: Core's safe mode also has
 *           |  engines, automations and extensions off), then loads
 *           |  the start page without the query.
 * ------------------------------------------------------------------
 */

import { api } from '../lib/api';

export function leaveSafeMode(): void {
  try {
    sessionStorage.removeItem('nvx.ancile.safe');
    sessionStorage.removeItem('nvx.ancile.safe-run');
  } catch {
    /* nothing kept */
  }
  // DR1: Core may be in safe mode too (no engines, automations or extensions): tell it, then load the start page.
  // A failed call (Core away, or this window was only opened with ?safe=1) never keeps a person in safe mode.
  void Promise.resolve()
    .then(() => api.post('/system/safe-mode', { on: false }))
    .catch(() => undefined)
    .finally(() => location.assign('/'));
}
