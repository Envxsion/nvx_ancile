/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Approve a tool call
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

export const approve: Tour = {
  id: 'approve',
  title: 'Approve a tool call',
  minutes: 1,
  start: null,
  steps: [
    {
      target: 'approvals',
      absent: 'No approvals are waiting right now. This shows in the status bar when the AI asks.',
      title: 'Approvals waiting',
      body: 'When the AI wants to do something that needs your say, it waits here. The mark in the top-left closes like a shield too.',
      waitFor: 'approval-opened',
      placement: 'top',
    },
    {
      target: 'approval-choices',
      absent: 'The choices appear once an approval is open.',
      title: 'Once, always, or not at all',
      body: 'Approve it once, or always for a pattern you choose. Risky actions only ever offer once. Everything you allow is listed in Settings → Privacy and permissions, and can be taken back.',
      placement: 'left',
    },
  ],
};
