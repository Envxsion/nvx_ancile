/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the layout actions Keystone runs
 *  Ref      |  WS4 §9 · CX1 action registry · KB1 key actions
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every layout action is in the registry, runs by its id,
 *           |  and every tiler key is a registry action with a key in
 *           |  the `?` list.
 * ------------------------------------------------------------------
 */

import { ALL_ACTIONS, KEY_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { WORKSPACE_KEY_BINDINGS } from '@nvx/contracts/workspace-actions';
import { afterEach, describe, expect, it } from 'vitest';
import { BINDINGS } from '../../src/keys/registry';
import { useUi } from '../../src/state/ui';
import { useTerminalUi } from '../../src/terminal/store';
import { LAYOUT_ACTION_IDS, runLayoutAction } from '../../src/workspace/commands';
import { useLayoutDialog } from '../../src/workspace/dialogs';
import { PRESETS } from '../../src/workspace/presets';
import { resetWorkspace, useWorkspace } from '../../src/workspace/store';
import { iconOf, labelOf } from '../../src/workspace/surfaces';
import { has, kindOf, single } from '../../src/workspace/tree';

afterEach(() => {
  resetWorkspace();
  useLayoutDialog.setState({ open: null, sheet: false });
  useTerminalUi.getState().setOpen(false);
});

describe('the layout actions', () => {
  it('are all in the registry, and each runs by its id', () => {
    for (const id of LAYOUT_ACTION_IDS)
      expect(
        ALL_ACTIONS.some((x) => x.id === id),
        id,
      ).toBe(true);
    resetWorkspace(single());
    expect(runLayoutAction('layout-coding')).toBe(true);
    expect(useWorkspace.getState().layout).toEqual(PRESETS.find((p) => p.id === 'coding')?.layout);
    expect(useTerminalUi.getState().open).toBe(true);
    expect(useUi.getState().drawerOpen).toBe(true);
    expect(runLayoutAction('open-usage-pane')).toBe(true);
    expect(has(useWorkspace.getState().layout, 'usage')).toBe(true);
    // AB1: the agents board is a pane too, with its own words and icon.
    expect(runLayoutAction('open-agents-pane')).toBe(true);
    expect(has(useWorkspace.getState().layout, 'agents')).toBe(true);
    expect(labelOf('agents')).toBe('Agents');
    expect(iconOf('agents')).toBe('grid');
    expect(kindOf('agents')).toBe('agents');
    expect(runLayoutAction('save-layout')).toBe(true);
    expect(useLayoutDialog.getState().open).toBe('save');
    expect(runLayoutAction('notebook-keeps-layout', { notebookId: 'nb1' })).toBe(true);
    expect(useWorkspace.getState().notebooks.nb1).toBeDefined();
    expect(runLayoutAction('notebook-keeps-layout')).toBe(false);
    expect(runLayoutAction('not-an-action')).toBe(false);
  });

  it('give every tiler key an action and a line in the shortcut list', () => {
    for (const b of WORKSPACE_KEY_BINDINGS) {
      expect(KEY_ACTIONS.some((x) => x.id === b.action && x.shortcut === b.keys)).toBe(true);
      expect(BINDINGS.find((x) => x.id === b.binding)).toMatchObject({
        keys: b.keys,
        group: 'View',
        inInputs: true,
      });
    }
    // No tiler key is a key anything else already has.
    const keys = BINDINGS.filter((b) => b.scope === 'global').map((b) => b.keys);
    for (const b of WORKSPACE_KEY_BINDINGS) expect(keys.filter((k) => k === b.keys)).toHaveLength(1);
  });
});
