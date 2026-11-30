/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Helper models
 *  Ref      |  H4 (spec W1-H4) section 2: tours are data
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One guided walk, as data: its steps, where they happen
 *           |  and what each one waits for.
 *  How      |  help/tours.ts collects every file in this folder; the
 *           |  engine (TourOverlay) runs it. test/tours.test.ts and
 *           |  test/tourData.test.ts check every anchor and condition.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const decisions: Tour = {
  id: 'decisions',
  title: 'Helper models',
  minutes: 1,
  start: { route: '/settings/$group', exact: '/settings/models', hash: 'helperRoutes' },
  steps: [
    {
      target: 'decisions-free',
      title: 'Free first',
      body: 'Small models pick routes and sort checks. With this on, a route with free allowance left is tried before any paid one. Each meter counts today’s use and when it resets.',
      placement: 'bottom',
    },
    {
      target: 'decisions-routes',
      title: 'Routes, in words',
      body: 'Each route says whether it is ready, resting or out of allowance. Up and Down set which is preferred when prices tie. Add Cloudflare in Settings → Models.',
      placement: 'top',
    },
    {
      target: 'decisions-local',
      title: 'On this computer',
      body: 'A helper model server you run counts as private and costs nothing. It goes first in private notebooks.',
      placement: 'top',
    },
    {
      target: 'decisions-caps',
      title: 'A cap for each paid provider',
      body: 'The most each may cost in a day (UTC). Leave it blank for $1.',
      placement: 'top',
    },
  ],
};
