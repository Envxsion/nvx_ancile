/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Cards in an answer
 *  Ref      |  ST1 (stale audit, 25 Nov): the surfaces had no tour
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One guided walk, as data: its steps, where they happen
 *           |  and what each one waits for.
 *  How      |  help/tours.ts collects every file in this folder; the
 *           |  engine (TourOverlay) runs it. test/tours.test.ts and
 *           |  test/tourData.test.ts check every anchor and condition.
 *  Note     |  The first card a person can see without a model is the
 *           |  one Keystone draws for a view. The thread's own cards
 *           |  come from a model, so the last step says so in words.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const surfaces: Tour = {
  id: 'surfaces',
  title: 'Cards in an answer',
  minutes: 1,
  start: null,
  steps: [
    {
      target: 'palette',
      title: 'Open Keystone',
      body: 'Press Ctrl K, or Command K on a Mac. A card can be drawn here from your own records, with no model asked.',
      waitFor: 'palette-opened',
      placement: 'bottom',
    },
    {
      target: 'keystone-input',
      absent: 'Press Ctrl K to open Keystone, then type spend by model this week.',
      title: 'Ask for a view',
      body: 'Type spend by model this week, or my runs today. A chart or a table is drawn from your own usage and runs. Open as a thread keeps it.',
      placement: 'bottom',
    },
    {
      title: 'A model can answer with a card too',
      body: 'Instead of a long reply, a model can show a form to fill in, choices to pick, a plan that follows the run, or a schedule to create. Nothing is created until you press its button.',
    },
  ],
};
