/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the attention ledger
 *  Ref      |  UR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One view with six claims arriving at once, and the
 *           |  ledger the arbiter writes for them: the safety claim
 *           |  granted, "needs you" granted, the agents merged into
 *           |  the bar, the value claim moved to the instrument,
 *           |  pride waiting, an extension's note gathered, and the
 *           |  motif at rest counted like any other claim.
 *  How      |  A fresh arbiter (not the window's) takes the claims in
 *           |  one call, so the ledger shows what each got. Other
 *           |  states show the same view as the claims change.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import { AttentionLedger } from './AttentionLedger';
import { createArbiter } from './attention';
import { P23B_CLAIMS, P23B_VIEW } from './attentionScenario';

function ledgerOf(
  drop: readonly string[] = [],
  extra: (a: ReturnType<typeof createArbiter>) => void = () => {},
) {
  const a = createArbiter({ log: () => undefined });
  a.claimMany(P23B_CLAIMS.filter((c) => !drop.includes(c.id)));
  extra(a);
  return (
    <div style={{ padding: 8, containerType: 'inline-size', height: '100%', overflow: 'auto' }}>
      <AttentionLedger entries={a.ledger()} />
    </div>
  );
}

export default defineStories({
  id: 'runtime.attention-ledger',
  title: 'Attention ledger',
  minTile: [240, 200],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'none' },
  states: {
    loading: na('The ledger is in memory; there is nothing to wait for.'),
    empty: () => {
      const a = createArbiter();
      return (
        <div style={{ padding: 8, containerType: 'inline-size', height: '100%', overflow: 'auto' }}>
          <AttentionLedger entries={a.ledger()} />
        </div>
      );
    },
    error: na('Nothing here can fail: it only reads what the arbiter holds.'),
    partial: na('The ledger is whole or empty; "after" below shows a view that changed.'),
    cancelled: na('Nothing here can be stopped.'),
    offline: na('The arbiter lives in the window and does not need Core.'),
    private: na('Claims carry no content, so a private notebook draws the same.'),
    noKey: na('No provider is involved.'),
    overBudget: na('Spend is a claim here ("near today\'s limit"), drawn in the main state.'),
    modelUnavailable: na('No model is involved.'),

    sixClaims: () => ledgerOf(),
    /** The approval is answered: pride gets the view only when nothing safety, waiting or live is left. */
    afterApproval: () =>
      ledgerOf([], (a) => {
        a.release('approve-push');
        a.release('claude-code-needs-you');
        a.release('agents');
        a.release('courtyard');
      }),
    hardWords: (c) => (
      <div style={{ padding: 8, containerType: 'inline-size', height: '100%', overflow: 'auto' }}>
        <AttentionLedger
          entries={(() => {
            const a = createArbiter();
            a.claimMany([
              {
                id: 'long',
                class: 'safety',
                kind: 'toast',
                view: P23B_VIEW,
                text: c.str.unbroken,
                how: c.str.sentence,
              },
            ]);
            return a.ledger();
          })()}
        />
      </div>
    ),
  },
});
