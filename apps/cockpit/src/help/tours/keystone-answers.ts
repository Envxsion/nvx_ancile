/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Keystone: answers and chains
 *  Ref      |  H5a (spec H5a) · K4a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Answers in Keystone, chains with one preview, and commands that ask more.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const keystoneAnswers: Tour = {
  id: 'keystone-answers',
  title: 'Keystone: answers and chains',
  minutes: 2,
  start: null,
  steps: [
    {
      target: 'palette',
      title: 'Open Keystone',
      body: 'Press Ctrl K, or Command K on a Mac. It finds anything and runs any command. The next cards show what is new in the box.',
      waitFor: 'palette-opened',
      placement: 'bottom',
    },
    {
      target: 'keystone-input',
      absent: 'Press Ctrl K to open Keystone. Type a question in the plain box and Answer is offered.',
      title: 'Ask in the plain box',
      body: 'Type a question and Answer “…” is offered. Nothing is sent until you press Enter. The cheapest model that can answer replies, with numbered sources you can open. Open as a thread keeps it.',
      placement: 'bottom',
    },
    {
      target: 'keystone-input',
      absent: 'Press Ctrl K to open Keystone. Put › between two requests to chain them.',
      title: 'Chain steps with ›',
      body: 'Put › between steps, such as threads about drift › export as Markdown. One preview lists every step, who decides it and whether it can be undone. A step that would ask pauses the chain there.',
      placement: 'bottom',
    },
    {
      target: 'setting:accessibility.keystoneFriction',
      at: { route: '/settings/$group', exact: '/settings/accessibility', hash: 'keystoneFriction' },
      title: 'Make a command ask more',
      body: 'Press Tab on a command in Keystone and choose Ask me to hold Enter, or Ask me to type its name. It applies alone and inside a chain, on top of the permission gate.',
      placement: 'bottom',
    },
  ],
};
