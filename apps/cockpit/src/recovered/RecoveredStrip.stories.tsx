/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: what was recovered
 *  Ref      |  DR1 · UR3 (contracts/recovered.ts recoveredStrip) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The row after an unclean stop, in every state it has:
 *           |  answers kept, drafts kept, runs waiting, all three
 *           |  with the lists open, a lot of them (capped), the offer
 *           |  of safe mode, and a full disk.
 *  How      |  RecoveredView is drawn with fixed data, so the check
 *           |  measures it at three widths in both worlds. Nothing
 *           |  here calls Core.
 * ------------------------------------------------------------------
 */

import type { Recovery } from '@nvx/contracts/recovery';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { recoveredStrip } from '../contracts/recovered';
import { RecoveredView } from './RecoveredStrip';

const NOW = new Date('2026-11-13T07:30:00Z');

const base = (over: Partial<Recovery>): Recovery => ({
  unclean: true,
  noticed_at: NOW.toISOString(),
  dismissed: false,
  answers: [],
  drafts: [],
  runs: [],
  safe_mode: { active: false, offered: false },
  disk_full: false,
  ...over,
});

const answer = (c: StoryCtx, i: number) => ({
  message_id: `msg_${i}`,
  thread_id: `thr_${i}`,
  thread_title: c.hard ? c.str.title : `Tax questions ${i}`,
  at: new Date(NOW.getTime() - (20 + i) * 60_000).toISOString(),
  chars: 410,
  preview: c.hard
    ? c.str.sentence.slice(0, 110)
    : 'The deduction applies when the home office is used regularly and',
});
const draft = (c: StoryCtx, i: number) => ({
  thread_id: `thr_d${i}`,
  parent_id: '',
  thread_title: c.hard ? c.str.title : `Trip to Pune ${i}`,
  at: new Date(NOW.getTime() - (30 + i) * 60_000).toISOString(),
  preview: 'Can you compare the two itineraries and',
});
const run = (c: StoryCtx, i: number) => ({
  run_id: `run_${i}`,
  thread_id: `thr_r${i}`,
  thread_title: c.hard ? c.str.title : `Release checklist ${i}`,
  at: new Date(NOW.getTime() - (25 + i) * 60_000).toISOString(),
  effects_total: i % 2,
});

const row = (_c: StoryCtx, r: Recovery, open = true) => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <RecoveredView recovery={r} now={NOW} open={open} />
  </div>
);

export default defineStories({
  id: 'recovered.strip',
  title: 'What was recovered',
  minTile: [280, 1250],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low' },
  contract: recoveredStrip,
  states: {
    partial: na('The row lists what Core found whole; a half-read list is never drawn.'),
    cancelled: na('Dismiss hides the row; there is nothing to cancel.'),
    noKey: na('Recovery uses no provider key.'),
    overBudget: na('Recovery does not spend.'),
    modelUnavailable: na('Recovery calls no model.'),
    // The row is drawn only once Core has answered: before that, and when Core is away, nothing shows.
    loading: na('The row is drawn only once Core has answered; before that nothing shows.'),
    error: na('If Core cannot say, the row is absent: nothing is claimed about a crash.'),
    offline: na('With Core away the app shows its own away state; the row is not drawn.'),
    empty: na('After a clean stop, or after Dismiss, the row draws nothing at all.'),
    // A private notebook's thread is named here, on this computer only.
    private: (c) =>
      row(c, base({ answers: [{ ...answer(c, 1), thread_title: 'Private: medical notes', preview: '' }] })),

    answers: (c) => row(c, base({ answers: [answer(c, 1), answer(c, 2)] })),
    drafts: (c) => row(c, base({ drafts: [draft(c, 1)] })),
    runs: (c) => row(c, base({ runs: [run(c, 1), run(c, 2)] })),
    everything: (c) => row(c, base({ answers: [answer(c, 1)], drafts: [draft(c, 1)], runs: [run(c, 1)] })),
    aLotOfData: (c) =>
      row(
        c,
        base({
          answers: Array.from({ length: 12 }, (_, i) => answer(c, i + 1)),
          drafts: Array.from({ length: 7 }, (_, i) => draft(c, i + 1)),
          runs: Array.from({ length: 3 }, (_, i) => run(c, i + 1)),
        }),
      ),
    safeOffer: (c) =>
      row(c, base({ answers: [answer(c, 1)], safe_mode: { active: false, offered: true } }), false),
    diskFull: (c) => row(c, base({ unclean: false, disk_full: true }), false),
  },
});
