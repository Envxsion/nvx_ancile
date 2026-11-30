/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Value by model
 *  Ref      |  UR3 · RF1a · contracts/valueMap.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing
 *           |  yet, an error, Core away, private notebooks only, too
 *           |  few runs (hollow dots), one model only, the usual map,
 *           |  a lot of dots and hard text.
 *  How      |  Fixtures only: ValueMapView is drawn from plain data, so
 *           |  no story calls Core.
 * ------------------------------------------------------------------
 */

import type { ValueDot, ValueMap } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { valueMapSettings } from '../contracts/valueMap';
import { ValueMapView, type ValueMapViewProps } from './ValueMap';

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

const dot = (over: Partial<ValueDot> = {}): ValueDot => ({
  model_id: 'anthropic/claude-opus-5-5',
  name: 'Opus 5.5',
  effort: 'low',
  tasks: 10,
  ms: 80_000,
  cost_usd: 0.55,
  kept: 9,
  cache_share: 0.62,
  hollow: false,
  private_only: false,
  ...over,
});

const map = (dots: ValueDot[], over: Partial<ValueMap> = {}): ValueMap => ({
  task: 'chat.default',
  length: 'short',
  lengths: [
    { length: 'short', tasks: dots.reduce((n, d) => n + d.tasks, 0) },
    { length: 'medium', tasks: 6 },
  ],
  dots,
  days: 90,
  min_tasks: 10,
  excluded: 0,
  private_only: false,
  ...over,
});

const usual = (c: StoryCtx) => [
  dot({ name: c.hard ? c.str.model : 'Opus 5.5' }),
  dot({ effort: 'high', tasks: 14, ms: 190_000, cost_usd: 1.4, kept: 13 }),
  dot({
    model_id: 'deepseek/flash',
    name: 'DeepSeek Flash',
    effort: null,
    tasks: 42,
    ms: 21_000,
    cost_usd: 0.012,
    kept: 33,
  }),
  dot({
    model_id: 'local/qwen',
    name: 'Qwen 3 (this computer)',
    effort: null,
    tasks: 18,
    ms: 46_000,
    cost_usd: 0,
    kept: 12,
  }),
];

const panel = (p: Partial<ValueMapViewProps>) =>
  wrap(<ValueMapView state="ready" onLength={() => undefined} onRetry={() => undefined} {...p} />);

const stories = defineStories({
  id: 'efficiency.value-map',
  title: 'Value by model (Settings)',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low' },
  contract: valueMapSettings,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () => panel({ map: map([], { lengths: [] }) }),
    error: () => panel({ state: 'error' }),
    partial: na('The map comes whole from Core, or not at all (the error state).'),
    cancelled: na('Nothing here runs long enough to cancel: it reads answers already recorded.'),
    offline: () => panel({ state: 'offline' }),
    private: (c) =>
      panel({
        map: map(
          usual(c).map((d) => ({ ...d, private_only: true })),
          { private_only: true },
        ),
      }),
    noKey: na('The map reads answers already recorded; no key is needed to draw it.'),
    overBudget: na('Nothing here spends: it reads what was already billed.'),
    modelUnavailable: na('A model that is not ready keeps its dot from the answers it gave.'),
    aLotOfData: (c) =>
      panel({
        map: map(
          c.list(24, (i) =>
            dot({
              model_id: `acme/model-${i}`,
              name: `Model ${i + 1}`,
              effort: (['low', 'medium', 'high', null] as const)[i % 4] ?? null,
              tasks: 5 + ((i * 7) % 40),
              ms: 2_000 + i * 9_000,
              cost_usd: i % 5 === 0 ? 0 : 0.002 * (i + 1) ** 2,
              kept: 3 + (i % 5),
              hollow: 5 + ((i * 7) % 40) < 10,
            }),
          ),
        ),
      }),
    hardText: (c) => panel({ map: map(usual(c)) }),
    tooFewRuns: () =>
      panel({
        map: map([
          dot({ tasks: 4, kept: 3, hollow: true }),
          dot({
            model_id: 'deepseek/flash',
            name: 'DeepSeek Flash',
            effort: null,
            tasks: 7,
            kept: 5,
            ms: 20_000,
            cost_usd: 0.01,
            hollow: true,
          }),
        ]),
      }),
    oneModelOnly: () =>
      panel({ map: map([dot({ tasks: 31, kept: 27 })], { lengths: [{ length: 'short', tasks: 31 }] }) }),
  },
});

export default stories;
