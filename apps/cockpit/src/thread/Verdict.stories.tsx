/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the fact-check verdict
 *  Ref      |  UR3 · contracts/factcheckVerdict.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The verdict under a claim in each state its contract
 *           |  declares: checking, holds, partly holds, doesn't hold,
 *           |  can't tell, failed, Core away, and a private notebook.
 *           |  The gallery holds the contract to these: a declared
 *           |  state with no drawing here fails the build.
 *  How      |  VerdictMark (thread/Claims.tsx) draws the four verdicts;
 *           |  the others are the same chip row with the words the
 *           |  Evidence panel uses.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { factcheckVerdict } from '../contracts/factcheckVerdict';
import { VerdictMark } from './Claims';

const row = (c: StoryCtx, mark: ReactNode, note?: string) => (
  <div style={{ padding: 8, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline' }}>
    {mark}
    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{c.str.sentence}</span>
    {note ? <span className="mute">{note}</span> : null}
  </div>
);

export default defineStories({
  id: 'thread.verdict',
  title: 'Fact-check verdict',
  minTile: [240, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  contract: factcheckVerdict,
  states: {
    loading: na('A check that is still running is the "checking" state, drawn below.'),
    empty: na('A claim with no check has no verdict to draw.'),
    error: (c) =>
      row(
        c,
        <span className="claim-card__wait" role="status">
          The check did not finish
        </span>,
        'Try again',
      ),
    partial: na('A verdict is whole or it is not drawn; a check in progress is "checking".'),
    cancelled: na('Stopping a check leaves the claims it had judged; nothing else changes.'),
    offline: (c) =>
      row(
        c,
        <span className="claim-card__wait" role="status">
          Core is not answering
        </span>,
        'The last verdicts are kept',
      ),
    private: (c) =>
      row(
        c,
        <span className="claim-card__wait" role="status">
          Checked on local sources only
        </span>,
      ),
    noKey: na('Checking uses the models already chosen; a missing key shows in the composer.'),
    overBudget: na('A check that would pass the limit asks first (see notify.toast).'),
    modelUnavailable: na('A judge that cannot answer is the "error" state.'),

    checking: (c) =>
      row(
        c,
        <span className="claim-card__wait" role="status">
          Checking
        </span>,
      ),
    holds: (c) => row(c, <VerdictMark verdict="verified" />),
    partlyHolds: (c) => row(c, <VerdictMark verdict="partly" />),
    doesNotHold: (c) => row(c, <VerdictMark verdict="contradicted" />),
    cannotTell: (c) => row(c, <VerdictMark verdict="unverified" />),
  },
});
