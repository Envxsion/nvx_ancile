/**
 * ------------------------------------------------------------------
 *  Title    |  Where a window snaps
 *  Ref      |  WS5a ( item 3) · zones.ts (the tiler's drop targets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The places a window can be snapped to, by the pointer
 *           |  and by the keys: halves, thirds and quarters of the
 *           |  workspace, and the edges of the other windows.
 *  How      |  Pure. By pointer, an edge of the workspace (16 px)
 *           |  snaps to the half on that side, a corner (56 px along
 *           |  two edges) to the quarter, and the middle of the top
 *           |  edge to the third under the pointer. Elsewhere the
 *           |  window follows the pointer, and `magnet` pulls its
 *           |  edges to the room's and to other windows' edges within
 *           |  8 px, with a guide line where they meet. By key,
 *           |  `snapKey` steps through the shapes: left, then a third,
 *           |  then two thirds; up and down combine with a half to
 *           |  make a quarter. The outline shown while dragging is the
 *           |  rectangle these return, so the preview and the drop
 *           |  can never differ.
 *  Note     |  Rectangles are whole pixels, and neighbours meet
 *           |  exactly (the second half starts where the first ends).
 * ------------------------------------------------------------------
 */

import type { Rect } from './geometry';
import type { Side } from './tree';

export const SNAP_EDGE = 16;
export const SNAP_CORNER = 56;
export const MAGNET = 8;

export type SnapShape =
  | 'left-half'
  | 'right-half'
  | 'top-half'
  | 'bottom-half'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'left-third'
  | 'centre-third'
  | 'right-third'
  | 'left-two-thirds'
  | 'right-two-thirds'
  | 'full';

export const SNAP_WORDS: Record<SnapShape, string> = {
  'left-half': 'the left half',
  'right-half': 'the right half',
  'top-half': 'the top half',
  'bottom-half': 'the bottom half',
  'top-left': 'the top left quarter',
  'top-right': 'the top right quarter',
  'bottom-left': 'the bottom left quarter',
  'bottom-right': 'the bottom right quarter',
  'left-third': 'the left third',
  'centre-third': 'the middle third',
  'right-third': 'the right third',
  'left-two-thirds': 'the left two thirds',
  'right-two-thirds': 'the right two thirds',
  full: 'the whole workspace',
};

export interface Snap {
  shape: SnapShape;
  rect: Rect;
}

/** The rectangle of a shape in `room`. */
export function snapRect(room: Rect, shape: SnapShape): Rect {
  const { x, y, w, h } = room;
  const hw = Math.round(w / 2);
  const hh = Math.round(h / 2);
  const t1 = Math.round(w / 3);
  const t2 = Math.round((2 * w) / 3);
  switch (shape) {
    case 'left-half':
      return { x, y, w: hw, h };
    case 'right-half':
      return { x: x + hw, y, w: w - hw, h };
    case 'top-half':
      return { x, y, w, h: hh };
    case 'bottom-half':
      return { x, y: y + hh, w, h: h - hh };
    case 'top-left':
      return { x, y, w: hw, h: hh };
    case 'top-right':
      return { x: x + hw, y, w: w - hw, h: hh };
    case 'bottom-left':
      return { x, y: y + hh, w: hw, h: h - hh };
    case 'bottom-right':
      return { x: x + hw, y: y + hh, w: w - hw, h: h - hh };
    case 'left-third':
      return { x, y, w: t1, h };
    case 'centre-third':
      return { x: x + t1, y, w: t2 - t1, h };
    case 'right-third':
      return { x: x + t2, y, w: w - t2, h };
    case 'left-two-thirds':
      return { x, y, w: t2, h };
    case 'right-two-thirds':
      return { x: x + t1, y, w: w - t1, h };
    default:
      return { ...room };
  }
}

export const snapOf = (room: Rect, shape: SnapShape): Snap => ({ shape, rect: snapRect(room, shape) });

const SHAPES = Object.keys(SNAP_WORDS) as SnapShape[];

/** The shape a rectangle is (within a few pixels), or null. */
export function shapeOf(room: Rect, r: Rect, tolerance = 4): SnapShape | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;
  return (
    SHAPES.find((s) => {
      const c = snapRect(room, s);
      return near(c.x, r.x) && near(c.y, r.y) && near(c.w, r.w) && near(c.h, r.h);
    }) ?? null
  );
}

/**
 * The shape under the pointer `p` (room pixels), or null away from the edges. A corner wins over an edge;
 * the middle of the top edge picks the third the pointer is over.
 */
export function snapAt(room: Rect, p: { x: number; y: number }): Snap | null {
  if (p.x < room.x || p.x > room.x + room.w || p.y < room.y || p.y > room.y + room.h) return null;
  const dl = p.x - room.x;
  const dr = room.x + room.w - p.x;
  const dt = p.y - room.y;
  const db = room.y + room.h - p.y;
  const left = dl <= SNAP_EDGE;
  const right = dr <= SNAP_EDGE;
  const top = dt <= SNAP_EDGE;
  const bottom = db <= SNAP_EDGE;
  if (!left && !right && !top && !bottom) return null;
  const nearTop = dt <= SNAP_CORNER;
  const nearBottom = db <= SNAP_CORNER;
  const nearLeft = dl <= SNAP_CORNER;
  const nearRight = dr <= SNAP_CORNER;
  if ((left && nearTop) || (top && nearLeft)) return snapOf(room, 'top-left');
  if ((right && nearTop) || (top && nearRight)) return snapOf(room, 'top-right');
  if ((left && nearBottom) || (bottom && nearLeft)) return snapOf(room, 'bottom-left');
  if ((right && nearBottom) || (bottom && nearRight)) return snapOf(room, 'bottom-right');
  if (left) return snapOf(room, 'left-half');
  if (right) return snapOf(room, 'right-half');
  if (bottom) return snapOf(room, 'bottom-half');
  const third = dl < room.w / 3 ? 'left-third' : dl < (2 * room.w) / 3 ? 'centre-third' : 'right-third';
  return snapOf(room, third);
}

/** Where each shape goes on each arrow, from each shape (anything else counts as `free`). */
const STEP: Record<'left' | 'right' | 'up' | 'down', Partial<Record<SnapShape | 'free', SnapShape>>> = {
  left: {
    free: 'left-half',
    'left-half': 'left-third',
    'left-third': 'left-two-thirds',
    'left-two-thirds': 'left-half',
    'right-half': 'left-half',
    'top-right': 'top-left',
    'bottom-right': 'bottom-left',
    'top-left': 'left-half',
    'bottom-left': 'left-half',
    'top-half': 'top-left',
    'bottom-half': 'bottom-left',
    full: 'left-half',
    'centre-third': 'left-third',
    'right-third': 'centre-third',
    'right-two-thirds': 'left-third',
  },
  right: {
    free: 'right-half',
    'right-half': 'right-third',
    'right-third': 'right-two-thirds',
    'right-two-thirds': 'right-half',
    'left-half': 'right-half',
    'top-left': 'top-right',
    'bottom-left': 'bottom-right',
    'top-right': 'right-half',
    'bottom-right': 'right-half',
    'top-half': 'top-right',
    'bottom-half': 'bottom-right',
    full: 'right-half',
    'centre-third': 'right-third',
    'left-third': 'centre-third',
    'left-two-thirds': 'right-third',
  },
  up: {
    free: 'top-half',
    'top-half': 'full',
    full: 'top-half',
    'left-half': 'top-left',
    'right-half': 'top-right',
    'bottom-left': 'left-half',
    'bottom-right': 'right-half',
    'bottom-half': 'top-half',
  },
  down: {
    free: 'bottom-half',
    'bottom-half': 'bottom-half',
    'top-half': 'bottom-half',
    full: 'bottom-half',
    'left-half': 'bottom-left',
    'right-half': 'bottom-right',
    'top-left': 'left-half',
    'top-right': 'right-half',
  },
};

/** The next shape for a window of rectangle `current` when the person snaps it `dir`. */
export function snapKey(room: Rect, current: Rect, dir: Side): Snap {
  const now = shapeOf(room, current) ?? 'free';
  const next = STEP[dir][now] ?? STEP[dir].free;
  return snapOf(room, next as SnapShape);
}

/* ---- the edges of other windows ----------------------------------------------------- */

export interface Guide {
  axis: 'x' | 'y';
  at: number;
}

export interface Magnet {
  rect: Rect;
  guides: Guide[];
}

/** Which edges of a window the pointer is moving: all of them for a move, some for a resize. */
export type Sides = Partial<Record<'left' | 'right' | 'top' | 'bottom', boolean>>;

/**
 * Pull the moving edges of `r` to the edges of `room` and of `others` that lie within `threshold`. A move
 * (every side) shifts the whole window by the nearest pull on each axis; a resize moves only the edges named.
 */
export function magnet(
  r: Rect,
  others: readonly Rect[],
  room: Rect,
  sides: Sides,
  move: boolean,
  threshold = MAGNET,
): Magnet {
  const xs = [room.x, room.x + room.w, ...others.flatMap((o) => [o.x, o.x + o.w])];
  const ys = [room.y, room.y + room.h, ...others.flatMap((o) => [o.y, o.y + o.h])];
  const pull = (edge: number, targets: number[]): number | null => {
    let best: number | null = null;
    for (const t of targets)
      if (Math.abs(t - edge) <= threshold && (best === null || Math.abs(t - edge) < Math.abs(best - edge)))
        best = t;
    return best;
  };
  const out = { ...r };
  const guides: Guide[] = [];
  const x1 = r.x;
  const x2 = r.x + r.w;
  const y1 = r.y;
  const y2 = r.y + r.h;
  const lx = sides.left ? pull(x1, xs) : null;
  const rx = sides.right ? pull(x2, xs) : null;
  const ty = sides.top ? pull(y1, ys) : null;
  const by = sides.bottom ? pull(y2, ys) : null;
  if (move) {
    // One shift per axis: the nearer of the two edges' pulls.
    type Pull = { d: number; at: number };
    const nearer = (a: Pull | null, b: Pull | null): Pull | null =>
      a && b ? (Math.abs(a.d) <= Math.abs(b.d) ? a : b) : (a ?? b);
    const cx = nearer(
      lx === null ? null : { d: lx - x1, at: lx },
      rx === null ? null : { d: rx - x2, at: rx },
    );
    const cy = nearer(
      ty === null ? null : { d: ty - y1, at: ty },
      by === null ? null : { d: by - y2, at: by },
    );
    if (cx) {
      out.x += cx.d;
      guides.push({ axis: 'x', at: cx.at });
    }
    if (cy) {
      out.y += cy.d;
      guides.push({ axis: 'y', at: cy.at });
    }
    return { rect: out, guides };
  }
  if (lx !== null) {
    out.x = lx;
    out.w = x2 - lx;
    guides.push({ axis: 'x', at: lx });
  }
  if (rx !== null) {
    out.w = rx - out.x;
    guides.push({ axis: 'x', at: rx });
  }
  if (ty !== null) {
    out.y = ty;
    out.h = y2 - ty;
    guides.push({ axis: 'y', at: ty });
  }
  if (by !== null) {
    out.h = by - out.y;
    guides.push({ axis: 'y', at: by });
  }
  return { rect: out, guides };
}
