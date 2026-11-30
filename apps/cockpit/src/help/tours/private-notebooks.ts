/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Private notebooks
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

export const privateNotebooks: Tour = {
  id: 'private-notebooks',
  title: 'Private notebooks',
  minutes: 1,
  start: { route: '/settings/$group', exact: '/settings/privacy', hash: 'privatePolicy' },
  steps: [
    {
      target: 'private-switches',
      title: 'Allow a little, for every private notebook',
      body: 'Each switch is off to begin with. A model on this computer, or on a GPU node you run, counts as private, so it can do these jobs without a switch. A search server on this computer counts as leaving.',
      placement: 'bottom',
    },
    {
      target: 'private-fixed',
      title: 'Always off',
      body: 'Cloud models, Claude Code, web search and hosted Auto reviewers are fixed. To use them, turn off Private on that notebook.',
      placement: 'top',
    },
    {
      target: 'decisions-local',
      at: { route: '/settings/$group', exact: '/settings/models', hash: 'helperRoutes' },
      title: 'A local helper model server counts as private',
      body: 'Point this at a server you run, such as Clef-flash with vLLM, and private notebooks can use helper models without any switch.',
      placement: 'top',
    },
  ],
};
