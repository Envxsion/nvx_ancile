/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the workspace's state
 *  Ref      |  WS4, Tests (following a notebook) · WS1 (saved layouts, reset, last good copy)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook that keeps its own layout brings it in and
 *           |  takes it away again; every change has Undo; saved
 *           |  layouts keep their names; only a copy that parses is
 *           |  kept; a private notebook's layout never goes to Core;
 *           |  the first layout is the shell the person had.
 * ------------------------------------------------------------------
 */

import { WorkspaceState } from '@nvx/contracts/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/lib/api';
import { DEFAULT_LAYOUT, PRESETS } from '../../src/workspace/presets';
import {
  applyLayout,
  change,
  enterNotebook,
  firstLayout,
  flushWorkspace,
  keepForNotebook,
  LOCAL_KEY,
  loadWorkspace,
  removeSaved,
  resetWorkspace,
  saveLayout,
  setPrivateNotebooks,
  snapshot,
  syncFromCore,
  undo,
  useWorkspace,
} from '../../src/workspace/store';
import { groupOf, single, split, splitsOf, surfacesOf, VIEW } from '../../src/workspace/tree';

const layout = () => useWorkspace.getState().layout;

beforeEach(() => {
  localStorage.clear();
  resetWorkspace(single());
});
afterEach(() => {
  vi.restoreAllMocks();
  resetWorkspace();
});

describe('changing the layout', () => {
  it('keeps an undo step for each change, and Undo takes it back', () => {
    expect(change((l) => split(l, VIEW, 'right', 'panel:sources'), { say: 'Sources opened' })).toBe(true);
    expect(surfacesOf(layout().root)).toEqual([VIEW, 'panel:sources']);
    expect(useWorkspace.getState().said.text).toBe('Sources opened');
    expect(undo()).toBe(true);
    expect(surfacesOf(layout().root)).toEqual([VIEW]);
    expect(undo()).toBe(false);
  });

  it('says nothing changed when nothing did', () => {
    expect(change((l) => l)).toBe(false);
    expect(useWorkspace.getState().past).toEqual([]);
  });

  it('puts a preset in force with Undo, and Reset brings the default back', () => {
    const coding = PRESETS.find((p) => p.id === 'coding');
    applyLayout(coding?.layout ?? DEFAULT_LAYOUT, 'Coding');
    expect(layout()).toEqual(coding?.layout);
    expect(useWorkspace.getState().note).toMatchObject({ text: 'Using the Coding layout.', undo: true });
    applyLayout(DEFAULT_LAYOUT, 'default');
    expect(layout()).toEqual(DEFAULT_LAYOUT);
    undo();
    expect(layout()).toEqual(coding?.layout);
  });
});

describe('a layout that follows a notebook', () => {
  it('switches with the notebook and comes back', () => {
    // The usual layout: the screen and Sources.
    change((l) => split(l, VIEW, 'right', 'panel:sources'));
    const usual = layout();
    // In notebook A, which keeps its own: Notes beside the screen as well.
    enterNotebook('nb_a');
    expect(layout()).toBe(usual);
    keepForNotebook('nb_a', true);
    change((l) => split(l, 'panel:sources', 'down', 'panel:notes'));
    const own = layout();
    expect(surfacesOf(own.root)).toContain('panel:notes');
    // Notebook B keeps none: the usual layout, untouched by A's change.
    enterNotebook('nb_b');
    expect(layout()).toEqual(usual);
    // Back in A: its own layout returns.
    enterNotebook('nb_a');
    expect(layout()).toEqual(own);
    // Out of every notebook: the usual one again.
    enterNotebook(null);
    expect(layout()).toEqual(usual);
  });

  it('goes back to the usual layout when the notebook stops keeping its own', () => {
    change((l) => split(l, VIEW, 'right', 'panel:sources'));
    const usual = layout();
    enterNotebook('nb_a');
    keepForNotebook('nb_a', true);
    change((l) => split(l, VIEW, 'down', 'terminal'));
    keepForNotebook('nb_a', false);
    expect(layout()).toEqual(usual);
    expect(useWorkspace.getState().notebooks).toEqual({});
  });

  it('never sends a private notebook’s own layout to Core', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'get').mockRejectedValue(new Error('away'));
    await syncFromCore();
    enterNotebook('nb_private');
    keepForNotebook('nb_private', true);
    enterNotebook('nb_open');
    keepForNotebook('nb_open', true);
    setPrivateNotebooks(['nb_private']);
    flushWorkspace();
    await Promise.resolve();
    await Promise.resolve();
    const sent = put.mock.calls.at(-1)?.[1] as { value: WorkspaceState };
    expect(Object.keys(sent.value.notebooks)).toEqual(['nb_open']);
    // This browser keeps both.
    const kept = WorkspaceState.parse(JSON.parse(localStorage.getItem(LOCAL_KEY) as string));
    expect(Object.keys(kept.notebooks).sort()).toEqual(['nb_open', 'nb_private']);
    setPrivateNotebooks([]);
  });
});

describe('saved layouts', () => {
  it('saves under a name, replaces one of the same name, and removes it', () => {
    change((l) => split(l, VIEW, 'right', 'panel:sources'));
    const a = saveLayout('Morning');
    saveLayout('morning');
    expect(useWorkspace.getState().saved).toHaveLength(1);
    saveLayout('Review');
    expect(useWorkspace.getState().saved.map((s) => s.name)).toEqual(['morning', 'Review']);
    removeSaved(useWorkspace.getState().saved[0]?.id as string);
    expect(useWorkspace.getState().saved.map((s) => s.name)).toEqual(['Review']);
    expect(a?.id).toBe('morning');
    expect(saveLayout('   ')).toBeNull();
  });
});

describe('keeping it', () => {
  it('starts from the shell the person had: the drawer’s width and tab, the terminal’s height', () => {
    const l = firstLayout({ drawerWidth: 480, drawerTab: 'notes', terminalHeight: 344 });
    expect(groupOf(l.root, 'panel:notes')?.active).toBe('panel:notes');
    expect(splitsOf(l.root)[0]?.ratio).toBeCloseTo(0.6);
    expect(firstLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('keeps a last good copy in this browser, and reads it back', () => {
    change((l) => split(l, VIEW, 'right', 'usage'));
    flushWorkspace();
    resetWorkspace();
    loadWorkspace();
    expect(surfacesOf(layout().root)).toEqual([VIEW, 'usage']);
  });

  it('ignores a copy that does not parse, and starts from the shell instead', () => {
    localStorage.setItem(LOCAL_KEY, '{"version":2,"current":{"root":"nonsense"}}');
    loadWorkspace({ drawerWidth: 384, drawerTab: 'sources', terminalHeight: 300 });
    expect(layout()).toEqual(firstLayout({ drawerWidth: 384, drawerTab: 'sources', terminalHeight: 300 }));
  });

  it('takes Core’s copy when it is newer, and keeps its own when Core is away', async () => {
    const theirs: WorkspaceState = {
      ...snapshot(),
      at: Date.now() + 60_000,
      current: split(single(), VIEW, 'left', 'activity'),
    };
    vi.spyOn(api, 'get').mockResolvedValue({ value: theirs } as never);
    await syncFromCore();
    expect(surfacesOf(layout().root)).toEqual(['activity', VIEW]);
    vi.spyOn(api, 'get').mockRejectedValue(new Error('away'));
    await syncFromCore();
    expect(surfacesOf(layout().root)).toEqual(['activity', VIEW]);
  });

  it('saves nothing from a popped-out window', () => {
    loadWorkspace(undefined, 'usage');
    change((l) => split(l, VIEW, 'right', 'panel:tree'));
    flushWorkspace();
    expect(localStorage.getItem(LOCAL_KEY)).toBeNull();
  });
});
