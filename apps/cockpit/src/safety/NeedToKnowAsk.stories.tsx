/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the need-to-know ask
 *  Ref      |  SC4 · contracts/needToKnow.ts · LI1 (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The section the approval card shows when the need-to-
 *           |  know check asks: kinds found, no purpose given (with
 *           |  its field), unsure kinds, rules only, a purpose saved,
 *           |  and the field's save failing or Core away.
 *  How      |  NeedToKnowAsk is drawn on the approval card's slab with
 *           |  fixed data, so the check measures it at three widths in
 *           |  both worlds. The hard data puts long words in the
 *           |  destination and the purpose.
 * ------------------------------------------------------------------
 */

import type { NeedToKnowInfo } from '@nvx/contracts/safety';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { needToKnowAsk } from '../contracts/needToKnow';
import { NeedToKnowAsk, NeedToKnowLoading } from './NeedToKnowCard';

const info = (over: Partial<NeedToKnowInfo> = {}): NeedToKnowInfo => ({
  verdict: 'ask',
  boundary: 'outside',
  kinds: ['identifiers', 'exact_figures'],
  unsure: [],
  rung: 'model',
  purpose: 'Tell the supplier the invoice is paid',
  destination: 'an email',
  ...over,
});

/** The section as the approval card holds it: full width, with the card's own padding around it. */
const card = (v: ReactNode) => <div style={{ padding: 16, display: 'grid', minWidth: 0 }}>{v}</div>;

const hard = (c: StoryCtx, i: NeedToKnowInfo): NeedToKnowInfo =>
  c.hard
    ? {
        ...i,
        destination: c.str.path.slice(0, 120),
        purpose: i.purpose ? c.str.paragraph.slice(0, 500) : null,
      }
    : i;

export default defineStories({
  id: 'safety.need-to-know-ask',
  title: 'Need-to-know ask',
  minTile: [320, 520],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'high' },
  contract: needToKnowAsk,
  states: {
    empty: na('It is only drawn when the check found something or needs a purpose.'),
    partial: na('The check answers whole: kinds found, or kinds it was unsure of (see "unsure").'),
    cancelled: na('Declining is the approval card’s own answer; this section has nothing to cancel.'),
    private: na('Nothing leaves a private notebook, so the check never asks there.'),
    noKey: na('With no decision model the fixed rules answer: see "rules only".'),
    overBudget: na('A decision model past its cap is skipped like a missing one: see "rules only".'),
    modelUnavailable: na('An unavailable model leaves the rules to answer: see "rules only".'),

    loading: () => card(<NeedToKnowLoading />),
    error: (c) =>
      card(
        <NeedToKnowAsk
          info={hard(c, info({ purpose: null, rung: 'no_purpose', kinds: ['contact_details'] }))}
          runId="run_story"
          purposeText="Confirm the order with the supplier"
          purposeState={{ error: 'That run has finished, so its purpose was not saved' }}
        />,
      ),
    offline: () =>
      card(
        <NeedToKnowAsk
          info={info({ purpose: null, rung: 'no_purpose' })}
          runId="run_story"
          purposeText="Confirm the order"
          purposeState={{ error: 'It did not reach Core. Check NVX Ancile is running.' }}
        />,
      ),
    hardText: (c) => card(<NeedToKnowAsk info={hard(c, info({ kinds: ['names', 'internal_specifics'] }))} />),
    kindsFound: (c) =>
      card(<NeedToKnowAsk info={hard(c, info({ rung: 'rewrite_used' }))} runId="run_story" />),
    noPurpose: (c) =>
      card(
        <NeedToKnowAsk
          info={hard(
            c,
            info({ purpose: null, rung: 'no_purpose', kinds: ['identifiers', 'contact_details'] }),
          )}
          runId="run_story"
        />,
      ),
    unsure: (c) =>
      card(
        <NeedToKnowAsk
          info={hard(c, info({ kinds: ['names', 'timings'], unsure: ['names', 'timings'] }))}
          runId="run_story"
        />,
      ),
    rulesOnly: (c) =>
      card(
        <NeedToKnowAsk
          info={hard(
            c,
            info({
              rung: 'rules',
              kinds: ['identifiers', 'contact_details', 'timings'],
              counts: { identifiers: 2, contact_details: 1, timings: 3 },
            }),
          )}
          runId="run_story"
        />,
      ),
    purposeSaved: () =>
      card(
        <NeedToKnowAsk
          info={info({ purpose: null, rung: 'no_purpose' })}
          runId="run_story"
          purposeState="saved"
        />,
      ),
  },
});
