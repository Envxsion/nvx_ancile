/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Free models
 *  Ref      |  UR3 · FR1 · contracts/free.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing
 *           |  listed, an error, Core away, a list read in part, the
 *           |  usual list, a paused offer, a quarantined one, a cloaked
 *           |  model, an offer with an end date, the offers waiting
 *           |  for a second source and those no longer listed, one
 *           |  row open on its details, the check switched off, a
 *           |  refusal, a lot of data and hard text.
 *  How      |  Fixtures only: FreeModelsView is drawn from plain data,
 *           |  so no story calls Core.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import freeModels from '../contracts/free.contract';
import { ModelLine } from '../receipt/whyReasons';
import { FreeModelsView, type FreeModelsViewProps } from './FreeModels';
import {
  cloudflare,
  endsSoon,
  gone,
  groq,
  local,
  marked,
  mistral,
  NOW,
  offer,
  paused,
  plan,
  quarantined,
  report,
  stealth,
  usual,
  waiting,
} from './free.fixtures';

const wrap = (node: ReactNode) => (
  <div
    style={{
      padding: 12,
      minWidth: 0,
      height: '100%',
      boxSizing: 'border-box',
      overflow: 'auto',
      overscrollBehavior: 'contain',
    }}
  >
    {node}
  </div>
);

const panel = (p: Partial<FreeModelsViewProps>) =>
  wrap(
    <FreeModelsView
      state="ready"
      now={NOW}
      onCheck={() => undefined}
      onSetCheck={() => undefined}
      onLook={() => undefined}
      onRetry={() => undefined}
      {...p}
    />,
  );

const stories = defineStories({
  id: 'free.models',
  title: 'Free models (Settings)',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: freeModels,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () => panel({ data: report([]) }),
    error: () => panel({ state: 'error' }),
    partial: () =>
      panel({
        data: report([offer(), cloudflare(), groq()], {
          check: {
            checked_at: '2026-11-22T00:30:00.000Z',
            attempt_at: '2026-11-22T00:30:00.000Z',
            ok: false,
            failures: 1,
            next_at: '2026-11-22T01:30:00.000Z',
            sources: [
              { source: 'openrouter', ok: true, count: 4, error_code: null, error_title: null },
              {
                source: 'models_dev',
                ok: false,
                count: 0,
                error_code: 'models.list_unavailable',
                error_title: 'models.dev did not give its model list',
              },
            ],
            skipped: [],
          },
        }),
      }),
    cancelled: na('A check is one short request; there is nothing long-running to cancel.'),
    offline: () => panel({ state: 'offline' }),
    private: na(
      'The list is the same for every notebook; a private notebook uses only models on this computer, and the closing line says so.',
    ),
    noKey: na('Free offers need no key to be listed; using one asks for its key where keys are kept.'),
    overBudget: na('A free offer has no price; the spend caps panel above is where limits on money are set.'),
    modelUnavailable: na(
      'An offer that is gone or waiting is its own state here: see the waiting and gone rows.',
    ),
    aLotOfData: (c: StoryCtx) =>
      panel({
        data: report(
          c.list(40, (i) =>
            offer({
              id: `openrouter/vendor-${i}/model-${i}:free`,
              model: `vendor-${i}/model-${i}:free`,
              name: `Vendor ${i}: Model ${i} (free)`,
              status: i % 9 === 0 ? 'paused' : 'usable',
            }),
          ),
        ),
      }),
    hardText: (c: StoryCtx) =>
      panel({
        data: report([
          offer({ name: c.str.model, provider_name: c.str.sentence }),
          local({ name: c.str.model }),
        ]),
        problem: c.str.sentence,
      }),
    paused: () => panel({ data: report([paused(), offer(), cloudflare()]) }),
    quarantined: () => panel({ data: report([quarantined(), offer(), cloudflare()]) }),
    marked: () => panel({ data: report([marked(), offer(), cloudflare()]) }),
    // FR1b: the Why pane's model line when a free offer answered, with the provider's terms as they were then.
    whyLine: () =>
      wrap(
        <div className="side-pane__plain">
          <ModelLine
            name="Meta: Llama 3.3 70B Instruct (free)"
            free={{
              offer_id: 'openrouter/meta-llama/llama-3.3-70b-instruct:free',
              name: 'Meta: Llama 3.3 70B Instruct (free)',
              data_terms: 'kept_30_days',
              terms_words: 'Kept up to 30 days',
              terms_read: '2026-10-20',
            }}
          />
        </div>,
      ),
    stealth: () => panel({ data: report([stealth(), offer(), cloudflare()]) }),
    endsSoon: () => panel({ data: report([endsSoon(), offer(), mistral()]) }),
    waitingOthers: () => panel({ data: report([offer(), waiting(), gone(), plan()]), showOthers: true }),
    detailsOpen: () => panel({ data: usual(), openId: offer().id }),
    checkOff: () => panel({ data: report([offer(), groq()], { settings: { check: false } }) }),
    refused: () =>
      panel({
        data: usual(),
        problem:
          'The free models were checked a moment ago. The list can be checked again after a minute. Try again shortly.',
      }),
  },
});

export default stories;
