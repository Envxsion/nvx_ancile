/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Correct this
 *  Ref      |  UR3 · contracts/correctThis.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "Correct this" under a claim in every state its
 *           |  contract declares.
 *  How      |  The pure view is drawn with fixed props; nothing calls
 *           |  Core.
 * ------------------------------------------------------------------
 */

import type { CorrectClaimResponse } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { correctThis } from '../contracts/correctThis';
import { CorrectView } from './CorrectThis';

const result = (text: string, over: Partial<CorrectClaimResponse> = {}): CorrectClaimResponse => ({
  message_id: 'm2',
  thread_id: 't1',
  claim_id: 'c1',
  original: 'It runs at 40 bar.',
  corrected: text,
  diff: [
    { type: 'same', text: 'It runs at ' },
    { type: 'del', text: '40' },
    { type: 'add', text },
    { type: 'same', text: ' bar.' },
  ],
  model_id: 'fake',
  evidence_used: 1,
  evidence_removed: 0,
  evidence_changed: 0,
  may_affect: [],
  ...over,
});

const box = (node: ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{node}</div>;
const refused = (title: string, hint: string) =>
  box(<CorrectView state={{ phase: 'refused', title, hint }} />);
const LONG = 'Supercalifragilisticexpialidocious'.repeat(3);

export default defineStories({
  id: 'drawer.correct-this',
  title: 'Correct this',
  minTile: [240, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  contract: correctThis,
  states: {
    loading: na('Nothing loads; the link is there as soon as the claim is.'),
    empty: na('A claim with no contradiction has no link.'),
    partial: na('A correction is written whole or not at all.'),
    cancelled: na('Leaving the panel does not stop a correction; the new version still appears.'),
    private: na('A private notebook uses a local model; the link looks the same.'),
    noKey: na('A missing key is said in the refusal line, as for any check.'),
    overBudget: na('The one-claim call limit is the "unsure" refusal.'),
    modelUnavailable: na('A model that cannot answer is the "error" state.'),
    error: () =>
      refused("The correction didn't reach Core", 'Check that NVX Ancile is running, then try again.'),
    offline: () => refused('Core is not answering', 'Try again in a moment.'),
    idle: () => box(<CorrectView state={{ phase: 'idle' }} />),
    working: () => box(<CorrectView state={{ phase: 'busy' }} />),
    done: () =>
      box(
        <CorrectView
          state={{
            phase: 'done',
            result: result('25', { may_affect: [{ id: 'c2', text: 'At 40 bar the seals wear faster.' }] }),
          }}
        />,
      ),
    refused: () =>
      refused(
        'This claim is in code',
        'Ancile does not rewrite code. Edit it yourself, using the evidence shown.',
      ),
    unsure: () =>
      refused(
        'The evidence does not settle a correction',
        'Edit the sentence yourself, or add a source that covers it.',
      ),
    longWord: () => box(<CorrectView state={{ phase: 'done', result: result(LONG) }} />),
  },
});
