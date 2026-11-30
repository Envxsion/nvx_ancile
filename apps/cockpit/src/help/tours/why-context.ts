/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: What went into an answer
 *  Ref      |  H5a (spec H5a) · M11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What went into this answer, in the Why panel, and Test search.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const whyContext: Tour = {
  id: 'why-context',
  title: 'What went into an answer',
  minutes: 2,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'context-receipt',
      absent:
        'Open the receipt on an answer (press W). This section appears when that answer has a record of its context.',
      title: 'What went into this answer',
      body: 'How the context was packed: the mode and the room set aside, then each section, such as your rules, facts, recent work and passages from sources.',
      placement: 'top',
    },
    {
      target: 'context-receipt',
      absent:
        'Open the receipt on an answer (press W). This section appears when that answer has a record of its context.',
      title: 'Kept, left out, and why',
      body: 'Counts are always shown, and the lines open on request. A note shows in its own words, read from its file as it reads now. A passage shows by its source and page.',
      placement: 'top',
    },
    {
      target: 'test-search',
      tab: 'sources',
      at: { route: '/n/$notebookId', needs: 'notebook' },
      absent: 'Test search appears in the Sources panel of a notebook that has sources.',
      title: 'Test a search without asking',
      body: 'See how a notebook ranks its passages for a question, and whether a turn would give each to the model, before you ask. Nothing is saved and no answer is made.',
      placement: 'left',
    },
  ],
};
