/**
 * ------------------------------------------------------------------
 *  Title    |  Where a menu goes
 *  Ref      |  CX1 §1 (flips at screen edges, stays on screen)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put a menu of a known size beside a point (where you
 *           |  right-clicked) or a box (a "…" button) so that all of
 *           |  it is inside the window, 8 px from every edge.
 *  How      |  Pure. A point opens down and to the right of itself,
 *           |  and flips up or to the left when that would leave the
 *           |  window. A box opens below its button, right edges
 *           |  together, and flips above when below has no room.
 *           |  A menu taller than the window is given a height and
 *           |  scrolls inside it. `origin` is where the open animation
 *           |  grows from.
 * ------------------------------------------------------------------
 */

export const EDGE = 8;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Anchor = { at: { x: number; y: number } } | { box: Box };

export interface Placed {
  left: number;
  top: number;
  /** Set when the menu is taller than the room: it scrolls inside this. */
  maxHeight?: number;
  /** Which corner it grows from. */
  origin: 'top left' | 'top right' | 'bottom left' | 'bottom right';
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

export function place(
  anchor: Anchor,
  size: { w: number; h: number },
  view: { w: number; h: number },
  gap = 4,
): Placed {
  const room = view.h - 2 * EDGE;
  const h = Math.min(size.h, room);
  const fit = size.h > room ? { maxHeight: room } : {};
  if ('at' in anchor) {
    const { x, y } = anchor.at;
    const flipX = x + size.w > view.w - EDGE && x - size.w >= EDGE;
    const flipY = y + h > view.h - EDGE && y - h >= EDGE;
    const left = clamp(flipX ? x - size.w : x, EDGE, view.w - EDGE - size.w);
    const top = clamp(flipY ? y - h : y, EDGE, view.h - EDGE - h);
    return {
      left,
      top,
      ...fit,
      origin: `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`,
    };
  }
  const b = anchor.box;
  const below = view.h - EDGE - b.bottom - gap;
  const above = b.top - gap - EDGE;
  // Below if it fits, else above if it fits, else the larger side with a scrolling menu.
  const down = h <= below || (h > above && below >= above);
  const room1 = down ? below : above;
  const hh = Math.min(h, Math.max(room1, 0));
  const top = down ? b.bottom + gap : b.top - gap - hh;
  const left = clamp(b.right - size.w, EDGE, view.w - EDGE - size.w);
  return {
    left,
    top: clamp(top, EDGE, view.h - EDGE - hh),
    ...(hh < size.h ? { maxHeight: hh } : fit),
    origin: `${down ? 'top' : 'bottom'} right`,
  };
}

/** A submenu beside its row: to the right, or to the left when that has no room, its top level with the row. */
export function placeSub(row: Box, size: { w: number; h: number }, view: { w: number; h: number }): Placed {
  const room = view.h - 2 * EDGE;
  const h = Math.min(size.h, room);
  const right = row.right + 2;
  const flip = right + size.w > view.w - EDGE && row.left - 2 - size.w >= EDGE;
  const left = clamp(flip ? row.left - 2 - size.w : right, EDGE, view.w - EDGE - size.w);
  const top = clamp(row.top - 6, EDGE, view.h - EDGE - h);
  return {
    left,
    top,
    ...(size.h > room ? { maxHeight: room } : {}),
    origin: `top ${flip ? 'right' : 'left'}`,
  };
}
