/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: How memory learns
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

export const memory: Tour = {
  id: 'memory',
  title: 'How memory learns',
  minutes: 1,
  start: { route: '/settings/$group', exact: '/settings/knowledge', hash: 'memoryLearns' },
  steps: [
    {
      target: 'setting:knowledge.memoryLearns',
      title: 'How freely it learns',
      body: 'Learn when sure keeps what it is confident about, with Undo. Always ask sends everything to the inbox. Do not learn leaves memory to you.',
      placement: 'bottom',
    },
    {
      target: 'setting:knowledge.passive',
      at: { route: '/settings/$group', exact: '/settings/knowledge', hash: 'passive' },
      title: 'Things said in passing',
      body: 'Said once, it waits in the inbox. Said a second time, it is kept. Nothing from a web page or a file is ever kept without your yes.',
      placement: 'bottom',
    },
    {
      target: 'memory-inbox',
      title: 'The inbox',
      body: 'Suggestions, standards learned from examples and lessons not yet seen twice wait here. Approve to keep one, choosing where.',
      placement: 'bottom',
    },
    {
      target: 'memory-used',
      at: { route: '/t/$threadId', needs: 'thread' },
      absent: 'Open the receipt on an answer (press W). When memory shaped it, the Used: line appears.',
      title: 'What an answer used',
      body: 'The Used: line in the receipt says which entries shaped the answer, each linked to its file.',
      placement: 'top',
    },
  ],
};
