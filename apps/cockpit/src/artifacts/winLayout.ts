/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: laying them out
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where each window is drawn in a room, and how much of
 *           |  the room the docks and the tab strip take from the
 *           |  conversation, as one pure function of the windows, the
 *           |  room and what each kind remembers.
 *  How      |  Docks first: right, left, then the bottom (which runs
 *           |  between the two sides). A dock the room cannot hold
 *           |  (it would leave the conversation under its share) is
 *           |  drawn filling the room instead, and so is a window that
 *           |  asks to float in a room too small to float in. A float
 *           |  is clamped into the room each time it is drawn; the
 *           |  saved rectangle is never rewritten by it, so a larger
 *           |  room gives the window back its size and place.
 *  Note     |  `insets` is what the workspace gives up: the left,
 *           |  right and bottom docks and the tab strip's height. A
 *           |  tab strip takes the top whenever one tab is open.
 * ------------------------------------------------------------------
 */

import {
  canDock,
  canFloat,
  cascade,
  clampRect,
  type DockEdge,
  defaultDock,
  dockSize,
  fromFractions,
  type Rect,
} from './winGeometry';
import { isDock, type WindowState } from './winModel';
import type { Placement } from './winPlacement';

/** The height of the strip of tabs over the main area: a press target tall (44 px) and its 4 px of space above, for a finger or large targets. */
export const TAB_H = 36;
export const TAB_H_TOUCH = 48;

export interface Placed {
  rect: Rect;
  /** Drawn filling the room because the room cannot hold what the window asked for. */
  fills: boolean;
  /** False for a tab that is not showing. A minimised window is not placed at all. */
  shown: boolean;
}

export interface Insets {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface Layout {
  placed: Record<string, Placed>;
  insets: Insets;
  /** The windows that need their float rectangle or dock size written to the store (first draw). */
  seeds: { floats: { id: string; rect: Rect }[]; docks: { id: string; px: number }[] };
}

/** A kind's remembered dock size, in pixels of this room, for the edge it asks about. */
export function wantedDock(p: Placement | undefined, edge: DockEdge, room: Rect): number | undefined {
  if (!p?.dock || p.mode !== `dock-${edge}`) return undefined;
  return p.dock * (edge === 'bottom' ? room.h : room.w);
}

export function layoutWindows(
  windows: readonly WindowState[],
  room: Rect,
  activeTab: string | null,
  placementOf: (w: WindowState) => Placement | undefined,
  tabH: number = TAB_H,
): Layout {
  const placed: Record<string, Placed> = {};
  const seeds: Layout['seeds'] = { floats: [], docks: [] };
  const top = windows.some((w) => w.mode === 'tab') ? tabH : 0;
  const body: Rect = { x: room.x, y: room.y + top, w: room.w, h: Math.max(0, room.h - top) };
  const fill = (): Rect => ({ ...body });
  const sizeOf = (edge: DockEdge, w: WindowState, within: Rect) => {
    const want = w.dock ?? wantedDock(placementOf(w), edge, within) ?? defaultDock(edge, within);
    return dockSize(edge, want, within);
  };
  const docked = (edge: DockEdge) => windows.find((w) => w.mode === `dock-${edge}`);

  // Docks: right, then left (in what is left), then the bottom (between them).
  let right = 0;
  let left = 0;
  let bottom = 0;
  const rw = docked('right');
  if (rw) {
    if (canDock('right', body)) {
      right = sizeOf('right', rw, body);
      placed[rw.id] = {
        rect: { x: body.x + body.w - right, y: body.y, w: right, h: body.h },
        fills: false,
        shown: true,
      };
      if (rw.dock === null) seeds.docks.push({ id: rw.id, px: right });
    } else placed[rw.id] = { rect: fill(), fills: true, shown: true };
  }
  const lw = docked('left');
  if (lw) {
    const within = { ...body, w: body.w - right };
    if (canDock('left', within)) {
      left = sizeOf('left', lw, within);
      placed[lw.id] = { rect: { x: body.x, y: body.y, w: left, h: body.h }, fills: false, shown: true };
      if (lw.dock === null) seeds.docks.push({ id: lw.id, px: left });
    } else placed[lw.id] = { rect: fill(), fills: true, shown: true };
  }
  const bw = docked('bottom');
  if (bw) {
    const within = { ...body, w: body.w - left - right };
    if (canDock('bottom', within)) {
      bottom = sizeOf('bottom', bw, within);
      placed[bw.id] = {
        rect: { x: body.x + left, y: body.y + body.h - bottom, w: within.w, h: bottom },
        fills: false,
        shown: true,
      };
      if (bw.dock === null) seeds.docks.push({ id: bw.id, px: bottom });
    } else placed[bw.id] = { rect: fill(), fills: true, shown: true };
  }

  // The rest, back to front, so a window's cascade follows the floats under it.
  const floats: Rect[] = [];
  for (const w of windows) {
    if (isDock(w.mode) || w.mode === 'min') continue;
    if (w.mode === 'max') {
      placed[w.id] = { rect: fill(), fills: false, shown: true };
      continue;
    }
    if (w.mode === 'tab') {
      placed[w.id] = { rect: fill(), fills: false, shown: activeTab === w.id };
      continue;
    }
    // A float.
    if (!canFloat(body)) {
      placed[w.id] = { rect: fill(), fills: true, shown: true };
      continue;
    }
    const kept = placementOf(w)?.rect;
    const seed = w.rect ?? (kept ? fromFractions(kept, body) : cascade(floats, body));
    const rect = clampRect(seed, body);
    floats.push(rect);
    placed[w.id] = { rect, fills: false, shown: true };
    if (w.rect === null) seeds.floats.push({ id: w.id, rect });
  }

  return { placed, insets: { top, left, right, bottom }, seeds };
}
