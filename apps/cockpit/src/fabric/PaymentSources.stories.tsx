/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: payment sources
 *  Ref      |  PS1, FB1 · UR3 contract fabric.sources · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The order editor in every state its contract declares:
 *           |  at rest, focused, a row lifted while dragged, loading,
 *           |  empty, a failed read, a plan with no report yet, Core
 *           |  away, a stale report, a private notebook, a source at
 *           |  your limit, every source out, a signed-out engine and a
 *           |  plan stepped past on the ladder.
 *  How      |  Loading and the failed read go through the live panel
 *           |  with the fake Core; the rest draw the view from a
 *           |  fixture snapshot, so nothing is saved.
 * ------------------------------------------------------------------
 */

import type { PaymentOrder } from '@nvx/contracts';
import { defineStories, na, never } from '../../testbed/gallery/define';
import { paymentSources } from '../contracts/paymentSources';
import { type FabricVariant, fabricSnapshot } from './fabric.fixtures';
import { PaymentSourcesGroup, PaymentSourcesView } from './PaymentSources';

const noop = (_o: PaymentOrder) => undefined;

/** The panel sits in Settings' scrolling page; the story draws all of it. */
const PAGE = { padding: 12 } as const;

function View({ v = {}, readOnly, lifted }: { v?: FabricVariant; readOnly?: boolean; lifted?: string }) {
  return (
    <div style={PAGE}>
      <PaymentSourcesView
        snapshot={fabricSnapshot(v)}
        readOnly={!!readOnly}
        onSave={noop}
        onReset={() => undefined}
        {...(lifted && { lifted })}
      />
    </div>
  );
}

export default defineStories({
  id: 'fabric.sources',
  contract: paymentSources,
  title: 'Payment sources',
  // The whole panel at its narrowest (rows stack): it lives in a page that scrolls, never in a fixed box.
  minTile: [320, 1120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: (c) => {
      c.api('GET', '/fabric', never);
      return (
        <div style={PAGE}>
          <PaymentSourcesGroup />
        </div>
      );
    },
    empty: () => <View v={{ empty: true }} />,
    error: (c) => {
      c.api(
        'GET',
        '/fabric',
        {
          error: {
            code: 'http.unexpected',
            title: 'Payment sources could not be read',
            hint: 'Try again in a moment.',
            retryable: true,
            trace_id: 'trc_gallery',
            attempts: [],
            context: {},
          },
        },
        500,
      );
      return (
        <div style={PAGE}>
          <PaymentSourcesGroup />
        </div>
      );
    },
    partial: () => <View v={{ week: null }} />,
    cancelled: na(
      'A drag cancelled with Esc settles back where it was; nothing is saved, so the rest state shows it.',
    ),
    offline: () => <View readOnly />,
    private: () => <View />,
    noKey: () => <View v={{ empty: true }} />,
    overBudget: () => <View v={{ planAtLimit: true }} />,
    modelUnavailable: () => <View v={{ codexSignedOut: true }} />,

    rest: (c) => <View v={{ hard: c.hard }} />,
    focus: {
      render: () => <View />,
      play: [{ do: 'focus', target: '.fx-row__grip' }],
    },
    dragging: () => <View lifted="claude.credit" />,
    stale: () => <View v={{ stale: true }} />,
    atLimit: () => <View v={{ planAtLimit: true }} />,
    allOut: () => <View v={{ allOut: true }} />,
    signedOut: () => <View v={{ codexSignedOut: true }} />,
    ladderStepped: () => <View v={{ ladder: true }} />,
  },
});
