/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the autonomy tier
 *  Ref      |  R1 · UR3 (contracts/autonomy.ts tierChip) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The thread's tier chip (Manual set for a thread, Auto
 *           |  set for a notebook), the scope editor's Tier field
 *           |  (Inherit, and a tier set), and Every private notebook
 *           |  in Settings, loading and failed.
 *  How      |  The views are drawn on their own with fixed data, so
 *           |  the check measures them at three widths in both worlds.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { tierChip } from '../contracts/autonomy';
import { PrivateTierView } from './AutoReviewSettings';
import { TierChipView, TierFieldView } from './tiers';

const noop = () => undefined;

/** The chip sits in a thread header; the field and the row in a settings column. */
const header = (v: ReactNode) => (
  <div className="thread__head" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
    <h1 className="thread__title">Release checklist</h1>
    {v}
  </div>
);
const column = (v: ReactNode) => <div className="st-panel scope-ed">{v}</div>;

export default defineStories({
  id: 'auto.tiers',
  title: 'Autonomy tier',
  minTile: [320, 280],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low' },
  contract: tierChip,
  states: {
    empty: na('A tier always has a value: Inherit follows the wider setting.'),
    partial: na('A tier is read whole or not at all.'),
    cancelled: na('A tier change is undone by choosing the old one again; there is nothing to cancel.'),
    noKey: na('Tiers do not use a provider key.'),
    overBudget: na('Tiers do not spend.'),
    modelUnavailable: na('Tiers do not call a model.'),

    loading: () => column(<PrivateTierView status="pending" value={null} onChange={noop} onRetry={noop} />),
    error: () =>
      column(
        <PrivateTierView
          status="error"
          error={new Error('offline')}
          value={null}
          onChange={noop}
          onRetry={noop}
        />,
      ),
    offline: () =>
      column(
        <PrivateTierView
          status="error"
          error={new Error('Core is away')}
          value={null}
          onChange={noop}
          onRetry={noop}
        />,
      ),
    private: () => column(<PrivateTierView status="ready" value="manual" onChange={noop} onRetry={noop} />),
    chipManual: () =>
      header(
        <TierChipView
          tier={{
            tier: 'manual',
            scope: 'thread',
            target_id: 'thr_1',
            reason: 'Manual, set for this thread',
          }}
        />,
      ),
    chipAuto: (c) =>
      header(
        <TierChipView
          tier={{
            tier: 'auto',
            scope: 'notebook',
            target_id: 'nbk_1',
            reason: c.hard ? `Auto, set for this notebook (${c.str.title})` : 'Auto, set for this notebook',
          }}
        />,
      ),
    fieldInherit: () => column(<TierFieldView level="thread" value={null} onChange={noop} />),
    fieldSet: () => column(<TierFieldView level="notebook" value="auto" onChange={noop} />),
  },
});
