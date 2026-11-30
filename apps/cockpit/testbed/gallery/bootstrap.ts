/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery bootstrap
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  The things that must be true before any Cockpit code
 *           |  runs: no network, a fixed clock, a seeded Math.random.
 *  How      |  testbed/gallery.tsx imports this first; ES modules run
 *           |  their imports in order, so the app's modules load into
 *           |  a window that is already guarded.
 * ------------------------------------------------------------------
 */

import { installClock, installRandom } from './clock';
import { installNetworkGuard } from './network';

installNetworkGuard();
installClock();
installRandom();
