/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Fact-check an answer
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

export const factCheck: Tour = {
  id: 'fact-check',
  title: 'Fact-check an answer',
  minutes: 2,
  start: { route: '/n/$notebookId', needs: 'notebook' },
  steps: [
    {
      target: 'fc-grounded',
      absent: 'Open the Sources panel (Alt 1) of a notebook that has sources.',
      title: 'Check every answer',
      body: 'Grounded mode checks each answer in this notebook when it finishes. Or press F on any one answer.',
      placement: 'left',
    },
    {
      target: 'fc-web',
      title: 'The web, when sources miss',
      body: 'On by default. Only the claim’s words are searched, and the evidence is marked Web. Under Strict permissions it waits for one yes per check.',
      placement: 'left',
    },
    {
      target: 'fc-critical',
      title: 'Two checkers for every claim',
      body: 'Mission-critical checks use two standard or frontier models from different companies. If two are not ready, you choose which to use.',
      placement: 'left',
    },
    {
      target: 'fc-share',
      title: 'Share what was checked',
      body: 'A claim checked without your own sources can answer the same claim in other notebooks. A notice offers Undo. Checks against your sources never leave.',
      placement: 'left',
    },
    {
      target: 'factcheck-chip',
      at: { route: '/t/$threadId', needs: 'thread' },
      absent: 'Press F on an answer to check it. The score appears here.',
      title: 'The score, and why',
      body: 'Click it for the evidence. Hover a claim to see its tier, the model and where the evidence came from. A claim that could not be settled says Not checked, with the reason.',
      placement: 'top',
    },
  ],
};
