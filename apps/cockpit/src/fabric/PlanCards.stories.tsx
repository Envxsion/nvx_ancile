/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: plan cards
 *  Ref      |  PV2a (spec PV2a §3) · UR3 contract plans.cards
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each place a plan can stand: asking you to confirm its
 *           |  maker's terms (and the second step for an unclear one),
 *           |  needing its tool, connected by the maker's report or by
 *           |  NVX Ancile's own count, nearly used, out, waiting for
 *           |  the next report, signed out, not allowed, off by default
 *           |  (Use anyway), and with turns waiting in line.
 *  How      |  The pure card view, fed from contract-checked fixtures,
 *           |  and the whole group over the fake Core for loading and
 *           |  a partly read list. The hard data lengthens names, the
 *           |  maker's words and the counts.
 * ------------------------------------------------------------------
 */

import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { planCard as planCardContract } from '../contracts/planCard';
import { useUi } from '../state/ui';
import { PlanCardView, PlansGroup } from './PlanCards';
import { type PlanFixture, planCard, planList } from './plans.fixtures';

const NOOP = { onConfirm: () => undefined, onSignIn: () => undefined, onCheck: () => undefined };

function view(c: StoryCtx, kind: PlanFixture) {
  return (
    <div style={{ padding: 8 }}>
      <PlanCardView card={planCard(kind, c.hard)} actions={NOOP} />
    </div>
  );
}

export default defineStories({
  id: 'plans.cards',
  contract: planCardContract,
  title: 'Plan cards',
  // The group at its narrowest (three cards, or one with its terms open): it lives in a page that scrolls.
  minTile: [320, 1280],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: (c) => {
      quietCore(c);
      useUi.setState({ demo: false });
      c.api('GET', '/plans', never);
      return (
        <div style={{ padding: 8 }}>
          <PlansGroup />
        </div>
      );
    },
    empty: na(
      'The built-in list always names the plans NVX Ancile knows; Core never sends a list with none.',
    ),
    error: na(
      'A failed read is the shared LoadFailed, drawn and checked in the state kit; this group adds nothing to it.',
    ),
    partial: (c) => {
      quietCore(c);
      useUi.setState({ demo: false });
      c.api('GET', '/plans', planList(['connected', 'connecting', 'needsTool']));
      return (
        <div style={{ padding: 8 }}>
          <PlansGroup />
        </div>
      );
    },
    cancelled: na(
      'Confirming is one press and signing in carries on in the maker’s tool; nothing to cancel.',
    ),
    offline: na(
      'Offline is the shared LoadFailed with its offline words, drawn and checked in the state kit.',
    ),
    private: na('A private notebook never uses a plan; the card is the same, and the picker says so.'),
    noKey: na('A plan is the maker’s own sign-in, in its own tool; NVX Ancile holds no key for it to miss.'),
    overBudget: na('A limit you set is FB1a’s payment sources; the plan card shows the maker’s figure.'),
    modelUnavailable: (c) => view(c, 'needsTool'),

    connecting: (c) => view(c, 'connecting'),
    confirmSecondStep: {
      render: (c) => view(c, 'unclearConfirm'),
      play: [{ do: 'click', target: '.plan-card__terms > button' }],
    },
    needsTool: (c) => view(c, 'needsTool'),
    connected: (c) => view(c, 'connected'),
    counted: (c) => view(c, 'counted'),
    approaching: (c) => view(c, 'approaching'),
    exhausted: (c) => view(c, 'exhausted'),
    waiting: (c) => view(c, 'waiting'),
    signedOut: (c) => view(c, 'signedOut'),
    notAllowed: (c) => view(c, 'notAllowed'),
    unclear: (c) => view(c, 'unclear'),
    unclearUseAnyway: {
      render: (c) => view(c, 'unclear'),
      play: [{ do: 'click', target: '.plan-card__terms > button' }],
    },
    queued: (c) => view(c, 'queued'),
    termsOpen: {
      render: (c) => view(c, 'needsTool'),
      play: [{ do: 'click', target: '.plan-card__details summary' }],
    },
  },
});
