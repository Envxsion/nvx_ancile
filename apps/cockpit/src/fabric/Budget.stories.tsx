/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: caps and free allowances
 *  Ref      |  UR3 · BG1 · contracts/budget.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing set,
 *           |  an error, Core away, the usual panel, an allowance near
 *           |  its margin, at it and used up, a cap near and reached,
 *           |  an ask waiting on you, a cap allowed past, a recent
 *           |  move for money, the add-a-cap form, a refusal, a lot of
 *           |  data and hard text.
 *  How      |  Fixtures only: BudgetView is drawn from plain data, so
 *           |  no story calls Core.
 * ------------------------------------------------------------------
 */

import type { BudgetStatus } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { budgetSettings } from '../contracts/budget';
import { BudgetView, type BudgetViewProps } from './Budget';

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

const AT = '2026-11-14T03:00:00.000Z';
const RESETS = '2026-11-14T13:00:00.000Z';

const allowance = (used: number, state: BudgetStatus['allowances'][number]['state']) => ({
  id: 'cloudflare_neurons',
  label: 'Cloudflare Workers AI',
  unit: 'neurons',
  used,
  limit: 10_000,
  ceiling: 9_950,
  state,
  resets_at: RESETS,
  reset_rule: '00:00 UTC',
  from: 'ancile_count' as const,
  may_be_lower: true,
  source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
});

const cap = (
  key: string,
  usd: number,
  used: number,
  over: Partial<BudgetStatus['caps'][number]['cap']> = {},
  grant: string | null = null,
): BudgetStatus['caps'][number] => {
  const share = used / usd;
  return {
    cap: { id: `cap_${key}`, scope: 'provider', key, per: 'day', usd, at_cap: 'switch', ...over },
    used_usd: used,
    share,
    state: share >= 1 ? 'at' : share >= 0.9 ? 'near' : 'under',
    resets_at: RESETS,
    words: `$${used.toFixed(2)} of $${usd.toFixed(2)} ${(over.per ?? 'day') === 'day' ? 'today' : 'this month'}`,
    allowed_until: grant,
  };
};

const data = (over: Partial<BudgetStatus> = {}): BudgetStatus => {
  const caps = over.caps ?? [
    cap('openai', 5, 1.4),
    cap('openrouter', 20, 6.2, { per: 'month', at_cap: 'ask' }),
  ];
  return {
    settings: { caps: caps.map((c) => c.cap), margins: {} },
    caps,
    allowances: [allowance(4_200, 'under')],
    decision_caps: [{ scope: 'provider', key: 'cloudflare', usd_per_day: 1 }],
    asks: [],
    switches: [],
    at: AT,
    ...over,
  };
};

const panel = (p: Partial<BudgetViewProps>) =>
  wrap(
    <BudgetView
      state="ready"
      onSave={() => undefined}
      onAnswer={() => undefined}
      onRetry={() => undefined}
      {...p}
    />,
  );

const stories = defineStories({
  id: 'fabric.budget',
  title: 'Caps and free allowances (Settings)',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: budgetSettings,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () => panel({ data: data({ caps: [], allowances: [], decision_caps: [] }) }),
    error: () => panel({ state: 'error' }),
    partial: na('The panel comes whole from Core, or not at all (the error state).'),
    cancelled: na('A change saves at once; there is nothing long-running to cancel.'),
    offline: () => panel({ state: 'offline' }),
    private: na(
      'Caps are workspace choices and only decide among routes already allowed; a private notebook never routes out, so none applies.',
    ),
    noKey: na('A free allowance appears only with its key; with none, the empty state says how to add one.'),
    overBudget: na('This panel is where the budgets are set; the cap-reached state shows one reached.'),
    modelUnavailable: na('A cap names a route or model by id and does not need it to be ready.'),
    aLotOfData: (c: StoryCtx) =>
      panel({
        data: data({
          caps: c.list(24, (i) =>
            cap(`provider-${i}`, 10, (i % 11) + 0.5, {
              at_cap: (['switch', 'ask', 'stop'] as const)[i % 3] ?? 'switch',
            }),
          ),
        }),
      }),
    hardText: (c: StoryCtx) =>
      panel({
        data: data({
          caps: [cap(c.str.model, 5, 2, { scope: 'model' })],
        }),
        problem: c.str.sentence,
      }),
    allowanceNear: () => panel({ data: data({ allowances: [allowance(9_000, 'near')] }) }),
    allowanceAtMargin: () => panel({ data: data({ allowances: [allowance(9_960, 'at_margin')] }) }),
    allowanceUsedUp: () => panel({ data: data({ allowances: [allowance(10_000, 'used_up')] }) }),
    capNear: () => panel({ data: data({ caps: [cap('openai', 5, 4.6)] }) }),
    capReached: () =>
      panel({
        data: data({
          caps: [cap('openai', 5, 5.2), cap('claude-sonnet-5-5', 3, 3.4, { scope: 'model', at_cap: 'stop' })],
        }),
      }),
    askWaiting: () =>
      panel({
        data: data({
          caps: [cap('openrouter', 20, 20.4, { per: 'month', at_cap: 'ask' })],
          asks: [
            {
              cap_id: 'cap_openrouter',
              words: '$20.00 a month for openrouter is reached: $20.40 of $20.00 this month',
              model: 'Claude Sonnet 5.5',
              at: AT,
            },
          ],
        }),
      }),
    allowedPastCap: () =>
      panel({ data: data({ caps: [cap('openrouter', 20, 20.4, { per: 'month', at_cap: 'ask' }, RESETS)] }) }),
    movedForMoney: () =>
      panel({
        data: data({
          switches: [
            {
              at: AT,
              cause: 'allowance',
              from: 'Cloudflare Workers AI',
              to: 'Jev on OpenRouter',
              words:
                'Cloudflare Workers AI is near the end of its free allowance, so Jev on OpenRouter answers before it runs out.',
              weaker: false,
            },
            {
              at: AT,
              cause: 'cap',
              from: 'OpenAI key',
              to: 'Claude Sonnet 5.5',
              words:
                'OpenAI key reached a spend cap you set, so Claude Sonnet 5.5 answers from here. Claude Sonnet 5.5 is a step below GPT-5.5, so the answer may be less thorough.',
              weaker: true,
            },
          ],
        }),
      }),
    addingACap: () => panel({ data: data(), adding: true }),
    refused: () =>
      panel({
        data: data(),
        problem:
          'This margin cannot be saved. Cloudflare Workers AI gives 10,000 neurons free, so the point to move on at cannot be higher.',
      }),
  },
});

export default stories;
