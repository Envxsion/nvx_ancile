/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Your first thread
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

export const firstThread: Tour = {
  id: 'first-thread',
  title: 'Your first thread',
  minutes: 1,
  start: { route: '/' },
  steps: [
    {
      target: 'composer',
      title: 'Ask anything',
      body: 'Type a question and press Enter. Shift Enter starts a new line. Try it now.',
      waitFor: 'sent',
      placement: 'top',
    },
    {
      target: 'model-chip',
      title: 'Choose who answers',
      body: 'This is the model for this thread. Press M anywhere to change it; the conversation so far carries over.',
      placement: 'top',
    },
    {
      target: 'palette',
      title: 'Everything is one search away',
      body: 'Ctrl K opens Keystone: every thread, notebook, model, command, setting and this guide in one box. Open it now.',
      waitFor: 'palette-opened',
      placement: 'bottom',
    },
  ],
};
