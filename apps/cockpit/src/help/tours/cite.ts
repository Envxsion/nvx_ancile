/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Check a citation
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

export const cite: Tour = {
  id: 'cite',
  title: 'Check a citation',
  minutes: 1,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'citation',
      absent: 'This thread has no citations yet. Ask a question in a notebook with sources, then try again.',
      title: 'Where a statement came from',
      body: 'Hover a number to read the passage. Click it to open the source with the passage highlighted.',
      // Hovering any citation number counts (the passage opens above it, so this card sits below it).
      waitFor: 'citation-seen',
      placement: 'bottom',
    },
    {
      target: 'viewer',
      absent: 'The source opens here once you click a citation number.',
      title: 'The exact span',
      body: 'The viewer scrolls to the passage the answer used, with its page for PDFs. Read around it before you trust it.',
      placement: 'left',
    },
  ],
};
