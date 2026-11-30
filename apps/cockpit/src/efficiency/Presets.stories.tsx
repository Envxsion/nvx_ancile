/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Cheaper routes
 *  Ref      |  UR3 · RF1b · contracts/presets.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing to
 *           |  choose from, an error, Core away, the usual panel, a
 *           |  builder that cannot call tools, Plan, Build, Review on,
 *           |  Budget on, incomplete pills, a lot of models and hard
 *           |  text.
 *  How      |  Fixtures only: PresetsView is drawn from plain data, so
 *           |  no story calls Core.
 * ------------------------------------------------------------------
 */

import type { PresetsView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { presetsSettings } from '../contracts/presets';
import { PresetsView as Panel, type PresetsViewProps } from './Presets';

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

const models = [
  { id: 'anthropic/opus', name: 'Opus 5.5', billing: 'plan' as const },
  { id: 'deepseek/flash', name: 'DeepSeek Flash', billing: 'key' as const },
  { id: 'local/qwen', name: 'Qwen 3 (this computer)', billing: 'local' as const },
];

const budget = (on: boolean): PresetsView['budget'] => ({
  on,
  can_undo: on,
  parts: [
    {
      id: 'factcheck',
      label: 'Fact check',
      value: 'A fast model, from another family than the writer',
      stored: 'auto',
    },
    { id: 'titles', label: 'Thread titles', value: 'The smallest model', stored: 'auto' },
    { id: 'memory', label: 'Memory learning', value: 'A fast model', stored: 'auto' },
  ],
});

const pill = (
  phase: 'plan' | 'build' | 'review',
  model: string | null,
  over: Partial<PresetsView['pills'][number]> = {},
): PresetsView['pills'][number] => {
  const m = models.find((x) => x.id === model);
  return {
    phase,
    model,
    name: m?.name ?? null,
    billing: m?.billing ?? 'none',
    ready: !!m,
    can_build: true,
    ...over,
  };
};

const data = (over: Partial<PresetsView> = {}, on = false): PresetsView => ({
  doc: {
    plan_build_review: {
      on,
      pills: [
        { phase: 'plan', model: 'anthropic/opus' },
        { phase: 'build', model: 'deepseek/flash' },
        { phase: 'review', model: 'anthropic/opus' },
      ],
    },
    budget: { on: false },
  },
  pills: [pill('plan', 'anthropic/opus'), pill('build', 'deepseek/flash'), pill('review', 'anthropic/opus')],
  models,
  budget: budget(false),
  ...over,
});

const panel = (p: Partial<PresetsViewProps>) =>
  wrap(<Panel state="ready" onAct={() => undefined} onRetry={() => undefined} {...p} />);

const stories = defineStories({
  id: 'efficiency.presets',
  title: 'Cheaper routes (Settings)',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: presetsSettings,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () =>
      panel({
        data: data({
          models: [],
          pills: [pill('plan', null), pill('build', null), pill('review', null)],
        }),
      }),
    error: () => panel({ state: 'error' }),
    partial: na('The panel comes whole from Core, or not at all (the error state).'),
    cancelled: na('A change saves at once; there is nothing long-running to cancel.'),
    offline: () => panel({ state: 'offline' }),
    private: na('Presets are workspace choices; a private notebook follows the same routing rules.'),
    noKey: na('A model with no key is not offered as a choice; with none ready the empty state says so.'),
    overBudget: na('Choosing a model spends nothing; spending is governed by the budgets in Usage.'),
    modelUnavailable: na(
      'A model that is not ready shows ", not ready" on its chip, as in the incomplete state.',
    ),
    aLotOfData: (c: StoryCtx) =>
      panel({
        data: data({
          models: c.list(40, (i) => ({
            id: `acme/model-${i}`,
            name: `Acme model ${i + 1}`,
            billing: (['plan', 'key', 'local'] as const)[i % 3] ?? 'key',
          })),
        }),
      }),
    hardText: (c: StoryCtx) =>
      panel({
        data: data({
          models: [{ id: 'long/one', name: c.str.model, billing: 'key' }],
          pills: [pill('plan', null), pill('build', null), pill('review', null)],
        }),
        problem: c.str.sentence,
      }),
    builderCannotBuild: () =>
      panel({
        data: data({
          pills: [
            pill('plan', 'anthropic/opus'),
            pill('build', 'local/qwen', { can_build: false }),
            pill('review', 'anthropic/opus'),
          ],
        }),
      }),
    planBuildReviewOn: () => panel({ data: data({}, true) }),
    budgetOn: () => panel({ data: data({ budget: budget(true) }) }),
    incomplete: () =>
      panel({
        data: data({
          pills: [
            pill('plan', 'anthropic/opus'),
            pill('build', null),
            pill('review', 'anthropic/opus', { ready: false }),
          ],
        }),
        problem: 'Choose a model for each of the three pills first. Plan, Build and Review each need one.',
      }),
  },
});

export default stories;
