/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Allow similar
 *  Ref      |  R1 · UR3 (contracts/autonomy.ts similarChoice) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The approval card's "Allow similar" in each tier that
 *           |  offers it: Balanced (in this thread, a quiet choice),
 *           |  Auto (the primary choice), and Auto set for a notebook.
 *  How      |  The line and the buttons drawn on their own, as they sit
 *           |  above the card's actions, so the check measures them at
 *           |  three widths in both worlds without the rest of the card.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { SimilarOffer } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { similarChoice } from '../contracts/autonomy';
import { SimilarButton, SimilarLine } from './SimilarChoice';

const noop = () => undefined;

const offer = (over: Partial<SimilarOffer> = {}): SimilarOffer => ({
  action_pattern: 'shell.exec',
  resource_pattern: 'shell:pnpm test*',
  covers: 'Running pnpm test, with any options',
  scope: 'thread',
  tier: 'balanced',
  tier_reason: 'Balanced, the setting for everywhere',
  ...over,
});

/** As it sits in the card: the line, then the actions. */
const inCard = (o: SimilarOffer, primary: boolean): ReactNode => (
  <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
    <SimilarLine offer={o} reason={o.tier_reason} />
    <div className="ap-dialog__actions" data-similar>
      <Button type="button">Decline</Button>
      <SimilarButton offer={o} primary={primary} onAllow={noop} />
      <Button type="button" variant={primary ? 'secondary' : 'primary'}>
        Approve once
      </Button>
    </div>
  </div>
);

export default defineStories({
  id: 'approvals.similar',
  title: 'Allow similar',
  minTile: [320, 220],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'high' },
  contract: similarChoice,
  states: {
    loading: na('The offer arrives with the approval itself; there is nothing to load.'),
    empty: na('Nothing is drawn when the tier offers nothing (Manual, critical, never generalised).'),
    error: na('A refused "similar" is said by the card’s own error toast.'),
    partial: na('An offer is whole or absent.'),
    cancelled: na('Closing the card leaves the request waiting; nothing was saved.'),
    offline: na('Core away is the card’s own offline state; this part draws nothing new for it.'),
    private: na('A private notebook’s offer looks the same; its grant stays in that notebook.'),
    noKey: na('Approving does not use a provider key.'),
    overBudget: na('Spending never generalises, so no offer is drawn for it.'),
    modelUnavailable: na('Approving does not call a model.'),

    rest: () => inCard(offer(), false),
    inThread: (c) =>
      inCard(offer(c.hard ? { covers: `Writing files directly in /workspace/${c.str.path}` } : {}), false),
    primary: () =>
      inCard(
        offer({ tier: 'auto', scope: 'notebook', tier_reason: 'Auto, the setting for everywhere' }),
        true,
      ),
    inNotebook: () =>
      inCard(offer({ tier: 'auto', scope: 'notebook', tier_reason: 'Auto, set for this notebook' }), true),
  },
});
