/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the need-to-know trim
 *  Ref      |  SC4 · contracts/needToKnow.ts · LI1 (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The quiet line in a run's step when the agent was told
 *           |  to take detail out before a message left: the kinds
 *           |  found by a model, the kinds the rules counted, and long
 *           |  words.
 *  How      |  NeedToKnowTrim inside the step's body, with fixed data,
 *           |  at three widths in both worlds.
 * ------------------------------------------------------------------
 */

import type { NeedToKnowInfo } from '@nvx/contracts/safety';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { needToKnowTrim } from '../contracts/needToKnow';
import { NeedToKnowTrim } from './NeedToKnowCard';
import '../styles/tools.css';

const info = (over: Partial<NeedToKnowInfo> = {}): NeedToKnowInfo => ({
  verdict: 'trim',
  boundary: 'outside',
  kinds: ['identifiers', 'exact_figures'],
  unsure: [],
  rung: 'model',
  purpose: 'Tell the supplier the invoice is paid',
  destination: 'an email',
  ...over,
});

/** The open step's body, where the line sits. */
const step = (v: ReactNode) => <div className="tool-step__body">{v}</div>;

export default defineStories({
  id: 'safety.need-to-know-trim',
  title: 'Need-to-know trim',
  minTile: [240, 360],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  contract: needToKnowTrim,
  states: {
    loading: na('The line is drawn from the step’s own result; there is nothing to load.'),
    empty: na('A step that was not trimmed has no line.'),
    error: na('A trim is a result, not a request; it cannot fail on its own.'),
    partial: na('A trim names every kind it asked to remove, or it is not drawn.'),
    cancelled: na('Nothing left, so there is nothing to undo; the agent writes it again.'),
    offline: na('The line is part of the step already in the thread; Core away changes nothing.'),
    private: na('Nothing leaves a private notebook, so nothing is ever trimmed there.'),
    noKey: na('A trim needs a decision model’s answer; without one the check asks instead.'),
    overBudget: na('A capped decision model is skipped; the check then asks instead of trimming.'),
    modelUnavailable: na('With no model the rules ask; they never trim on their own.'),

    trimmed: () => step(<NeedToKnowTrim info={info()} />),
    counted: () =>
      step(
        <NeedToKnowTrim
          info={info({
            kinds: ['identifiers', 'names', 'timings'],
            counts: { identifiers: 3, names: 1, timings: 2 },
            destination: 'GitHub',
          })}
        />,
      ),
    hardText: (c) =>
      step(
        <NeedToKnowTrim
          info={info({
            kinds: ['internal_specifics', 'contact_details', 'secrets'],
            destination: c.hard ? c.str.path.slice(0, 120) : 'the tool server mailer',
          })}
        />,
      ),
  },
});
