/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Branch without losing your place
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

export const branching: Tour = {
  id: 'branching',
  title: 'Branch without losing your place',
  minutes: 1,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'branch-here',
      absent: 'This thread has no answers to branch from yet. Ask something first.',
      title: 'Branch from any message',
      body: 'Hover a message and press B, or use this button. The thread opens there and your next message starts the new branch. Try it.',
      waitFor: 'branched',
      placement: 'bottom',
    },
    {
      target: 'composer',
      title: 'How full this branch is',
      body: "Each branch uses only its own history. When it nears the model's context, a line above the composer says so and offers Compact now.",
      placement: 'top',
    },
  ],
};
