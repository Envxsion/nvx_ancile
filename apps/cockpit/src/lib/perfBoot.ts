/**
 * ------------------------------------------------------------------
 *  Title    |  Perf mode switch
 *  Ref      |  EF1 · docs/testing.md (Efficiency budgets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put the timer counter on the page for `pnpm perf`, and
 *           |  nowhere else.
 *  How      |  Imported first by main.tsx, so every timer the app sets
 *           |  is seen. __ANCILE_PERF__ is a constant that
 *           |  vite.config.ts writes: true only in a dev server that
 *           |  was started with VITE_ANCILE_PERF=1, false in every
 *           |  build whatever NODE_ENV is. With a constant false the
 *           |  call, the import and perfTimers.ts are dropped, and
 *           |  scripts/no-perf.mjs fails the build if any of it is
 *           |  left.
 * ------------------------------------------------------------------
 */

import { installTimerCounter } from './perfTimers';

declare const __ANCILE_PERF__: boolean;

if (typeof __ANCILE_PERF__ !== 'undefined' && __ANCILE_PERF__) installTimerCounter();
