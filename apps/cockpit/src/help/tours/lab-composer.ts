/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: The lab box: Plan, @file and !command
 *  Ref      |  H5a (spec H5a) · LB46
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Plan and Build, @file, !command and command files in the box of a coding thread.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const labComposer: Tour = {
  id: 'lab-composer',
  title: 'The lab box: Plan, @file and !command',
  minutes: 2,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'plan-build',
      absent: 'A coding thread, one linked to a repository, shows Plan and Build above the box.',
      title: 'Plan first, then Build',
      body: 'In Plan the agent reads freely and every edit and command asks. Build follows the notebook’s usual permissions. On a Claude Code thread, Plan is Claude Code’s own plan mode.',
      placement: 'top',
    },
    {
      target: 'composer',
      title: '@ names a file',
      body: 'Type @ to pick one of the repository’s files, found as you type. Its path goes into your text.',
      placement: 'top',
    },
    {
      target: 'composer',
      title: '! runs a command',
      body: 'Start with ! and a command. It asks, runs only once you say yes, and its output goes with your next message.',
      placement: 'top',
    },
    {
      target: 'composer',
      title: '/name uses a command file',
      body: 'A command file in the repository becomes /name. The prompt it makes is shown before it is sent, and a folder’s command files ask for your yes first.',
      placement: 'top',
    },
  ],
};
