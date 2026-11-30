/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the side space beside the thread
 *  Ref      |  UX1a, Tests
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Nothing appears beside the thread unasked; what is
 *           |  docked folds away in a fixed order as the window
 *           |  narrows, with a note that says how to bring it back;
 *           |  the thread keeps its readable measure and is never
 *           |  covered; and what you dock is remembered per
 *           |  notebook and per display class, and reflows by
 *           |  intent on a smaller screen.
 * ------------------------------------------------------------------
 */

import { WorkspaceState } from '@nvx/contracts/workspace';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { displayClassOf } from '../../src/runtime/sizeClass';
import { charsPerLine } from '../../src/state/measure';
import { DEFAULT_LAYOUT, PRESETS } from '../../src/workspace/presets';
import { describeFit, display } from '../../src/workspace/room';
import {
  closeSide,
  FOLD_ORDER,
  foldRank,
  intentFor,
  isSide,
  openSide,
  recordSides,
  reflow,
  SIDE_SHARE,
  sideSurfaces,
} from '../../src/workspace/sideSpace';
import {
  applyLayout,
  change,
  enterNotebook,
  keepForNotebook,
  loadWorkspace,
  resetWorkspace,
  setPrivateNotebooks,
  setSideContext,
  snapshot,
  undo,
  useWorkspace,
} from '../../src/workspace/store';
import { labelOf, minimumOf } from '../../src/workspace/surfaces';
import { groupOf, has, single, surfacesOf, VIEW, type WorkspaceLayout } from '../../src/workspace/tree';

const GAP = 6;
const HEAD = 32;
const RAIL = 260;
const READ = { readSize: 15, density: 'comfortable', touch: false } as const;

/** What the workspace draws for a layout in a window `w` wide: the sidebar takes its share first. */
function draw(layout: WorkspaceLayout, windowWidth: number, h = 900) {
  const has = surfacesOf(layout.root).some(isSide);
  return display({
    layout,
    box: { x: 0, y: 0, w: windowWidth - RAIL, h },
    gap: GAP,
    head: HEAD,
    minOf: (s) => minimumOf(s, { ...READ, side: has }),
    foldRank,
  });
}

const rectOf = (d: ReturnType<typeof draw>, surface: string) => {
  const g = groupOf(d.layout.root, surface);
  return g ? d.placed.groups.get(g.id) : undefined;
};

const layoutOf = (...surfaces: string[]): WorkspaceLayout => {
  let l = single();
  for (const s of surfaces) l = openSide(l, s, 'wide');
  return l;
};

beforeEach(() => resetWorkspace(single()));
afterEach(() => resetWorkspace(single()));

describe('the display classes', () => {
  it('are laptop, desktop, wide and ultrawide, by window width', () => {
    expect(displayClassOf(1366)).toBe('laptop');
    expect(displayClassOf(1599)).toBe('laptop');
    expect(displayClassOf(1920)).toBe('desktop');
    expect(displayClassOf(2560)).toBe('wide');
    expect(displayClassOf(3440)).toBe('ultrawide');
    // 200% zoom halves the window in CSS pixels.
    expect(displayClassOf(3440 / 2)).toBe('desktop');
    expect(displayClassOf(1920 / 2)).toBe('laptop');
  });
});

describe('nothing appears unasked', () => {
  it('has no side pane in the default layout, a preset, or a new notebook at any class', () => {
    expect(sideSurfaces(DEFAULT_LAYOUT)).toEqual([]);
    for (const p of PRESETS) expect(sideSurfaces(p.layout)).toEqual([]);
    for (const cls of ['laptop', 'desktop', 'wide', 'ultrawide'] as const) {
      setSideContext('nb-new', cls);
      expect(sideSurfaces(useWorkspace.getState().layout)).toEqual([]);
    }
  });

  it('draws only the thread at 3440, with every pane the thread alone', () => {
    const d = draw(single(), 3440);
    expect(d.cards).toEqual([]);
    expect(groupOf(d.layout.root, VIEW)?.tabs).toEqual([VIEW]);
    expect(d.actions).toEqual([]);
  });

  it('opens a pane only through an action', () => {
    const before = useWorkspace.getState().layout;
    setSideContext('nb-a', 'wide');
    expect(useWorkspace.getState().layout).toBe(before);
    change((l) => openSide(l, 'panel:cited', 'wide'));
    expect(sideSurfaces(useWorkspace.getState().layout)).toEqual(['panel:cited']);
  });
});

describe('docking beside the thread', () => {
  it('docks the first pane on the right at the class share, and stacks the next below it', () => {
    const one = layoutOf('panel:cited');
    expect(sideSurfaces(one)).toEqual(['panel:cited']);
    const d1 = draw(one, 2560);
    const view = rectOf(d1, VIEW);
    const cited = rectOf(d1, 'panel:cited');
    expect(view && cited && cited.x).toBeGreaterThan(view?.x ?? 0);
    const two = openSide(one, 'panel:steps', 'wide');
    const d2 = draw(two, 2560);
    const steps = rectOf(d2, 'panel:steps');
    const cited2 = rectOf(d2, 'panel:cited');
    // The second sits under the first, in the same column.
    expect(steps?.x).toBe(cited2?.x);
    expect((steps?.y ?? 0) > (cited2?.y ?? 0)).toBe(true);
  });

  it('puts a second thread in a column of its own to the right of the other side panes', () => {
    const l = openSide(layoutOf('panel:cited'), 'thread:abc', 'wide');
    const d = draw(l, 3440);
    expect((rectOf(d, 'thread:abc')?.x ?? 0) > (rectOf(d, 'panel:cited')?.x ?? 0)).toBe(true);
  });

  it('takes a smaller share the more room there is', () => {
    expect(SIDE_SHARE.laptop).toBeGreaterThan(SIDE_SHARE.desktop);
    expect(SIDE_SHARE.desktop).toBeGreaterThan(SIDE_SHARE.wide);
    expect(SIDE_SHARE.wide).toBeGreaterThan(SIDE_SHARE.ultrawide);
  });

  it('brings a pane forward rather than docking it twice, and closes everything on request', () => {
    const l = openSide(layoutOf('panel:why'), 'panel:why', 'wide');
    expect(sideSurfaces(l)).toEqual(['panel:why']);
    const none = closeSide(layoutOf('panel:why', 'panel:steps', 'thread:x'));
    expect(sideSurfaces(none)).toEqual([]);
    expect(has(none, VIEW)).toBe(true);
  });

  it('is not a tab of the drawer: the drawer panel keeps its own pane', () => {
    const l = openSide(DEFAULT_LAYOUT, 'panel:why', 'desktop');
    expect(groupOf(l.root, 'panel:why')?.tabs).toEqual(['panel:why']);
    expect(groupOf(l.root, 'panel:sources')?.tabs).not.toContain('panel:why');
  });
});

describe('folding as the window narrows', () => {
  const all = () => layoutOf('panel:cited', 'panel:why', 'panel:steps', 'thread:x');

  it('folds in a fixed order: the second thread, then the steps, then why, then the sources', () => {
    expect(FOLD_ORDER).toEqual(['thread:', 'panel:steps', 'panel:why', 'panel:cited']);
    const foldedAt = (w: number) =>
      draw(all(), w, 900)
        .actions.filter((a) => a.kind === 'folded')
        .flatMap((a) => a.surfaces);
    // Narrowing never un-folds one that folded at a wider window, and the order never changes.
    const seen: string[] = [];
    for (let w = 3440; w >= 1000; w -= 40) {
      const f = foldedAt(w);
      for (const s of seen) expect(f, `at ${w}`).toContain(s);
      for (const s of f) if (!seen.includes(s)) seen.push(s);
    }
    expect(seen.length).toBeGreaterThan(0);
    const order = seen.map(foldRank);
    expect(order).toEqual([...order].sort((a, b) => b - a));
  });

  it('never folds the thread, whatever the width', () => {
    for (let w = 3440; w >= 700; w -= 100) {
      const d = draw(all(), w);
      expect(groupOf(d.layout.root, VIEW), `at ${w}`).toBeDefined();
      expect(rectOf(d, VIEW)?.w, `at ${w}`).toBeGreaterThan(0);
    }
  });

  it('says what folded and how to bring it back', () => {
    const d = draw(all(), 1366);
    expect(d.actions.some((a) => a.kind === 'folded')).toBe(true);
    const line = describeFit(d.actions, (s) => labelOf(s), 'Choose it in the bar to show it.');
    expect(line).toMatch(/^Folded .+ into the bar: not enough room\. Choose it in the bar to show it\.$/);
    expect(d.cards.some((c) => c.why === 'room')).toBe(true);
  });

  it('keeps the layout whole so the panes come back when the window grows', () => {
    const l = all();
    draw(l, 1366);
    expect(sideSurfaces(l).length).toBe(4);
    expect(draw(l, 3440).actions).toEqual([]);
  });
});

describe('the thread keeps its room and is never covered', () => {
  const widths = [1366, 1920, 2560, 3440];
  it('keeps the readable measure with every pane open, at each width', () => {
    for (const w of widths) {
      const d = draw(layoutOf('panel:cited', 'panel:why', 'panel:steps'), w);
      const view = rectOf(d, VIEW);
      expect(view, `at ${w}`).toBeDefined();
      expect(charsPerLine(view?.w ?? 0, 15, 'narrow'), `at ${w}`).toBeGreaterThanOrEqual(60);
    }
  });

  it('never overlaps a side pane with the thread (so never with the composer)', () => {
    for (const w of widths) {
      const d = draw(layoutOf('panel:cited', 'panel:steps', 'thread:x'), w);
      const view = rectOf(d, VIEW) as NonNullable<ReturnType<typeof rectOf>>;
      for (const g of d.placed.groups.values()) {
        if (g === view) continue;
        const apart =
          g.x >= view.x + view.w || g.x + g.w <= view.x || g.y >= view.y + view.h || g.y + g.h <= view.y;
        expect(apart, `at ${w}`).toBe(true);
      }
    }
  });
});

describe('remembered per notebook and per display class', () => {
  const side = () => sideSurfaces(useWorkspace.getState().layout);

  it('records what you dock for this notebook at this class, and nothing for an untouched one', () => {
    setSideContext('nb-a', 'wide');
    change((l) => openSide(l, 'panel:cited', 'wide'));
    change((l) => openSide(l, 'panel:steps', 'wide'));
    const s = useWorkspace.getState().sides;
    expect(s['nb-a@wide']).toEqual(['panel:cited', 'panel:steps']);
    expect(Object.keys(s)).toEqual(['nb-a@wide']);
  });

  it('brings it back for that notebook and takes it away for another', () => {
    setSideContext('nb-a', 'wide');
    change((l) => openSide(l, 'panel:why', 'wide'));
    setSideContext('nb-b', 'wide');
    expect(side()).toEqual([]);
    setSideContext('nb-a', 'wide');
    expect(side()).toEqual(['panel:why']);
  });

  it('keeps a different choice for each class of the same notebook', () => {
    setSideContext('nb-a', 'ultrawide');
    change((l) => openSide(openSide(l, 'panel:cited', 'ultrawide'), 'panel:why', 'ultrawide'));
    setSideContext('nb-a', 'laptop');
    // A laptop with no record of its own inherits the nearest class's intent...
    expect(side()).toEqual(['panel:cited', 'panel:why']);
    // ...until you choose there, and then only the laptop changes.
    change((l) => closeSide(l));
    expect(useWorkspace.getState().sides['nb-a@laptop']).toEqual([]);
    expect(useWorkspace.getState().sides['nb-a@ultrawide']).toEqual(['panel:cited', 'panel:why']);
    setSideContext('nb-a', 'ultrawide');
    expect(side()).toEqual(['panel:cited', 'panel:why']);
  });

  it('opens a wide layout on a laptop by intent: the same panes, fitted to the room', () => {
    setSideContext('nb-a', 'ultrawide');
    change((l) => openSide(openSide(l, 'panel:cited', 'ultrawide'), 'panel:steps', 'ultrawide'));
    const wide = useWorkspace.getState().layout;
    setSideContext('nb-a', 'laptop');
    const laptop = useWorkspace.getState().layout;
    // What is docked is the same; only the share differs, and the tiler fits it to 1366.
    expect(sideSurfaces(laptop)).toEqual(sideSurfaces(wide));
    const d = draw(laptop, 1366);
    expect(rectOf(d, VIEW)?.w ?? 0).toBeGreaterThanOrEqual(minimumOf(VIEW, { ...READ, side: true }).w);
    for (const g of d.placed.groups.values()) expect(g.w).toBeGreaterThan(0);
  });

  it('reflows by intent from the record alone, with no layout of the other class', () => {
    const rec = recordSides({}, 'nb-a', 'ultrawide', layoutOf('panel:why', 'thread:x'));
    const wanted = intentFor(rec, 'nb-a', 'laptop');
    expect(wanted).toEqual(['panel:why', 'thread:x']);
    expect(sideSurfaces(reflow(single(), wanted, [], 'laptop'))).toEqual(['panel:why', 'thread:x']);
    expect(intentFor(rec, 'nb-other', 'laptop')).toBeUndefined();
  });

  it('survives a reload (the snapshot carries it) and reads an old file without it', () => {
    setSideContext('nb-a', 'wide');
    change((l) => openSide(l, 'panel:cited', 'wide'));
    const snap = snapshot();
    expect(WorkspaceState.safeParse(snap).success).toBe(true);
    expect(snap.sides['nb-a@wide']).toEqual(['panel:cited']);
    const { sides: _gone, ...old } = snap;
    const parsed = WorkspaceState.parse(old);
    expect(parsed.sides).toEqual({});
    localStorage.setItem('nvx.ancile.workspace', JSON.stringify(snap));
    loadWorkspace();
    expect(useWorkspace.getState().sides['nb-a@wide']).toEqual(['panel:cited']);
    localStorage.removeItem('nvx.ancile.workspace');
  });

  it('keeps a private notebook’s record on this computer', () => {
    setPrivateNotebooks(['nb-private']);
    setSideContext('nb-private', 'wide');
    change((l) => openSide(l, 'panel:why', 'wide'));
    expect(snapshot().sides['nb-private@wide']).toEqual(['panel:why']);
    setPrivateNotebooks([]);
  });

  it('is taken back by Undo, and the record follows', () => {
    setSideContext('nb-a', 'wide');
    change((l) => openSide(l, 'panel:cited', 'wide'));
    undo();
    expect(side()).toEqual([]);
    expect(useWorkspace.getState().sides['nb-a@wide']).toEqual([]);
  });

  it('is a preset’s to change: applying a preset clears the record for this class', () => {
    setSideContext('nb-a', 'wide');
    change((l) => openSide(l, 'panel:cited', 'wide'));
    applyLayout(PRESETS[0]?.layout as WorkspaceLayout, 'Writing');
    expect(useWorkspace.getState().sides['nb-a@wide']).toEqual([]);
  });

  it('works with a notebook that keeps its own layout', () => {
    enterNotebook(null);
    setSideContext('nb-a', 'wide');
    keepForNotebook('nb-a', true);
    change((l) => openSide(l, 'panel:steps', 'wide'));
    expect(useWorkspace.getState().notebooks['nb-a'] && side()).toEqual(['panel:steps']);
  });
});
