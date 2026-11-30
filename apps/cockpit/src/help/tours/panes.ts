/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Panes and windows
 *  Ref      |  ST1 (stale audit, 25 Nov): windows and the board had no tour
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One guided walk, as data: its steps, where they happen
 *           |  and what each one waits for.
 *  How      |  help/tours.ts collects every file in this folder; the
 *           |  engine (TourOverlay) runs it. test/tours.test.ts and
 *           |  test/tourData.test.ts check every anchor and condition.
 *  Note     |  Two cards in the middle on purpose: panes and windows
 *           |  have no fixed control to light (the Panes button shows
 *           |  only while something is hidden).
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const panes: Tour = {
  id: 'panes',
  title: 'Panes and windows',
  minutes: 1,
  start: null,
  steps: [
    {
      title: 'Float a pane as a window',
      body: 'Choose Float as a window in a pane’s menu, or press Ctrl Alt F. Press it again to tile it back. A window you minimise waits in the status bar.',
    },
    {
      title: 'Closed panes have a way back',
      body: 'A pane you close or fold waits in the Panes button in the title bar, and in the status bar. Choose it to show it again, or run Show the pane I hid in Keystone.',
    },
    {
      target: 'palette',
      title: 'See what every agent is doing',
      body: 'Press Ctrl K and run Open the agents board as a pane. Four columns show what needs you, what is working, what has ended and what is idle.',
      waitFor: 'palette-opened',
      placement: 'bottom',
    },
  ],
};
