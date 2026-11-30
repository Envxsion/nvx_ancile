/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Auto review
 *  Ref      |  R1 · UR3 (contracts/autonomy.ts autoReviewSettings)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The panel in each state: the built-in chain, a reviewer
 *           |  turned off, a model you chose (off this computer), a
 *           |  rule with its preview, a rule that would stop nearly
 *           |  everything, no reviewers on, loading and a failed read.
 *  How      |  AutoReviewView is drawn on its own with fixed data, so
 *           |  the check measures it at three widths in both worlds.
 * ------------------------------------------------------------------
 */

import { type AutoReviewConfig, DEFAULT_AUTO_REVIEW } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { autoReviewSettings } from '../contracts/autonomy';
import { AutoReviewView, type AutoReviewViewProps, type ReviewerModel } from './AutoReviewSettings';

const noop = () => undefined;
const MODELS: ReviewerModel[] = [
  { id: 'or_haiku', name: 'Claude Haiku (OpenRouter)', local: false },
  { id: 'ollama_qwen3_8b', name: 'Qwen3 8B', local: true },
];

const base: AutoReviewConfig = structuredClone(DEFAULT_AUTO_REVIEW);
const withChoices: AutoReviewConfig = {
  ...base,
  chain: [
    { kind: 'model', model: 'or_haiku', enabled: true },
    { kind: 'decisions', model: null, enabled: false },
    { kind: 'decisions_local', model: null, enabled: true },
    { kind: 'local_model', model: null, enabled: true },
  ],
  rules: [
    {
      id: 'rul_story001',
      effect: 'ask',
      action: 'shell.exec',
      resource: 'shell:git push*',
      note: 'Pushes go past review',
      enabled: true,
      created_at: '2026-11-12T00:00:00Z',
    },
    {
      id: 'rul_story002',
      effect: 'block',
      action: 'fs.*',
      resource: 'fs:/workspace/finance/**',
      note: null,
      enabled: false,
      created_at: '2026-11-12T00:00:00Z',
    },
  ],
};

const props = (over: Partial<AutoReviewViewProps> = {}): AutoReviewViewProps => ({
  status: 'ready',
  config: base,
  models: MODELS,
  onSave: noop,
  onPreview: noop,
  onAddRule: noop,
  onToggleRule: noop,
  onRemoveRule: noop,
  onRetry: noop,
  ...over,
});

/** The panel sits inside the host Settings gives every panel (routes/settings/panels.tsx). */
const hosted = (v: ReactNode) => <div className="st-panel">{v}</div>;

export default defineStories({
  id: 'auto.review-settings',
  title: 'Auto review',
  minTile: [320, 1500],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: autoReviewSettings,
  states: {
    partial: na('The configuration is read whole or not at all.'),
    cancelled: na('Each change is saved when it is made; there is nothing to cancel.'),
    noKey: na('A reviewer with no key is skipped at review time; the panel itself needs none.'),
    overBudget: na('The panel does not spend; a paid reviewer is counted in Usage when it is asked.'),
    modelUnavailable: na('A reviewer that is down is skipped at review time; the panel lists it as set.'),

    loading: () => hosted(<AutoReviewView {...props({ status: 'pending', config: undefined })} />),
    error: () =>
      hosted(
        <AutoReviewView {...props({ status: 'error', config: undefined, error: new Error('offline') })} />,
      ),
    offline: () =>
      hosted(
        <AutoReviewView
          {...props({ status: 'error', config: undefined, error: new Error('Core is away') })}
        />,
      ),
    empty: () =>
      hosted(
        <AutoReviewView
          {...props({ config: { ...base, chain: base.chain.map((r) => ({ ...r, enabled: false })) } })}
        />,
      ),
    private: () => hosted(<AutoReviewView {...props({ config: withChoices })} />),
    chain: () => hosted(<AutoReviewView {...props()} />),
    chosenModel: (c) =>
      hosted(
        <AutoReviewView
          {...props({
            config: withChoices,
            models: c.hard
              ? [{ id: 'or_haiku', name: c.str.title, local: false }, ...MODELS.slice(1)]
              : MODELS,
          })}
        />,
      ),
    rulePreview: () =>
      hosted(
        <AutoReviewView
          {...props({
            config: withChoices,
            preview: { total: 200, matched: 4, changed: 3, blocks_everything: false, examples: [] },
            draft: { effect: 'ask', action: 'shell.exec', resource: 'shell:npm publish*', note: 'Releases' },
          })}
        />,
      ),
    ruleTooBroad: () =>
      hosted(
        <AutoReviewView
          {...props({
            config: withChoices,
            preview: { total: 200, matched: 196, changed: 190, blocks_everything: true, examples: [] },
            draft: { effect: 'block', action: '**', resource: '**', note: '' },
          })}
        />,
      ),
  },
});
