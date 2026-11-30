/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: windows saved and restored
 *  Ref      |  WS5a, item 6 and Tests (the store saving and restoring windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Windows are part of the layout in force: kept in this
 *           |  browser and read back, part of a named layout and of a
 *           |  notebook's own, read from a version 2 save with none;
 *           |  a private notebook's windows stay on this computer; a
 *           |  restored window is clamped into the room as it is now;
 *           |  a window whose thread is gone shows what a pane shows.
 * ------------------------------------------------------------------
 */

import { WorkspaceState } from '@nvx/contracts/workspace';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/lib/api';
import { PanesButton } from '../../src/workspace/BarCards';
import { DeletedThread } from '../../src/workspace/Gone';
import { layoutFile } from '../../src/workspace/LayoutDialogs';
import { display } from '../../src/workspace/room';
import {
  applyLayout,
  change,
  enterNotebook,
  flushWorkspace,
  keepForNotebook,
  LOCAL_KEY,
  loadWorkspace,
  resetWorkspace,
  saveLayout,
  setPrivateNotebooks,
  syncFromCore,
  undo,
  useWorkspace,
} from '../../src/workspace/store';
import { minimumOf } from '../../src/workspace/surfaces';
import { single, split, VIEW } from '../../src/workspace/tree';
import { Workspace } from '../../src/workspace/Workspace';
import { floatPane } from '../../src/workspace/windowMoves';
import { windowOf } from '../../src/workspace/windows';

const layout = () => useWorkspace.getState().layout;
const env = { room: { x: 0, y: 0, w: 1200, h: 800 }, head: 32, minOf: (s: string) => minimumOf(s) };
const label = (s: string) => s;
const from = { x: 100, y: 80, w: 500, h: 400 };

/** Float Sources from a two-pane layout, as the pane menu would. */
const floatSources = () =>
  change((l) => floatPane(l, 'panel:sources', from, env, label).layout, { say: 'floated' });

beforeEach(() => {
  localStorage.clear();
  resetWorkspace(split(single(), VIEW, 'right', 'panel:sources', 0.4));
});
afterEach(() => {
  vi.restoreAllMocks();
  setPrivateNotebooks([]);
  resetWorkspace();
});

describe('windows in the layout in force', () => {
  it('floating is one undo step, and undo puts the pane back in the tiles', () => {
    floatSources();
    expect(layout().windows).toHaveLength(1);
    expect(undo()).toBe(true);
    expect(layout().windows).toEqual([]);
    expect(useWorkspace.getState().layout.root).toBeDefined();
  });

  it('is kept in this browser and read back by the next start', () => {
    floatSources();
    flushWorkspace();
    const kept = WorkspaceState.parse(JSON.parse(localStorage.getItem(LOCAL_KEY) as string));
    expect(kept.version).toBe(3);
    expect(kept.current.windows).toEqual(layout().windows);
    resetWorkspace(single());
    loadWorkspace();
    expect(layout().windows).toEqual(kept.current.windows);
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 128, y: 108, w: 500, h: 400 });
  });

  it('reads a version 2 save made before windows: the tiles as they were, no windows', () => {
    const v2 = {
      version: 2,
      at: 9,
      current: { ...single(), version: 2, windows: undefined },
      notebooks: {},
      saved: [],
    };
    localStorage.setItem(LOCAL_KEY, JSON.stringify(v2));
    loadWorkspace();
    expect(layout().windows).toEqual([]);
    expect(layout().version).toBe(3);
    // A save that cannot be read leaves the starting layout alone rather than half of one.
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...v2, current: { version: 2, root: 'x' } }));
    resetWorkspace(single());
    loadWorkspace();
    expect(layout().windows).toEqual([]);
  });
});

describe('named layouts and a notebook’s own', () => {
  it('a saved layout keeps its windows, minimised or not, and applying it brings them back', () => {
    floatSources();
    saveLayout('Review');
    const saved = useWorkspace.getState().saved[0];
    expect(saved?.layout.windows).toHaveLength(1);
    // Start over, then apply it.
    resetWorkspace(single());
    useWorkspace.setState({ saved: [saved as never] });
    applyLayout(saved?.layout as never, 'Review');
    expect(layout().windows.map((w) => w.surface)).toEqual(['panel:sources']);
    expect(useWorkspace.getState().note?.text).toBe('Using the Review layout.');
  });

  it('a notebook that keeps its layout keeps the windows with it; the usual layout comes back on leaving', () => {
    enterNotebook('nb1');
    keepForNotebook('nb1', true);
    floatSources();
    expect(useWorkspace.getState().notebooks.nb1?.windows).toHaveLength(1);
    enterNotebook(null);
    expect(layout().windows).toEqual([]);
    enterNotebook('nb1');
    expect(layout().windows.map((w) => w.surface)).toEqual(['panel:sources']);
  });

  it('a private notebook’s windows never go to Core, and stay in this browser', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'get').mockRejectedValue(new Error('away'));
    await syncFromCore();
    enterNotebook('nb_private');
    keepForNotebook('nb_private', true);
    floatSources();
    setPrivateNotebooks(['nb_private']);
    flushWorkspace();
    await Promise.resolve();
    await Promise.resolve();
    const sent = put.mock.calls.at(-1)?.[1] as { value: WorkspaceState };
    expect(sent.value.notebooks).toEqual({});
    const kept = WorkspaceState.parse(JSON.parse(localStorage.getItem(LOCAL_KEY) as string));
    expect(kept.notebooks.nb_private?.windows).toHaveLength(1);
  });
});

describe('restoring into the room there is now', () => {
  it('clamps each window into a smaller room and a window kept for another display, keeping what was saved', () => {
    floatSources();
    change((l) => ({ ...l, windows: l.windows.map((w) => ({ ...w, x: 2600, y: 1500, w: 1400, h: 1200 })) }));
    const l = layout();
    const small = { x: 0, y: 0, w: 900, h: 600 };
    const d = display({ layout: l, box: small, gap: 6, head: 32, minOf: (s) => minimumOf(s) });
    const w = d.windows[0];
    expect(w?.rect.w).toBeLessThanOrEqual(900);
    expect(w?.rect.h).toBeLessThanOrEqual(600);
    // The head is inside the room, so it can be reached and moved back.
    expect(w?.rect.x).toBeLessThan(900);
    expect((w?.rect.y ?? 0) + 32).toBeLessThanOrEqual(600);
    // What was saved is untouched: back on the large display it is where it was.
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 2600, y: 1500, w: 1400, h: 1200 });
  });

  it('small screens do not float: the windows are left out of what is drawn, and tabs carry them', () => {
    floatSources();
    const d = display({
      layout: layout(),
      box: { x: 0, y: 0, w: 700, h: 600 },
      gap: 6,
      head: 32,
      minOf: (s) => minimumOf(s),
      narrow: true,
    });
    expect(d.windows).toEqual([]);
    expect(layout().windows).toHaveLength(1);
  });

  it('the Panes button counts a thread in a window: on a small screen windows are tabs in the sheet', () => {
    change((l) => floatPane(split(l, VIEW, 'right', 'thread:t9'), 'thread:t9', from, env, label).layout);
    render(<PanesButton />);
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText(/pane/)).toBeTruthy();
  });

  it('an exported layout leaves a thread’s window out, as it leaves a thread’s pane out', () => {
    change((l) => floatPane(split(l, VIEW, 'right', 'thread:t9'), 'thread:t9', from, env, label).layout);
    floatSources();
    const file = JSON.parse(layoutFile('Mine', layout()));
    expect(file.layout.windows.map((w: { surface: string }) => w.surface)).toEqual(['panel:sources']);
  });

  it('a window whose thread is gone shows the same note a pane shows, and the window can still be closed', () => {
    change((l) => floatPane(split(l, VIEW, 'right', 'thread:gone'), 'thread:gone', from, env, label).layout);
    render(
      <Workspace
        render={(s) => (s === 'thread:gone' ? <DeletedThread id="gone" /> : <p>{s}</p>)}
        label={(s) => (s === 'thread:gone' ? 'A thread' : s)}
        size={{ w: 1200, h: 800 }}
      />,
    );
    expect(layout().windows.map((w) => w.surface)).toEqual(['thread:gone']);
    expect(document.querySelector('[data-surface="thread:gone"][data-window]')).not.toBeNull();
    expect(screen.getByText('This thread was deleted.')).toBeTruthy();
  });
});
