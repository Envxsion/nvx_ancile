/**
 * ------------------------------------------------------------------
 *  Title    |  Floating windows: the model
 *  Ref      |  WS5a  · DESIGN §13.11, §13.18 · contracts/workspace.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a window is and every change one can go through,
 *           |  as pure functions: raise, minimise, maximise, restore,
 *           |  move, resize, and the clamp that keeps one inside the
 *           |  room with its head in reach and never under its
 *           |  surface's minimum. Also what the workspace draws: each
 *           |  window's rectangle, z order, and whether it is
 *           |  suspended (minimised, or covered by one above it).
 *  How      |  A layout's `windows` list is bottom to top: the last is
 *           |  in front, and a raise moves a window to the end. A
 *           |  window holds one surface and the rectangle it had; a
 *           |  maximised window keeps that rectangle to go back to.
 *           |  The saved rectangle is never rewritten by drawing: the
 *           |  clamp is applied when a window is drawn and when it is
 *           |  moved, so a smaller window or another display shrinks
 *           |  it for now and it comes back by itself. This file does
 *           |  not import the tree (the tree imports this): the
 *           |  moves that need both are in windowMoves.ts.
 *  Note     |  A surface is in one place: a tile, the bar, or a
 *           |  window. The tree wins if a stored layout says both
 *           |  (`normalise`). The screen (`view`) never floats.
 *           |  TODO(phase-5): windows across monitors with the
 *           |  desktop app (DK2) and extension apps hosted in windows
 *           |  (EA1) read this model as it is: a window is a surface
 *           |  and a rectangle. TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { FloatingWindow, WindowState, WorkspaceLayout } from '@nvx/contracts/workspace';
import type { Rect } from './geometry';
import type { Size } from './surfaces';

export type { FloatingWindow, WindowState };

/** The screen the address opened: always tiled, the way out. (The same word as tree.ts's VIEW.) */
const SCREEN = 'view';
/** How far a new window sits from the pane it left, and from the one before it. */
export const CASCADE = 28;

export interface WindowEnv {
  /** The room windows float in: the workspace. */
  room: Rect;
  /** A window's head height. */
  head: number;
  /** A surface's minimum body size (surfaces.ts `minimumOf`). */
  minOf: (surface: string) => Size;
}

/* ---- reading ------------------------------------------------------------------------ */

export const windowOf = (l: Pick<WorkspaceLayout, 'windows'>, surface: string): FloatingWindow | undefined =>
  l.windows.find((w) => w.surface === surface);

export const isWindow = (l: Pick<WorkspaceLayout, 'windows'>, surface: string): boolean =>
  l.windows.some((w) => w.surface === surface);

/** The windows in front, first: the order Tab and the cycle keys follow (most recent first). */
export const frontToBack = (l: Pick<WorkspaceLayout, 'windows'>): FloatingWindow[] =>
  [...l.windows].reverse();

/** The windows that are not minimised, back to front. */
export const shownWindows = (l: Pick<WorkspaceLayout, 'windows'>): FloatingWindow[] =>
  l.windows.filter((w) => w.state !== 'minimised');

/* ---- the clamp ---------------------------------------------------------------------- */

/** The smallest a window of `surface` can be: the surface's minimum body and a head. */
export function windowMin(surface: string, env: Pick<WindowEnv, 'head' | 'minOf'>): Size {
  const m = env.minOf(surface);
  return { w: m.w, h: m.h + env.head };
}

/**
 * `r` as a window of `surface` can be in `env.room`: never under its minimum, never larger than the room
 * (unless the minimum is), and wholly inside the room, so it can never be lost off an edge or hang past one.
 * Only a window whose minimum is larger than the room overhangs, at the right and the bottom.
 */
export function clampRect(r: Rect, surface: string, env: WindowEnv): Rect {
  const min = windowMin(surface, env);
  const room = env.room;
  const w = Math.round(Math.max(min.w, Math.min(r.w, room.w)));
  const h = Math.round(Math.max(min.h, Math.min(r.h, room.h)));
  const x = Math.round(Math.min(Math.max(r.x, room.x), Math.max(room.x, room.x + room.w - w)));
  const y = Math.round(Math.min(Math.max(r.y, room.y), Math.max(room.y, room.y + room.h - h)));
  return { x, y, w, h };
}

const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const rectOf = (w: FloatingWindow): Rect => ({ x: w.x, y: w.y, w: w.w, h: w.h });

/* ---- changing a layout's windows ----------------------------------------------------- */

const withWindows = (l: WorkspaceLayout, windows: FloatingWindow[]): WorkspaceLayout => ({ ...l, windows });

/** A window to the front (and the focus). Nothing changes when it is already in front and in focus. */
export function raise(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w) return l;
  const front = l.windows[l.windows.length - 1] === w;
  if (front && l.focus === surface) return l;
  return { ...withWindows(l, front ? l.windows : [...l.windows.filter((x) => x !== w), w]), focus: surface };
}

/** Show a window: out of the bar if it was minimised, to the front, in focus. */
export function show(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w) return l;
  // Already out of the bar, in front and in focus: nothing to change (the shell asks again and again).
  if (w.state !== 'minimised' && l.windows[l.windows.length - 1] === w && l.focus === surface) return l;
  const shown = w.state === 'minimised' ? { ...w, state: 'normal' as const } : w;
  const rest = l.windows.filter((x) => x !== w);
  return { ...withWindows(l, [...rest, shown]), focus: surface };
}

/** What takes the focus when `surface` leaves it: the window now in front, or the screen. */
export function nextFocus(l: Pick<WorkspaceLayout, 'windows'>, leaving: string): string {
  const next = [...l.windows].reverse().find((w) => w.surface !== leaving && w.state !== 'minimised');
  return next?.surface ?? SCREEN;
}

/** A window out of the list (closed, or tiled back), the focus moving on when it had it. */
export function drop(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  if (!isWindow(l, surface)) return l;
  const windows = l.windows.filter((w) => w.surface !== surface);
  return { ...withWindows(l, windows), focus: l.focus === surface ? nextFocus(l, surface) : l.focus };
}

/** Put a window into the bar. The focus goes to the window now in front, or the screen. */
export function minimise(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w || w.state === 'minimised') return l;
  const windows = l.windows.map((x) => (x === w ? { ...w, state: 'minimised' as const } : x));
  return { ...withWindows(l, windows), focus: l.focus === surface ? nextFocus(l, surface) : l.focus };
}

/** Fill the workspace with a window; its own rectangle is kept for Restore. */
export function maximise(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w || w.state === 'maximised') return l;
  const rest = l.windows.filter((x) => x !== w);
  return { ...withWindows(l, [...rest, { ...w, state: 'maximised' as const }]), focus: surface };
}

/** A maximised window back to its rectangle (a minimised one comes out of the bar). */
export function restoreWindow(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w || w.state === 'normal') return l;
  const rest = l.windows.filter((x) => x !== w);
  return { ...withWindows(l, [...rest, { ...w, state: 'normal' as const }]), focus: surface };
}

/** Maximise, or restore when it is already. */
export const toggleMaximiseWindow = (l: WorkspaceLayout, surface: string): WorkspaceLayout =>
  windowOf(l, surface)?.state === 'maximised' ? restoreWindow(l, surface) : maximise(l, surface);

/** The minimised window that went into the bar last, for "Bring back the last one". */
export const lastMinimised = (l: Pick<WorkspaceLayout, 'windows'>): FloatingWindow | undefined =>
  [...l.windows].reverse().find((w) => w.state === 'minimised');

/**
 * Give a window a rectangle (a drag, a key, a snap), clamped into the room. A moved window comes out of
 * maximised (it was grabbed) and to the front. Returns the same layout when nothing changed.
 */
export function setRect(l: WorkspaceLayout, surface: string, r: Rect, env: WindowEnv): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w) return l;
  const c = clampRect(r, surface, env);
  if (same(c, rectOf(w)) && w.state === 'normal' && l.windows[l.windows.length - 1] === w) return l;
  const rest = l.windows.filter((x) => x !== w);
  return { ...withWindows(l, [...rest, { ...w, ...c, state: 'normal' as const }]), focus: surface };
}

/** Move or grow a window by a step (keys). `dw`, `dh` grow it from its bottom right corner. */
export function nudge(
  l: WorkspaceLayout,
  surface: string,
  d: { dx?: number; dy?: number; dw?: number; dh?: number },
  env: WindowEnv,
): WorkspaceLayout {
  const w = windowOf(l, surface);
  if (!w) return l;
  const r = rectOf(w);
  return setRect(
    l,
    surface,
    { x: r.x + (d.dx ?? 0), y: r.y + (d.dy ?? 0), w: r.w + (d.dw ?? 0), h: r.h + (d.dh ?? 0) },
    env,
  );
}

/**
 * Add a window for `surface` at `r` (clamped), in front and in focus. The caller has taken the surface out of
 * its pane; `normalise` drops it from the tree and the bar if it is still there. The screen never floats.
 */
export function addWindow(l: WorkspaceLayout, surface: string, r: Rect, env: WindowEnv): WorkspaceLayout {
  if (surface === SCREEN || isWindow(l, surface)) return l;
  const c = clampRect(r, surface, env);
  const windows = [...l.windows, { surface, ...c, state: 'normal' as const }];
  return { ...withWindows(l, windows), focus: surface };
}

/** Where a new window with no pane to come from opens: a step down and right of the one before it. */
export function cascadeRect(l: Pick<WorkspaceLayout, 'windows'>, surface: string, env: WindowEnv): Rect {
  const ideal = env.minOf(surface);
  const n = l.windows.length;
  const w = Math.min(env.room.w - 2 * CASCADE, Math.max(ideal.w + 80, Math.round(env.room.w * 0.5)));
  const h = Math.min(
    env.room.h - 2 * CASCADE,
    Math.max(ideal.h + env.head + 80, Math.round(env.room.h * 0.6)),
  );
  const step = (n % 6) * CASCADE;
  return { x: env.room.x + CASCADE + step, y: env.room.y + CASCADE + step, w, h };
}

/* ---- what the workspace draws -------------------------------------------------------- */

export interface PlacedWindow {
  surface: string;
  /** Where it is drawn, in the room's pixels; the whole room while maximised. */
  rect: Rect;
  state: WindowState;
  /** 0 is the back. A maximised window is drawn above the others whatever its place in the list. */
  z: number;
  /** Not drawn: minimised, or wholly covered by a window in front of it. Its state is kept. */
  suspended: boolean;
}

const contains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;

/**
 * The windows as drawn in `env.room`: each rectangle clamped (the saved one is untouched), z order from the
 * list, and which are suspended. Windows `hide` names are left out (a closed terminal, Focus mode).
 */
export function placeWindows(
  windows: readonly FloatingWindow[],
  env: WindowEnv,
  hide: (surface: string) => boolean = () => false,
): PlacedWindow[] {
  const visible = windows.filter((w) => !hide(w.surface));
  const placed: PlacedWindow[] = visible.map((w) => ({
    surface: w.surface,
    rect: w.state === 'maximised' ? { ...env.room } : clampRect(rectOf(w), w.surface, env),
    state: w.state,
    z: 0,
    suspended: w.state === 'minimised',
  }));
  // A maximised window is drawn above the others; otherwise the list is the order (the sort is stable).
  const order = [...placed].sort(
    (a, b) => (a.state === 'maximised' ? 1 : 0) - (b.state === 'maximised' ? 1 : 0),
  );
  order.forEach((p, i) => {
    p.z = i;
  });
  // A window is suspended when one in front of it, itself shown, covers it entirely.
  order.forEach((p, i) => {
    if (p.suspended) return;
    for (let j = i + 1; j < order.length; j++) {
      const above = order[j] as PlacedWindow;
      if (!above.suspended && contains(above.rect, p.rect)) {
        p.suspended = true;
        return;
      }
    }
  });
  return placed;
}
