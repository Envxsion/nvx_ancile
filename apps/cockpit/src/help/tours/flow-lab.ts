/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Try a flow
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

export const flowLab: Tour = {
  id: 'flow-lab',
  title: 'Try a flow',
  minutes: 1,
  start: { route: '/flows/$flowId', needs: 'flow' },
  steps: [
    {
      target: 'flow-try',
      absent: 'You have no flows yet. Make one on the Flows page, then run this tour again.',
      title: 'Try it before it answers for real',
      body: 'Run a message through the flow and watch each step light up, with its time and cost. A try-out never writes to a thread.',
      placement: 'bottom',
    },
  ],
};
