/**
 * ------------------------------------------------------------------
 *  Title    |  Does this window hold the session?
 *  Ref      |  CX1 §3 · SESSION_WRITES (services/core/src/http/localAuth.ts) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Privacy and safety settings change only from the
 *           |  Ancile window, the browser paired with the install
 *           |  key. A chip on one of them asks this, and is
 *           |  read-only when the answer is no.
 *  How      |  True while Core has not asked this window to connect
 *           |  (app/connect-state.ts) and it is not sample data.
 *           |  Core decides again on every write (`canChange`); this
 *           |  only keeps a chip from offering what Core would
 *           |  refuse.
 *  Note     |  In the composer's first download: no registry here.
 * ------------------------------------------------------------------
 */

import { useConnectGate } from '../app/connect-state';
import { useUi } from '../state/ui';

export function useWindowSession(): boolean {
  const needed = useConnectGate((s) => s.needed);
  const demo = useUi((s) => s.demo);
  return !needed && !demo;
}
