/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Tools on demand
 *  Ref      |  MC4, TD1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Tools panel's block in each state: loading, a failed
 *           |  read, nothing connected, tools below the cap (off), tools
 *           |  found on demand with one connector pinned, a pin being
 *           |  saved, and long names and descriptions.
 *  How      |  ToolsOnDemandView is drawn on its own with fixed data, so
 *           |  the check measures it at three widths in both worlds.
 *           |  The hard data puts a long connector name and a long
 *           |  description in the rows.
 * ------------------------------------------------------------------
 */

import type { ToolDemandView } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { ToolsOnDemandView } from './ToolsOnDemand';

const base: ToolDemandView = {
  active: false,
  reason: null,
  cap: 30,
  budget_bytes: 24_000,
  max_loaded: 40,
  default_max_loaded: 40,
  default_cap: 30,
  default_budget_bytes: 24_000,
  connector_tools: 0,
  connector_bytes: 0,
  always_on_tools: 6,
  connectors: [],
};

const below: ToolDemandView = {
  ...base,
  connector_tools: 12,
  connector_bytes: 7_400,
  connectors: [
    {
      id: 'notes',
      kind: 'mcp',
      tools: 12,
      line: 'search, read_note, create_note, and 9 more',
      edited: false,
      pinned: false,
      mode: 'always',
    },
  ],
};

const active: ToolDemandView = {
  ...base,
  active: true,
  reason: 'over_count',
  connector_tools: 62,
  connector_bytes: 41_000,
  connectors: [
    {
      id: 'github',
      kind: 'mcp',
      tools: 40,
      line: 'create_issue, list_pulls, merge_pull, and 37 more',
      edited: false,
      pinned: false,
      mode: 'on_demand',
    },
    {
      id: 'docs',
      kind: 'mcp',
      tools: 22,
      line: 'Pages in the team wiki: search, read, create',
      edited: true,
      pinned: true,
      mode: 'always',
    },
  ],
};

const hard: ToolDemandView = {
  ...active,
  cap: 45,
  connectors: [
    {
      id: 'a-connector-with-a-very-long-name-that-keeps-going-and-going',
      kind: 'mcp',
      tools: 1_204,
      line: `${'A description that runs on about many things and keeps going. '.repeat(3)}`.trim(),
      edited: true,
      pinned: false,
      mode: 'on_demand',
    },
    ...active.connectors,
  ],
};

const noop = () => undefined;

/** The block sits inside the host Settings gives every panel (routes/settings/panels.tsx). */
const hosted = (v: ReactNode) => <div className="st-panel">{v}</div>;

const view = (data: ToolDemandView, saving = false) =>
  hosted(<ToolsOnDemandView status="ready" data={data} saving={saving} onSave={noop} onRetry={noop} />);

export default defineStories({
  id: 'ops.tools-on-demand',
  title: 'Tools on demand',
  minTile: [320, 760],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'low' },
  states: {
    partial: na('The settings are read whole or not at all.'),
    cancelled: na(
      'A pin and a line are saved when they are changed; editing a line is cancelled with Escape.',
    ),
    offline: na('Offline reads as a failed read: see the error state.'),
    private: na('The block lists connectors for the whole install, not for one notebook.'),
    noKey: na('Tool settings do not use a provider key.'),
    overBudget: na('Tool settings do not spend.'),
    modelUnavailable: na('Tool settings do not call a model.'),

    loading: () => hosted(<ToolsOnDemandView status="pending" onSave={noop} onRetry={noop} />),
    error: () =>
      hosted(<ToolsOnDemandView status="error" error={new Error('offline')} onSave={noop} onRetry={noop} />),
    empty: () => view(base),
    default: () => view(below),
    active: (c) => view(c.hard ? hard : active),
    saving: () => view(active, true),
  },
});
