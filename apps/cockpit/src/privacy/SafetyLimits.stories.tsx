/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Safety limits
 *  Ref      |  SC3a item 5 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The panel in each state: the defaults, a cap the person
 *           |  raised (with its way back and the change log), a save
 *           |  under way, loading, and a read that failed.
 *  How      |  SafetyLimitsView is drawn on its own with fixed data, so
 *           |  the check measures it at three widths in both worlds.
 *           |  The hard data puts a long sentence in the change log.
 * ------------------------------------------------------------------
 */

import type { SafetyCapsView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { SafetyLimitsView } from './SafetyLimits';

const DEFAULTS = {
  rate_per_host_per_min: 120,
  recipients_ask: 20,
  recipients_max: 250,
  auth_failures_per_min: 8,
  compute_usd_per_day: 5,
  compute_nodes_max: 2,
};

const base: SafetyCapsView = { caps: { ...DEFAULTS }, defaults: DEFAULTS, changes: [] };
const edited: SafetyCapsView = {
  caps: { ...DEFAULTS, rate_per_host_per_min: 600, auth_failures_per_min: 30, compute_usd_per_day: 20 },
  defaults: DEFAULTS,
  changes: [
    { at: '2026-10-31T13:02:00Z', cap: 'compute_usd_per_day', from: 5, to: 20 },
    { at: '2026-10-30T09:12:00Z', cap: 'rate_per_host_per_min', from: 120, to: 600 },
    { at: '2026-10-30T09:10:00Z', cap: 'auth_failures_per_min', from: 8, to: 30 },
  ],
};

const noop = () => undefined;

/** The panel sits inside the host Settings gives every panel (routes/settings/panels.tsx). */
const hosted = (v: ReactNode) => <div className="st-panel">{v}</div>;

export default defineStories({
  id: 'privacy.safety-limits',
  title: 'Safety limits',
  minTile: [320, 940],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'low' },
  states: {
    empty: na('The limits always have values: the defaults when nothing was changed.'),
    partial: na('The limits are read whole or not at all.'),
    cancelled: na('A field is saved when it is left; there is nothing to cancel.'),
    offline: na('Offline reads as a failed read: see the error state.'),
    private: na('The limits do not depend on a notebook.'),
    noKey: na('The limits do not use a provider key.'),
    overBudget: na('The limits do not spend.'),
    modelUnavailable: na('The limits do not call a model.'),

    loading: () => hosted(<SafetyLimitsView status="pending" onSave={noop} onRetry={noop} />),
    error: () =>
      hosted(<SafetyLimitsView status="error" error={new Error('offline')} onSave={noop} onRetry={noop} />),
    default: () => hosted(<SafetyLimitsView status="ready" data={base} onSave={noop} onRetry={noop} />),
    edited: (c) =>
      hosted(
        <SafetyLimitsView
          status="ready"
          data={c.hard ? { ...edited, caps: { ...edited.caps, recipients_max: 4_999 } } : edited}
          onSave={noop}
          onRetry={noop}
        />,
      ),
    saving: () =>
      hosted(<SafetyLimitsView status="ready" data={edited} saving onSave={noop} onRetry={noop} />),
  },
});
