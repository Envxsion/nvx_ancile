/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: What I'd change
 *  Ref      |  UR3 · RF1c · contracts/retro.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing to
 *           |  suggest, an error, Core away, a suggestion waiting, one
 *           |  that needs your yes, an applied one, a rolled-back one,
 *           |  advice only, a lot of data and hard text.
 *  How      |  Fixtures only: RetroView is drawn from plain data, so
 *           |  no story calls Core.
 * ------------------------------------------------------------------
 */

import type { RetroProposal, RetroView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { retroSettings } from '../contracts/retro';
import { RetroView as Panel, type RetroViewProps } from './Retro';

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

const proposal = (over: Partial<RetroProposal> = {}): RetroProposal => ({
  id: 'summarise_early-1',
  kind: 'summarise_early',
  subject: 'advanced.plannedCompaction',
  title: 'Summarise long threads early',
  evidence: {
    tasks: 40,
    line: '40 long answers carry about 38k tokens each and only 12% of it was read from the cache. Those cost about $4.80 a week; summarising early could save up to about $1.20.',
    saves_usd_week: 1.2,
  },
  spends_more: false,
  can_apply: true,
  ask: false,
  state: 'proposed',
  created_at: '2026-11-08T03:00:00.000Z',
  applied_at: null,
  rolled_back_because: null,
  hidden_until: null,
  ...over,
});

const data = (proposals: RetroProposal[] = [proposal()], over: Partial<RetroView> = {}): RetroView => ({
  enabled: true,
  tier: 'balanced',
  last_pass_at: '2026-11-08T03:00:00.000Z',
  passes_this_week: 1,
  passes_per_week: 1,
  proposals,
  remembered: 0,
  ...over,
});

const panel = (p: Partial<RetroViewProps>) =>
  wrap(<Panel state="ready" onAct={() => undefined} onRetry={() => undefined} {...p} />);

const stories = defineStories({
  id: 'efficiency.retro',
  title: 'What I’d change (Settings)',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: retroSettings,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () => panel({ data: data([], { passes_this_week: 0, last_pass_at: null }) }),
    error: () => panel({ state: 'error' }),
    partial: na('The card comes whole from Core, or not at all (the error state).'),
    cancelled: na('A change saves at once and has Undo; there is nothing long-running to cancel.'),
    offline: () => panel({ state: 'offline' }),
    private: na('No suggestion names a private notebook, and the pass asks no model.'),
    noKey: na('The pass uses rules over past answers; it needs no key.'),
    overBudget: na('The pass spends nothing; spending is governed by the budgets in Usage.'),
    modelUnavailable: na('The pass names a model only to describe past answers; none is called.'),
    aLotOfData: (c: StoryCtx) =>
      panel({
        data: data(
          c.list(30, (i) =>
            proposal({
              id: `drop_model-${i}`,
              kind: 'drop_model',
              title: `Stop choosing Acme model ${i + 1} for long tasks`,
              can_apply: false,
              evidence: {
                tasks: 12 + i,
                line: `Acme model ${i + 1} kept 31% of ${12 + i} long answers; Beta kept 90% of 40. It costs no more.`,
                saves_usd_week: null,
              },
            }),
          ),
        ),
      }),
    hardText: (c: StoryCtx) =>
      panel({
        data: data([
          proposal({
            title: c.str.model,
            evidence: { tasks: 12, line: c.str.sentence, saves_usd_week: null },
          }),
        ]),
        problem: c.str.sentence,
      }),
    proposed: () => panel({ data: data() }),
    needsYourYes: () => panel({ data: data([proposal({ ask: true })], { tier: 'manual' }) }),
    applied: () =>
      panel({
        data: data([proposal({ state: 'applied', applied_at: '2026-11-09T03:00:00.000Z' })], {
          tier: 'auto',
        }),
      }),
    rolledBack: () =>
      panel({
        data: data(
          [
            proposal({
              state: 'rolled_back',
              rolled_back_because: 'Answers cost more per task ($0.31 against $0.22) over 14 tasks.',
            }),
          ],
          { remembered: 1 },
        ),
      }),
    adviceOnly: () =>
      panel({
        data: data([
          proposal({
            id: 'stronger_model-1',
            kind: 'stronger_model',
            title: 'Use Opus 5.5 where Flash is often corrected',
            can_apply: false,
            spends_more: true,
            evidence: {
              tasks: 18,
              line: 'Flash kept 52% of 18 medium answers; Opus 5.5 kept 91% of 22. Opus 5.5 costs about $0.40 a task against $0.05.',
              saves_usd_week: null,
            },
          }),
        ]),
      }),
  },
});

export default stories;
