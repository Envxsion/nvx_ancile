/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Build a notebook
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

export const notebook: Tour = {
  id: 'notebook',
  title: 'Build a notebook',
  minutes: 2,
  start: null,
  steps: [
    {
      target: 'new-notebook',
      reveal: 'rail',
      title: 'Start a notebook',
      body: 'A notebook holds one project: its sources, threads and notes. Make one with this button.',
      waitFor: 'notebook-created',
      placement: 'right',
    },
    {
      target: 'add-sources',
      at: { route: '/n/$notebookId', needs: 'notebook' },
      absent: 'Make a notebook first, then this step shows where its sources go.',
      title: 'Give it sources',
      body: 'Drop files anywhere on the notebook, paste a link or text, or add a past thread.',
      waitFor: 'source-added',
      placement: 'bottom',
    },
    {
      target: 'notebook-ask',
      title: 'Ask the notebook',
      body: 'Questions asked here are answered from your sources, with numbered citations you can open.',
      placement: 'top',
    },
  ],
};
