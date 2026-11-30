/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Handoff packs
 *  Ref      |  H5a (spec H5a) · CC5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Writing a handoff pack and starting from one.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const handoffPacks: Tour = {
  id: 'handoff-packs',
  title: 'Handoff packs',
  minutes: 2,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'palette',
      title: 'Write a handoff',
      body: 'Press Ctrl K and type handoff, or open the thread’s menu in the sidebar. It writes a short dated pack from the thread: the goal, what was decided, what is open and the next step.',
      placement: 'bottom',
    },
    {
      target: 'handoff-dialog',
      absent: 'The handoff dialog opens from a thread’s menu or from Keystone.',
      title: 'Read it, or start from it',
      body: 'A pack’s words stay behind Read it. A new thread, or a Claude Code session, can start from one. Secrets are masked before it is saved.',
      placement: 'left',
    },
    {
      target: 'pack-seam',
      absent: 'A thread that starts from a pack shows a line at its start saying so.',
      title: 'A thread says where it started',
      body: 'A line at the start of a thread names the pack it began from. If the repository moved on since the pack was written, the commits are listed before anything loads.',
      placement: 'bottom',
    },
  ],
};
