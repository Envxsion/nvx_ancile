/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: status bar
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The 30 px bar under the app (StatusBar.tsx) with every
 *           |  segment on, then each state it can be in: still
 *           |  checking, nothing running, a service down or
 *           |  degraded, Core not answering, a plan at its limit,
 *           |  sample data, and a pile of decisions waiting. The
 *           |  model and the context meter are not on it (CC1: they
 *           |  live in the composer); `trimmed` is the bar as it now
 *           |  is, with the lamps saying their words.
 *  How      |  A stage: the bar is the width of the window, as it is
 *           |  in the app, so the 400 px window shows how it gives way.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { approval, models as demoModels } from '../fixtures/demo';
import { useConnection } from '../lib/connection';
import { keys } from '../lib/data';
import type { ModelView, PendingApproval } from '../lib/types';
import { useDeviceUse } from '../runtime/deviceUse';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { StatusBar } from './StatusBar';

interface Opts {
  demo?: boolean;
  offline?: boolean;
  models?: ModelView[];
  approvals?: number;
  health?: { status: 'ok' | 'degraded' | 'down'; summary: string } | 'loading';
  customCss?: boolean;
  limit?: number;
  /** Devices in use now, so the lamps draw with their words. */
  inUse?: { microphone?: number; camera?: number; network?: number };
}

const everyone = (name?: string): ModelView[] =>
  demoModels.map((m, i) => (i === 0 && name ? { ...m, name } : m));

function seed(c: StoryCtx, o: Opts = {}) {
  quietCore(c);
  // The Stop everything segment reads what a press would stop (RL1b): nothing is running here.
  c.api('GET', '/runs/stop-all', {
    items: [],
    automations_running: 0,
    automations_held: false,
    nodes: [],
    nodes_known: true,
  });
  const base = DEFAULT_PREFERENCES;
  usePrefs.setState({
    prefs: Preferences.parse({
      ...base,
      appearance: { ...base.appearance, statusBar: true },
      layout: {
        ...base.layout,
        status: {
          usage: true,
          node: true,
          approvals: true,
          health: true,
          clock: true,
        },
      },
      advanced: { ...base.advanced, css: o.customCss ? 'body { }' : '' },
    }),
    cssConsent: Boolean(o.customCss),
  });
  useDeviceUse.setState({ counts: { microphone: 0, camera: 0, network: 0, ...o.inUse } });
  useUi.setState({
    demo: Boolean(o.demo),
    live: { ...useUi.getState().live, modelId: 'anthropic/claude-sonnet-5-5' },
  });
  useConnection.setState({
    everOnline: !o.demo,
    status: o.offline ? 'offline' : 'online',
    since: o.offline ? Date.now() - 120_000 : null,
  });
  const models = o.models ?? everyone(c.hard ? c.str.model : undefined);
  c.query(keys.models, models);
  const waiting: PendingApproval[] = Array.from({ length: o.approvals ?? 1 }, (_, i) => ({
    ...approval,
    id: `${approval.id}${i}`,
  }));
  c.query(keys.approvals, waiting);
  if (o.health === 'loading') c.api('GET', '/system/health', never);
  else
    c.api('GET', '/system/health', {
      services: [
        {
          service: o.health?.status === 'down' ? 'postgres' : 'knowledge',
          status: o.health?.status ?? 'ok',
          last_error: null,
          needs_attention: o.health?.status !== 'ok' && o.health !== undefined,
        },
      ],
    });
  // AB1: the roster of the plans you use asks for the plan cards; none is in use here, so it draws nothing.
  c.api('GET', '/plans', {
    items: [],
    verdicts: { from: 'built_in', seq: 1, issued_at: c.ago(0), last_check: null, last_outcome: null },
  });
  c.api('GET', '/claude-code/plan-limits', {
    available: true,
    windows: [
      { kind: 'session', label: 'Session', percent: o.limit ?? 62, resets_at: null },
      { kind: 'week', label: 'Week', percent: (o.limit ?? 62) / 2, resets_at: null },
    ],
  });
  // FB1: the usage segment asks the fabric first (fabric.instrument draws that); "not here" keeps the plan segment drawn here.
  c.api(
    'GET',
    '/fabric',
    {
      error: {
        code: 'http.not_found',
        title: 'Not found',
        hint: 'An older Core.',
        retryable: false,
        trace_id: 'trc_gallery',
        attempts: [],
        context: {},
      },
    },
    404,
  );
}

const bar = (c: StoryCtx, o?: Opts) => {
  seed(c, o);
  return <StatusBar />;
};

export default defineStories({
  id: 'shell.status-bar',
  title: 'Status bar',
  minTile: [240, 40],
  maturity: 'draft',
  meta: { layer: 1, intent: 'monitor', attention: 'low' },
  states: {
    loading: { render: (c) => bar(c, { health: 'loading' }), stage: { fill: true, at: ['bl'] } },
    empty: { render: (c) => bar(c, { approvals: 0 }), stage: { fill: true, at: ['bl'] } },
    error: {
      render: (c) => bar(c, { health: { status: 'down', summary: 'The database is down' } }),
      stage: { fill: true, at: ['bl'] },
    },
    partial: {
      render: (c) => bar(c, { health: { status: 'degraded', summary: 'Knowledge is degraded' } }),
      stage: { fill: true, at: ['bl'] },
    },
    cancelled: na('The bar shows state and starts nothing, so there is nothing to cancel or undo.'),
    offline: { render: (c) => bar(c, { offline: true }), stage: { fill: true, at: ['bl'] } },
    private: na('The bar shows no notebook content: its figures are the model, the context and the cost.'),
    noKey: na('The bar no longer names a model, so a missing key shows on the composer, not here.'),
    overBudget: { render: (c) => bar(c, { limit: 100 }), stage: { fill: true, at: ['bl'] } },
    modelUnavailable: na(
      'The bar no longer names a model: the composer’s chip says which one answers and when it cannot.',
    ),

    everything: {
      render: (c) => bar(c, { approvals: 12, customCss: true }),
      stage: { fill: true, at: ['bl'] },
    },
    sampleData: { render: (c) => bar(c, { demo: true }), stage: { fill: true, at: ['bl'] } },
    // CC1: what is left once the model and the context meter went, with the lamps saying their words.
    trimmed: {
      render: (c) => bar(c, { approvals: 0, inUse: { network: 1, microphone: 1 } }),
      stage: { fill: true, at: ['bl'] },
    },
  },
});
