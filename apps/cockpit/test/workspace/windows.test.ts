/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: floating windows, the model
 *  Ref      |  WS5a, Tests (the pure model) · windows.ts, windowMoves.ts, snap.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Float a pane, tile it back, raise, close; the clamp
 *           |  (minimum size, head kept in the room); minimise,
 *           |  maximise, restore; snap targets and the edges of other
 *           |  windows; z order; and a version 2 layout reading as
 *           |  version 3 with no windows.
 * ------------------------------------------------------------------
 */

import { migrateLayout, WORKSPACE_VERSION, WorkspaceLayout, WorkspaceState } from '@nvx/contracts/workspace';
import { describe, expect, it } from 'vitest';
import type { Rect } from '../../src/workspace/geometry';
import { magnet, shapeOf, snapAt, snapKey, snapRect } from '../../src/workspace/snap';
import { minimumOf } from '../../src/workspace/surfaces';
import {
  check,
  close,
  groupOf,
  has,
  type WorkspaceLayout as Layout,
  normalise,
  open,
  single,
  split,
  surfacesOf,
  VIEW,
} from '../../src/workspace/tree';
import { resizedRect } from '../../src/workspace/windowDrag';
import {
  canFloat,
  floatPane,
  maximiseWindow,
  minimiseWindow,
  restoreLast,
  snapWindow,
  stepWindow,
  tileBack,
  toggleFloat,
} from '../../src/workspace/windowMoves';
import {
  clampRect,
  placeWindows,
  raise,
  setRect,
  type WindowEnv,
  windowMin,
  windowOf,
} from '../../src/workspace/windows';

const ROOM: Rect = { x: 0, y: 0, w: 1200, h: 800 };
const HEAD = 32;
const env: WindowEnv = { room: ROOM, head: HEAD, minOf: (s) => minimumOf(s) };
const label = (s: string) => s;

const sound = (l: Layout) => {
  expect(check(l)).toEqual([]);
  expect(WorkspaceLayout.parse(JSON.parse(JSON.stringify(l)))).toEqual(l);
  return l;
};

/** view | sources, then Sources floated at a known place. */
const base = () => sound(split(single(), VIEW, 'right', 'panel:sources', 0.4));
const floated = (surface = 'panel:sources', from: Rect | null = { x: 100, y: 80, w: 500, h: 400 }) =>
  floatPane(base(), surface, from, env, label).layout;

describe('floating a pane and tiling it back', () => {
  it('takes the surface out of its pane into a window in front, lifted a step', () => {
    const m = floatPane(base(), 'panel:sources', { x: 100, y: 80, w: 500, h: 400 }, env, label);
    const l = sound(m.layout);
    expect(surfacesOf(l.root)).toEqual([VIEW]);
    expect(l.windows).toEqual([
      { surface: 'panel:sources', x: 128, y: 108, w: 500, h: 400, state: 'normal' },
    ]);
    expect(l.focus).toBe('panel:sources');
    expect(has(l, 'panel:sources')).toBe(true);
    expect(m.words).toBe('panel:sources is now a window');
  });

  it('never floats the screen, or what is already a window, or what is not there', () => {
    const b = base();
    expect(canFloat(b, VIEW)).toBe(false);
    expect(floatPane(b, VIEW, null, env, label).layout).toBe(b);
    const l = floated();
    expect(floatPane(l, 'panel:sources', null, env, label).layout).toBe(l);
    expect(canFloat(l, 'usage')).toBe(false);
  });

  it('opens cascaded when there is no pane to come from, each a step below the last', () => {
    let l = floatPane(base(), 'panel:sources', null, env, label).layout;
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    const [a, b] = l.windows;
    expect((b?.x ?? 0) - (a?.x ?? 0)).toBe(28);
    expect((b?.y ?? 0) - (a?.y ?? 0)).toBe(28);
  });

  it('takes a surface out of its tab group and leaves the others where they are', () => {
    const tabbed = open(open(single(), 'panel:sources'), 'panel:notes');
    const l = floatPane(tabbed, 'panel:notes', null, env, label).layout;
    sound(l);
    expect(surfacesOf(l.root)).toContain('panel:sources');
    expect(groupOf(l.root, 'panel:notes')).toBeUndefined();
    expect(l.windows.map((w) => w.surface)).toEqual(['panel:notes']);
  });

  it('tiles a window back where its kind belongs, and the tree stays sound', () => {
    const m = tileBack(floated(), 'panel:sources', label);
    const l = sound(m.layout);
    expect(l.windows).toEqual([]);
    expect(groupOf(l.root, 'panel:sources')).toBeDefined();
    expect(m.words).toBe('panel:sources is back in the tiles');
    expect(tileBack(l, 'panel:sources', label).layout).toBe(l);
  });

  it('toggles: a pane floats, a window tiles back', () => {
    const l = toggleFloat(base(), 'panel:sources', null, env, label).layout;
    expect(l.windows).toHaveLength(1);
    expect(toggleFloat(l, 'panel:sources', null, env, label).layout.windows).toHaveLength(0);
  });

  it('keeps a surface in one place: placing it in the tree takes it out of the windows', () => {
    const l = floated();
    const dup = { ...l, root: split(single(), VIEW, 'right', 'panel:sources').root };
    const fixed = normalise(dup);
    expect(fixed.windows).toEqual([]);
    expect(check(fixed)).toEqual([]);
    // The screen never floats, whatever a stored layout says.
    const bad = normalise({
      ...single(),
      windows: [{ surface: VIEW, x: 0, y: 0, w: 400, h: 400, state: 'normal' }],
    });
    expect(bad.windows).toEqual([]);
  });

  it('opening a window brings it forward, out of the bar', () => {
    let l = floated();
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    l = minimiseWindow(l, 'panel:sources', label).layout;
    expect(windowOf(l, 'panel:sources')?.state).toBe('minimised');
    const o = open(l, 'panel:sources');
    expect(windowOf(o, 'panel:sources')?.state).toBe('normal');
    expect(o.windows[o.windows.length - 1]?.surface).toBe('panel:sources');
    expect(o.focus).toBe('panel:sources');
  });

  it('closes a window, and focus goes to the window in front of what is left, else the screen', () => {
    let l = floated();
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    expect(l.focus).toBe('usage');
    const one = close(l, 'usage');
    expect(one.windows.map((w) => w.surface)).toEqual(['panel:sources']);
    expect(one.focus).toBe('panel:sources');
    expect(close(one, 'panel:sources').focus).toBe(VIEW);
    expect(close(one, VIEW)).toBe(one);
  });
});

describe('the most windows', () => {
  const twelve = () => {
    let l = base();
    for (const id of 'abcdefghijkl') {
      l = open(l, `thread:${id}`);
      l = floatPane(l, `thread:${id}`, null, env, label).layout;
    }
    return l;
  };

  it('holds twelve, and a thirteenth stays a pane rather than being lost', () => {
    const l = twelve();
    expect(l.windows).toHaveLength(12);
    expect(canFloat(l, 'panel:sources')).toBe(false);
    const m = floatPane(l, 'panel:sources', null, env, label);
    expect(m.layout).toBe(l);
    expect(m.words).toBe('12 windows are open. Close one to float another.');
    expect(groupOf(l.root, 'panel:sources')).toBeDefined();
  });

  it('the rules never keep more than twelve, whatever a stored layout says', () => {
    const l = twelve();
    const extra = { surface: 'usage', x: 10, y: 10, w: 400, h: 300, state: 'normal' as const };
    expect(normalise({ ...l, windows: [...l.windows, extra] }).windows).toHaveLength(12);
  });
});

describe('z order', () => {
  it('raise puts a window last, and says nothing changed when it is already in front and in focus', () => {
    let l = floated();
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    expect(l.windows.map((w) => w.surface)).toEqual(['panel:sources', 'usage']);
    const r = raise(l, 'panel:sources');
    expect(r.windows.map((w) => w.surface)).toEqual(['usage', 'panel:sources']);
    expect(r.focus).toBe('panel:sources');
    expect(raise(r, 'panel:sources')).toBe(r);
    expect(raise(r, 'nothing')).toBe(r);
  });

  it('draws the list bottom to top, and a maximised window above the rest', () => {
    let l = floated();
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    l = maximiseWindow(l, 'panel:sources', label).layout;
    const placed = placeWindows(l.windows, env);
    const z = Object.fromEntries(placed.map((p) => [p.surface, p.z]));
    expect(z['panel:sources']).toBeGreaterThan(z.usage as number);
  });
});

describe('the clamp', () => {
  it('never draws a window under its surface minimum', () => {
    const min = windowMin('panel:sources', env);
    const c = clampRect({ x: 50, y: 50, w: 10, h: 10 }, 'panel:sources', env);
    expect(c.w).toBe(min.w);
    expect(c.h).toBe(min.h);
    expect(min.h).toBe(minimumOf('panel:sources').h + HEAD);
  });

  it('never larger than the room', () => {
    const c = clampRect({ x: 0, y: 0, w: 9000, h: 9000 }, 'panel:sources', env);
    expect(c).toMatchObject({ w: ROOM.w, h: ROOM.h });
  });

  it('keeps the whole window in the room: it cannot be lost off an edge or hang past one', () => {
    const far = clampRect({ x: 5000, y: 5000, w: 500, h: 400 }, 'panel:sources', env);
    expect(far).toMatchObject({ x: ROOM.w - 500, y: ROOM.h - 400, w: 500, h: 400 });
    const near = clampRect({ x: -5000, y: -5000, w: 500, h: 400 }, 'panel:sources', env);
    expect(near).toMatchObject({ x: 0, y: 0, w: 500, h: 400 });
  });

  it('is applied when a window is drawn, never to what is saved', () => {
    const l = floated();
    const small = { ...env, room: { x: 0, y: 0, w: 500, h: 300 } };
    const [p] = placeWindows(l.windows, small);
    expect((p?.rect.x ?? 0) + (p?.rect.w ?? 0)).toBeGreaterThan(0);
    expect(p?.rect.w).toBeLessThanOrEqual(500);
    expect(windowOf(l, 'panel:sources')).toMatchObject({ x: 128, y: 108, w: 500, h: 400 });
  });

  it('is applied when a window is moved or sized', () => {
    const l = floated();
    const moved = setRect(l, 'panel:sources', { x: 9999, y: -50, w: 5, h: 5 }, env);
    const w = windowOf(moved, 'panel:sources');
    expect(w?.y).toBe(0);
    expect(w?.w).toBe(windowMin('panel:sources', env).w);
    expect(
      setRect(moved, 'panel:sources', { x: w?.x ?? 0, y: w?.y ?? 0, w: w?.w ?? 0, h: w?.h ?? 0 }, env),
    ).toBe(moved);
  });
});

describe('minimise, maximise, restore', () => {
  it('minimises to the bar and keeps its place to come back to', () => {
    const l = floated();
    const m = minimiseWindow(l, 'panel:sources', label);
    expect(windowOf(m.layout, 'panel:sources')).toMatchObject({
      state: 'minimised',
      x: 128,
      y: 108,
      w: 500,
      h: 400,
    });
    expect(m.layout.focus).toBe(VIEW);
    expect(m.words).toBe('panel:sources minimised to the bar');
    expect(minimiseWindow(m.layout, 'panel:sources', label).layout).toBe(m.layout);
    const back = restoreLast(m.layout, label);
    expect(windowOf(back.layout, 'panel:sources')).toMatchObject({
      state: 'normal',
      x: 128,
      y: 108,
      w: 500,
      h: 400,
    });
    expect(back.layout.focus).toBe('panel:sources');
    expect(restoreLast(back.layout, label).layout).toBe(back.layout);
  });

  it('maximises to the whole room and restores to the old rectangle', () => {
    const l = floated();
    const max = maximiseWindow(l, 'panel:sources', label);
    const [p] = placeWindows(max.layout.windows, env);
    expect(p?.rect).toEqual(ROOM);
    expect(max.words).toBe('panel:sources maximised');
    const back = maximiseWindow(max.layout, 'panel:sources', label);
    expect(windowOf(back.layout, 'panel:sources')).toMatchObject({
      state: 'normal',
      x: 128,
      y: 108,
      w: 500,
      h: 400,
    });
    expect(back.words).toBe('panel:sources restored');
  });

  it('moving a maximised window by a key brings it back to its own rectangle first', () => {
    const max = maximiseWindow(floated(), 'panel:sources', label).layout;
    const s = stepWindow(max, 'panel:sources', { dx: 32 }, env, label);
    expect(windowOf(s.layout, 'panel:sources')).toMatchObject({ state: 'normal', x: 160 });
  });

  it('suspends a minimised window, and one wholly covered by a window in front', () => {
    let l = floated();
    l = floatPane(open(l, 'usage'), 'usage', null, env, label).layout;
    const [a] = l.windows;
    // A window in front that covers the first entirely.
    const covered = setRect(l, 'usage', { x: (a?.x ?? 0) - 10, y: (a?.y ?? 0) - 10, w: 900, h: 700 }, env);
    const placed = Object.fromEntries(placeWindows(covered.windows, env).map((p) => [p.surface, p]));
    expect(placed['panel:sources']?.suspended).toBe(true);
    expect(placed.usage?.suspended).toBe(false);
    const min = minimiseWindow(covered, 'usage', label).layout;
    const after = Object.fromEntries(placeWindows(min.windows, env).map((p) => [p.surface, p]));
    expect(after.usage?.suspended).toBe(true);
    expect(after['panel:sources']?.suspended).toBe(false);
    // Hidden surfaces (the terminal while closed) are left out altogether.
    expect(placeWindows(min.windows, env, (s) => s === 'usage').map((p) => p.surface)).toEqual([
      'panel:sources',
    ]);
  });
});

describe('snap targets', () => {
  const R = ROOM;
  it('halves, quarters and thirds tile the room exactly, with no gap or overlap', () => {
    const l = snapRect(R, 'left-half');
    const r = snapRect(R, 'right-half');
    expect(l.x + l.w).toBe(r.x);
    expect(l.w + r.w).toBe(R.w);
    const t = ['left-third', 'centre-third', 'right-third'].map((s) => snapRect(R, s as never));
    expect(t[0]?.x).toBe(0);
    expect((t[0]?.x ?? 0) + (t[0]?.w ?? 0)).toBe(t[1]?.x);
    expect((t[1]?.x ?? 0) + (t[1]?.w ?? 0)).toBe(t[2]?.x);
    expect((t[2]?.x ?? 0) + (t[2]?.w ?? 0)).toBe(R.w);
    expect(snapRect(R, 'bottom-right')).toEqual({ x: 600, y: 400, w: 600, h: 400 });
  });

  it('the pointer at an edge snaps to a half, in a corner to a quarter, on the top edge to a third', () => {
    expect(snapAt(R, { x: 4, y: 400 })?.shape).toBe('left-half');
    expect(snapAt(R, { x: 1196, y: 400 })?.shape).toBe('right-half');
    expect(snapAt(R, { x: 600, y: 796 })?.shape).toBe('bottom-half');
    expect(snapAt(R, { x: 6, y: 20 })?.shape).toBe('top-left');
    expect(snapAt(R, { x: 1190, y: 790 })?.shape).toBe('bottom-right');
    expect(snapAt(R, { x: 200, y: 3 })?.shape).toBe('left-third');
    expect(snapAt(R, { x: 600, y: 3 })?.shape).toBe('centre-third');
    expect(snapAt(R, { x: 1000, y: 3 })?.shape).toBe('right-third');
    expect(snapAt(R, { x: 600, y: 400 })).toBeNull();
    expect(snapAt(R, { x: -5, y: 400 })).toBeNull();
  });

  it('the keys step: half, a third, two thirds; with up and down a quarter', () => {
    const at = (shape: Parameters<typeof snapRect>[1]) => snapRect(R, shape);
    expect(snapKey(R, { x: 300, y: 200, w: 400, h: 300 }, 'left').shape).toBe('left-half');
    expect(snapKey(R, at('left-half'), 'left').shape).toBe('left-third');
    expect(snapKey(R, at('left-third'), 'left').shape).toBe('left-two-thirds');
    expect(snapKey(R, at('left-two-thirds'), 'left').shape).toBe('left-half');
    expect(snapKey(R, at('left-half'), 'up').shape).toBe('top-left');
    expect(snapKey(R, at('right-half'), 'down').shape).toBe('bottom-right');
    expect(snapKey(R, at('top-left'), 'right').shape).toBe('top-right');
    expect(snapKey(R, { x: 5, y: 5, w: 100, h: 100 }, 'up').shape).toBe('top-half');
    expect(shapeOf(R, at('top-half'))).toBe('top-half');
    expect(shapeOf(R, { x: 3, y: 3, w: 10, h: 10 })).toBeNull();
  });

  it('snapping through the model clamps and says where', () => {
    const l = floated();
    const m = snapWindow(
      l,
      'panel:sources',
      { shape: 'left-half', rect: snapRect(R, 'left-half') },
      env,
      label,
    );
    expect(windowOf(m.layout, 'panel:sources')).toMatchObject({ x: 0, y: 0, w: 600, h: 800 });
    expect(m.words).toBe('panel:sources snapped to the left half');
  });
});

describe('the edges of other windows', () => {
  const other: Rect = { x: 400, y: 200, w: 300, h: 300 };
  it('pulls a moved window to an edge within 8 px, and draws a guide there', () => {
    const m = magnet(
      { x: 705, y: 410, w: 200, h: 100 },
      [other],
      ROOM,
      { left: true, right: true, top: true, bottom: true },
      true,
    );
    expect(m.rect.x).toBe(700);
    expect(m.guides).toContainEqual({ axis: 'x', at: 700 });
    const far = magnet(
      { x: 760, y: 560, w: 200, h: 100 },
      [other],
      ROOM,
      { left: true, right: true, top: true, bottom: true },
      true,
    );
    expect(far.rect).toEqual({ x: 760, y: 560, w: 200, h: 100 });
    expect(far.guides).toEqual([]);
  });

  it('pulls to the room edge too, and moves the whole window, not its size', () => {
    const m = magnet(
      { x: 5, y: 790, w: 200, h: 100 },
      [],
      ROOM,
      { left: true, right: true, top: true, bottom: true },
      true,
    );
    expect(m.rect).toEqual({ x: 0, y: 790, w: 200, h: 100 });
    const n = magnet(
      { x: 300, y: 702, w: 200, h: 100 },
      [],
      ROOM,
      { left: true, right: true, top: true, bottom: true },
      true,
    );
    expect(n.rect).toEqual({ x: 300, y: 700, w: 200, h: 100 });
  });

  it('on a resize only the edge being dragged moves', () => {
    const m = magnet({ x: 100, y: 100, w: 295, h: 200 }, [other], ROOM, { right: true }, false);
    expect(m.rect).toEqual({ x: 100, y: 100, w: 300, h: 200 });
    expect(m.guides).toEqual([{ axis: 'x', at: 400 }]);
  });
});

describe('saving and migrating', () => {
  it('a version 2 layout reads as version 3 with no windows', () => {
    const v2 = { ...single(), version: 2 } as Record<string, unknown>;
    delete v2.windows;
    const l = migrateLayout(v2);
    expect(l).not.toBeNull();
    expect(l?.version).toBe(WORKSPACE_VERSION);
    expect(l?.windows).toEqual([]);
    expect(WORKSPACE_VERSION).toBe(3);
  });

  it('a version 2 saved state reads whole, each layout gaining its empty list', () => {
    const v2 = { ...single(), version: 2 } as Record<string, unknown>;
    delete v2.windows;
    const s = WorkspaceState.parse({
      version: 2,
      at: 5,
      current: v2,
      notebooks: { nb1: v2 },
      saved: [{ id: 'mine', name: 'Mine', layout: v2 }],
    });
    expect(s.version).toBe(3);
    expect(s.current.windows).toEqual([]);
    expect(s.notebooks.nb1?.windows).toEqual([]);
    expect(s.saved[0]?.layout.windows).toEqual([]);
  });

  it('a layout with windows round-trips, and a bad window is refused', () => {
    const l = floated();
    expect(WorkspaceLayout.parse(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(migrateLayout({ ...l, windows: [{ surface: 'nope', x: 0, y: 0, w: 5, h: 5 }] })).toBeNull();
    expect(migrateLayout({ ...l, windows: [{ surface: 'usage', x: 0, y: 0, w: 0, h: 5 }] })).toBeNull();
  });

  it('a window with no state reads as normal', () => {
    const l = floated();
    const raw = JSON.parse(JSON.stringify(l));
    delete raw.windows[0].state;
    expect(migrateLayout(raw)?.windows[0]?.state).toBe('normal');
  });
});

describe('sizing from an edge or a corner', () => {
  const r0: Rect = { x: 200, y: 200, w: 500, h: 400 };
  const min = { w: 300, h: 250 };

  it('moves only the edges named, the opposite ones stay', () => {
    expect(resizedRect(r0, 'e', 50, 80, min, ROOM)).toEqual({ x: 200, y: 200, w: 550, h: 400 });
    expect(resizedRect(r0, 'w', 50, 0, min, ROOM)).toEqual({ x: 250, y: 200, w: 450, h: 400 });
    expect(resizedRect(r0, 'n', 0, -60, min, ROOM)).toEqual({ x: 200, y: 140, w: 500, h: 460 });
    expect(resizedRect(r0, 'se', 40, 30, min, ROOM)).toEqual({ x: 200, y: 200, w: 540, h: 430 });
    expect(resizedRect(r0, 'nw', -20, -20, min, ROOM)).toEqual({ x: 180, y: 180, w: 520, h: 420 });
  });

  it('stops at the minimum, with the far edge where it was', () => {
    expect(resizedRect(r0, 'e', -900, 0, min, ROOM)).toMatchObject({ x: 200, w: 300 });
    expect(resizedRect(r0, 'w', 900, 0, min, ROOM)).toMatchObject({ x: 400, w: 300 });
    expect(resizedRect(r0, 'n', 0, 900, min, ROOM)).toMatchObject({ y: 350, h: 250 });
  });

  it('stops at the edges of the room', () => {
    expect(resizedRect(r0, 'e', 9000, 0, min, ROOM)).toMatchObject({ x: 200, w: 1000 });
    expect(resizedRect(r0, 'w', -9000, 0, min, ROOM)).toMatchObject({ x: 0, w: 700 });
    expect(resizedRect(r0, 's', 0, 9000, min, ROOM)).toMatchObject({ y: 200, h: 600 });
    expect(resizedRect(r0, 'n', 0, -9000, min, ROOM)).toMatchObject({ y: 0, h: 600 });
  });
});
