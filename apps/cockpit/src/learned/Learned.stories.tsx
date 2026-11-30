/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: What NVX Ancile has learned
 *  Ref      |  UR3 · IL1a · contracts/learned.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: loading, nothing
 *           |  learned yet, an error, Core away, a private notebook,
 *           |  learning, enough evidence, a reset (by you and by
 *           |  drift), a lot of records and hard text.
 *  How      |  Fixtures only: LearnedView is drawn from plain data, so
 *           |  no story calls Core.
 * ------------------------------------------------------------------
 */

import type { SignalRecord, SignalsView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { learnedSettings } from '../contracts/learned';
import { LearnedView, type LearnedViewProps } from './Learned';

// The tile scrolls on purpose: a long list is read by scrolling, as it is in the app.
const wrap = (node: ReactNode) => (
  <div style={{ padding: 12, minWidth: 0, height: '100%', boxSizing: 'border-box', overflow: 'auto' }}>
    {node}
  </div>
);

const record = (c: StoryCtx, over: Partial<SignalRecord> = {}): SignalRecord => ({
  scope: 'global',
  subject_kind: 'model',
  subject: 'anthropic/claude-sonnet-5-5',
  name: c.hard ? c.str.model : 'Claude Sonnet 5.5',
  task: 'chat.default',
  task_words: c.hard ? c.str.german : 'everyday questions',
  counts: { passed_check: 37, failed_check: 3, regenerated: 2, latency: 41_000, cost: 0.3 },
  rate: 0.88,
  sample: 42,
  prior: 0.8,
  state: 'enough',
  latency_ms: 1_800,
  cost_usd: 0.007,
  last_at: c.ago(2 * 3_600_000),
  reset: null,
  ...over,
});

const view = (records: SignalRecord[], over: Partial<SignalsView> = {}): SignalsView => ({
  records,
  min_sample: 20,
  half_life_days: 30,
  daily_cap: 8,
  private_shared: false,
  explored_today: 2,
  explore_cap: 20,
  ...over,
});

const panel = (p: Partial<LearnedViewProps> & { view?: SignalsView }) =>
  wrap(<LearnedView state="ready" onReset={() => undefined} onRetry={() => undefined} {...p} />);

const learning = (c: StoryCtx) =>
  record(c, {
    subject: 'openai/sol',
    name: c.hard ? c.str.model : 'Sol',
    counts: { passed_check: 6, failed_check: 1 },
    rate: 6 / 7,
    sample: 7,
    state: 'learning',
  });

const helper = (c: StoryCtx) =>
  record(c, {
    subject_kind: 'decision_model',
    subject: 'jev-1.14',
    name: 'Jev 1.14',
    task: 'flow_router',
    task_words: 'flow routes',
    counts: { pick_held_up: 31, pick_overturned: 4 },
    rate: 31 / 35,
    sample: 35,
    latency_ms: null,
    cost_usd: 0,
  });

const stories = defineStories({
  id: 'learned.settings',
  title: 'What NVX Ancile has learned (Settings)',
  minTile: [320, 480],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low' },
  contract: learnedSettings,
  states: {
    loading: () => panel({ state: 'loading' }),
    empty: () => panel({ view: view([]) }),
    error: () => panel({ state: 'error', error: new Error('The records could not be read') }),
    partial: na('The records come whole from Core, or not at all (the error state).'),
    cancelled: na('Reset asks first and can be kept; nothing here runs long enough to cancel.'),
    offline: () => panel({ state: 'offline' }),
    private: (c) => panel({ view: view([record(c), learning(c)]), privateOpen: true }),
    noKey: na('Records are kept for every model, keyed or not; no key is needed to read them.'),
    overBudget: na('Nothing here spends: the records are counted from what was already recorded.'),
    modelUnavailable: na('A model that is not ready keeps its record and shows it the same way.'),
    aLotOfData: (c) =>
      panel({
        view: view(
          c.list(24, (i) =>
            record(c, {
              subject: `acme/model-${i}`,
              name: `Model ${i + 1}`,
              rate: ((i * 7) % 20) / 20,
              state: i % 3 === 0 ? 'learning' : 'enough',
            }),
          ),
        ),
      }),
    hardText: (c) => panel({ view: view([record(c), learning(c)]) }),
    learning: (c) => panel({ view: view([learning(c)]) }),
    enoughEvidence: (c) => panel({ view: view([record(c), helper(c)]) }),
    reset: (c) =>
      panel({
        view: view([
          record(c, {
            counts: {},
            rate: null,
            sample: 0,
            state: 'no_evidence',
            reset: { at: c.ago(60_000), reason: 'person' },
          }),
          record(c, {
            subject: 'openai/sol',
            name: 'Sol',
            counts: {},
            rate: null,
            sample: 0,
            state: 'no_evidence',
            reset: { at: c.ago(86_400_000), reason: 'drift' },
          }),
        ]),
      }),
  },
});

export default stories;
