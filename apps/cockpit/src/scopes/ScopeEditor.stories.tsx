/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the scope editor
 *  Ref      |  SC6 · RL1c (gallery fixes) · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a notebook, or one thread, may use, in the states
 *           |  that matter: nothing set, a private notebook, a thread
 *           |  that narrows its notebook, More limits open with the
 *           |  "Local addresses" row SC6 added, and a failed read.
 *  How      |  Core is answered by declared calls. Saving is not
 *           |  played: it changes a permission, and its tests are in
 *           |  test/scopeEditor.test.tsx.
 * ------------------------------------------------------------------
 */

import { DEFAULT_AUTONOMY, ScopeField, StoredScope } from '@nvx/contracts';
import { coreDown, coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { DEFAULT_SCOPE } from './api';
import { ScopeEditor } from './ScopeEditor';

const noop = () => undefined;

const provenance = (over: Record<string, { level: string; note: string | null }> = {}) =>
  Object.fromEntries(ScopeField.options.map((f) => [f, over[f] ?? { level: 'default', note: null }]));

function stored(
  level: 'notebook' | 'thread',
  id: string,
  over: {
    private?: boolean;
    scope?: Partial<typeof DEFAULT_SCOPE>;
    prov?: Record<string, { level: string; note: string | null }>;
    clamped?: string[];
  } = {},
): StoredScope {
  return fixture(StoredScope, {
    level,
    id,
    private: level === 'notebook' && (over.private ?? false),
    patch: {},
    effective: {
      notebook_id: level === 'notebook' ? id : 'ntb_1',
      thread_id: level === 'thread' ? id : null,
      private: over.private ?? false,
      scope: {
        ...DEFAULT_SCOPE,
        ...(over.private ? { data_leaves_machine: false, engines: ['gateway_local'] } : {}),
        ...over.scope,
      },
      provenance: provenance(over.prov),
      clamped: over.clamped ?? [],
      tool_presets: [],
    },
    updated_at: '2026-11-01T01:00:00.000Z',
  });
}

/** How Core answers the scope read: with the scope, never, as an error, or not at all. */
type Reply = StoredScope | 'never' | 'error' | 'down';

function editor(c: StoryCtx, level: 'notebook' | 'thread', s: Reply, parent?: StoredScope) {
  quietCore(c);
  const id = level === 'notebook' ? 'ntb_1' : 'thr_1';
  c.api('GET', '/tool-presets', { presets: null });
  c.api('GET', '/notebooks', {
    items: [
      {
        id: 'ntb_1',
        workspace_id: 'wsp_1',
        title: c.hard ? c.str.title : 'Quarterly planning',
        slug: 'quarterly-planning',
        created_at: c.ago(86_400_000),
        updated_at: c.ago(3_600_000),
      },
    ],
  });
  c.api('GET', '/threads', { items: [], next_cursor: null });
  c.api('GET', '/notebooks/ntb_1/sources', { items: [] });
  c.api('GET', '/privacy/mcp/*', { servers: [] });
  // R1: the editor's Tier row reads every tier setting.
  c.api('GET', '/permissions/autonomy/settings', DEFAULT_AUTONOMY);
  const path = `/${level === 'notebook' ? 'notebooks' : 'threads'}/${id}/scope`;
  if (s === 'never') c.api('GET', path, never);
  else if (s === 'down') c.api('GET', path, () => coreDown());
  else if (s === 'error')
    c.api(
      'GET',
      path,
      coreError('scope.unreadable', 'The scope could not be read', 'Try again in a moment.'),
      500,
    );
  else c.api('GET', path, s);
  if (level === 'thread') c.api('GET', '/notebooks/ntb_1/scope', parent ?? stored('notebook', 'ntb_1'));
  return <ScopeEditor level={level} id={id} onClose={noop} />;
}

const stage = { fill: true, at: ['tl'] } as const;

export default defineStories({
  id: 'scopes.editor',
  title: 'Scope editor',
  minTile: [360, 560],
  maturity: 'draft',
  meta: { layer: 3, intent: 'write', attention: 'high' },
  states: {
    loading: { render: (c) => editor(c, 'notebook', 'never'), stage },
    empty: { render: (c) => editor(c, 'notebook', stored('notebook', 'ntb_1')), stage },
    error: {
      render: (c) => editor(c, 'notebook', 'error'),
      stage,
    },
    partial: {
      // Some limits set: a tool preset and a deny list, so More limits opens on its own.
      render: (c) =>
        editor(
          c,
          'notebook',
          stored('notebook', 'ntb_1', {
            scope: { tools_deny: ['shell.*'], models_deny: ['*-preview'], local_hosts: ['localhost:11434'] },
          }),
        ),
      stage,
    },
    cancelled: na('Closing the editor discards nothing that was saved, and there is no run to cancel.'),
    offline: { render: (c) => editor(c, 'notebook', 'down'), stage },
    private: {
      render: (c) => editor(c, 'notebook', stored('notebook', 'ntb_1', { private: true })),
      stage,
    },
    noKey: na('The editor sets limits; it does not call a provider.'),
    overBudget: na('Budgets are RL2; the editor does not spend anything.'),
    modelUnavailable: na('The editor lists globs, not models, so none can be unavailable.'),

    thread: {
      render: (c) =>
        editor(
          c,
          'thread',
          stored('thread', 'thr_1', {
            scope: { network: false },
            prov: { network: { level: 'thread', note: null } },
          }),
        ),
      stage,
    },
    threadClamped: {
      render: (c) =>
        editor(
          c,
          'thread',
          stored('thread', 'thr_1', { scope: { network: false }, clamped: ['memory_write'] }),
        ),
      stage,
    },
    // SC4: a Sensitive notebook, its options open, with the record of its label changes from Core.
    sensitive: {
      render: (c) =>
        editor(c, 'notebook', {
          ...stored('notebook', 'ntb_1'),
          label: {
            label: 'sensitive',
            settings: { check_own_text: false, larger_check: true },
            changes: [{ at: '2026-11-07T03:00:00.000Z', from: 'normal', to: 'sensitive' }],
          },
        }),
      stage,
    },
    localAddresses: {
      render: (c) =>
        editor(
          c,
          'notebook',
          stored('notebook', 'ntb_1', {
            scope: {
              local_hosts: c.hard
                ? ['a-very-long-host-name-for-a-local-model-server.example.internal:11434']
                : ['localhost:11434', '192.168.1.20:8080'],
            },
          }),
        ),
      stage,
    },
  },
});
