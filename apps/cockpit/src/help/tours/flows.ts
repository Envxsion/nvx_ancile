/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Draw a flow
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

export const flows: Tour = {
  id: 'flows',
  title: 'Draw a flow',
  minutes: 2,
  start: { route: '/flows' },
  steps: [
    {
      target: 'flows-new',
      title: 'Your flows live here',
      body: 'A flow decides which models answer, in what order, and what each one sees. Make one here, or from a notebook’s Flow button.',
      placement: 'bottom',
    },
    {
      target: 'flow-canvas',
      at: { route: '/flows/$flowId', needs: 'flow' },
      absent: 'You have no flows yet. Make one with New flow, then run this tour again.',
      title: 'The canvas',
      body: 'Press Tab to add a node, or drag from a port into empty space. Type a model’s name to drop it in, set up. Hover any connection to see exactly what crosses it.',
      placement: 'top',
    },
    {
      target: 'flow-try',
      title: 'Try it before it answers for real',
      body: 'Run a message through the flow and watch each step light up, with its time and cost. Nothing is written to a thread.',
      placement: 'bottom',
    },
  ],
};
