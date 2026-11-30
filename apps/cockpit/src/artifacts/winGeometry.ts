/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: geometry
 *  Ref      |  docs/artifacts.md (Windows) · DESIGN §13.11 (windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an artifact window can be, as pure functions of
 *           |  the room it floats in: keep a rectangle wholly inside
 *           |  the room and between its minimum and maximum, place
 *           |  one at an edge (a dock), move and resize it by hand or
 *           |  by key, snap it to the room's edges while it is held,
 *           |  and turn a rectangle into fractions of the room and back
 *           |  so a placement survives another window size.
 *  How      |  The room is the main area (`.shell__main`) measured in
 *           |  CSS pixels, origin at its own top left. Nothing here
 *           |  reads the DOM; the host measures and passes it in.
 *           |  Every function returns whole pixels and a rectangle that
 *           |  is inside the room even when the room is smaller than
 *           |  the window's minimum (the room wins: a window is never
 *           |  larger than where it floats, so it can never be lost
 *           |  off an edge).
 *  Note     |  Maximum sizes: a window is at most the room; a dock
 *           |  leaves the conversation at least `KEEP` px (or the whole
 *           |  room goes to the window when there is not that much).
 * ------------------------------------------------------------------
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}
export type DockEdge = 'left' | 'right' | 'bottom';
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type Direction = 'left' | 'right' | 'up' | 'down';

/** The smallest a floating window can be, when the room has that much. */
export const MIN: Size = { w: 320, h: 240 };
/** A dock is never narrower (the sides) or lower (the bottom) than this. */
export const MIN_DOCK: Record<DockEdge, number> = { left: 280, right: 280, bottom: 200 };
/** A dock leaves the conversation this much of the room's width (or height, for the bottom). */
export const KEEP: Size = { w: 360, h: 200 };
/** A window must have this much room to float; under it a window fills the room. */
export const FLOAT_ROOM: Size = { w: 480, h: 360 };
/** How close an edge must come to the room's edge to stick to it (CSS px). */
export const SNAP = 14;
/** How close the pointer must be to the room's edge, held by the head, to offer a dock. */
export const EDGE_ZONE = 20;
/** One key press moves or resizes by this much; with Shift by `BIG`. */
export const STEP = 16;
export const BIG = 64;
/** How far a new window sits from the one before it. */
export const CASCADE = 28;

const round = (n: number) => Math.round(Number.isFinite(n) ? n : 0);
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi));

export const roomOf = (w: number, h: number): Rect => ({ x: 0, y: 0, w: round(w), h: round(h) });

/** Whether the room is big enough for a window to float in it. Under that, a window fills the room. */
export const canFloat = (room: Size): boolean => room.w >= FLOAT_ROOM.w && room.h >= FLOAT_ROOM.h;

/** `r` made to fit the room: between the minimum and the room's size, wholly inside. */
export function clampRect(r: Rect, room: Rect, min: Size = MIN): Rect {
  const w = round(Math.min(room.w, Math.max(min.w, r.w)));
  const h = round(Math.min(room.h, Math.max(min.h, r.h)));
  const x = round(clamp(r.x, room.x, room.x + room.w - w));
  const y = round(clamp(r.y, room.y, room.y + room.h - h));
  return { x, y, w, h };
}

/** The room itself: a maximised window. */
export const fillRect = (room: Rect): Rect => ({ ...room });

/** How much of the room's width (or height) a dock may take, and how little. */
export function dockLimits(edge: DockEdge, room: Size): { min: number; max: number } {
  const total = edge === 'bottom' ? room.h : room.w;
  const keep = edge === 'bottom' ? KEEP.h : KEEP.w;
  const lo = MIN_DOCK[edge];
  return { min: Math.min(lo, total), max: Math.min(total, Math.max(lo, total - keep)) };
}

/** Whether a dock at this edge leaves the conversation its share; if not, the window fills the room instead. */
export const canDock = (edge: DockEdge, room: Size): boolean =>
  (edge === 'bottom' ? room.h : room.w) >= MIN_DOCK[edge] + (edge === 'bottom' ? KEEP.h : KEEP.w);

/** A dock's size made to fit. */
export const dockSize = (edge: DockEdge, want: number, room: Size): number => {
  const l = dockLimits(edge, room);
  return round(clamp(want, l.min, l.max));
};

/** What a dock takes when nothing was chosen: the panel the artifact viewer always was (46% of the width, 380 to 780 px). */
export function defaultDock(edge: DockEdge, room: Size): number {
  const want = edge === 'bottom' ? room.h * 0.42 : clamp(room.w * 0.46, 380, 780);
  return dockSize(edge, want, room);
}

/** A window at one edge of the room, at `size` across (its width for left and right, its height for the bottom). */
export function dockRect(edge: DockEdge, size: number, room: Rect): Rect {
  const s = dockSize(edge, size, room);
  if (edge === 'left') return { x: room.x, y: room.y, w: s, h: room.h };
  if (edge === 'right') return { x: room.x + room.w - s, y: room.y, w: s, h: room.h };
  return { x: room.x, y: room.y + room.h - s, w: room.w, h: s };
}

/** What a dock takes of the room, as the space the conversation gives up. */
export const insetOf = (edge: DockEdge, size: number, room: Rect): number => dockSize(edge, size, room);

/** The size a floating window starts at: most of a half of the room, never under the minimum. */
export function initialSize(room: Size): Size {
  return {
    w: round(clamp(room.w * 0.5, MIN.w, 720)),
    h: round(clamp(room.h * 0.7, MIN.h, 640)),
  };
}

/** Where the next floating window goes: near the room's upper right, stepping down and left from the one before it. */
export function cascade(taken: readonly Rect[], room: Rect, size: Size = initialSize(room)): Rect {
  const n = taken.length;
  const base: Rect = {
    x: room.x + room.w - size.w - 24 - (n % 6) * CASCADE,
    y: room.y + 24 + (n % 6) * CASCADE,
    ...size,
  };
  return clampRect(base, room);
}

/** Move by `dx`, `dy`, kept inside the room. */
export function moveBy(r: Rect, dx: number, dy: number, room: Rect, min: Size = MIN): Rect {
  return clampRect({ ...r, x: r.x + dx, y: r.y + dy }, room, min);
}

/**
 * Resize from a handle: the opposite edges stay where they were. `start` is the rectangle when the hold began and
 * `dx`, `dy` how far the pointer has moved since, so a hold that runs into a limit comes back when the pointer does.
 */
export function resizeFrom(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  room: Rect,
  min: Size = MIN,
): Rect {
  const mw = Math.min(min.w, room.w);
  const mh = Math.min(min.h, room.h);
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes('w')) left = clamp(start.x + dx, room.x, right - mw);
  if (handle.includes('e')) right = clamp(right + dx, left + mw, room.x + room.w);
  if (handle.includes('n')) top = clamp(start.y + dy, room.y, bottom - mh);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + mh, room.y + room.h);
  return { x: round(left), y: round(top), w: round(right - left), h: round(bottom - top) };
}

/** A resize by key: the right and bottom edges move (Alt with the arrows), the window keeps its top left. */
export function resizeByKey(r: Rect, dir: Direction, amount: number, room: Rect, min: Size = MIN): Rect {
  const dx = dir === 'right' ? amount : dir === 'left' ? -amount : 0;
  const dy = dir === 'down' ? amount : dir === 'up' ? -amount : 0;
  return resizeFrom(r, 'se', dx, dy, room, min);
}

/** What a hold by the head offers at this pointer position: a dock at an edge, the whole room at the top, or nothing. */
export type Offer = { kind: 'dock'; edge: DockEdge } | { kind: 'fill' } | null;

export function offerAt(pointer: { x: number; y: number }, room: Rect, zone = EDGE_ZONE): Offer {
  const rx = pointer.x - room.x;
  const ry = pointer.y - room.y;
  if (rx < 0 || ry < 0 || rx > room.w || ry > room.h) return null;
  if (ry <= zone) return { kind: 'fill' };
  if (rx <= zone) return { kind: 'dock', edge: 'left' };
  if (rx >= room.w - zone) return { kind: 'dock', edge: 'right' };
  if (ry >= room.h - zone) return { kind: 'dock', edge: 'bottom' };
  return null;
}

/** The rectangle an offer would take, for the outline drawn while a window is held. */
export function offerRect(
  offer: Offer,
  room: Rect,
  want: Partial<Record<DockEdge, number>> = {},
): Rect | null {
  if (!offer) return null;
  if (offer.kind === 'fill') return fillRect(room);
  return dockRect(offer.edge, want[offer.edge] ?? defaultDock(offer.edge, room), room);
}

/** While a window is moved: its edges stick to the room's edges when they come within `SNAP`. */
export function snapToEdges(r: Rect, room: Rect, threshold = SNAP): Rect {
  let { x, y } = r;
  if (Math.abs(x - room.x) <= threshold) x = room.x;
  else if (Math.abs(x + r.w - (room.x + room.w)) <= threshold) x = room.x + room.w - r.w;
  if (Math.abs(y - room.y) <= threshold) y = room.y;
  else if (Math.abs(y + r.h - (room.y + room.h)) <= threshold) y = room.y + room.h - r.h;
  return { x: round(x), y: round(y), w: r.w, h: r.h };
}

/* ---- keeping a placement across window sizes ------------------------------------------ */

/** A rectangle as fractions of the room (0 to 1). */
export interface Fractions {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function toFractions(r: Rect, room: Rect): Fractions {
  const fw = Math.max(1, room.w);
  const fh = Math.max(1, room.h);
  const f = (n: number, of: number) => Math.round((n / of) * 10_000) / 10_000;
  return { x: f(r.x - room.x, fw), y: f(r.y - room.y, fh), w: f(r.w, fw), h: f(r.h, fh) };
}

export function fromFractions(f: Fractions, room: Rect): Rect {
  return clampRect(
    {
      x: room.x + f.x * room.w,
      y: room.y + f.y * room.h,
      w: f.w * room.w,
      h: f.h * room.h,
    },
    room,
  );
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Fractions read from storage: only a rectangle that is on the room and big enough to be a window comes back. */
export function readFractions(v: unknown): Fractions | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!num(o.x) || !num(o.y) || !num(o.w) || !num(o.h)) return null;
  if (o.w < 0.15 || o.h < 0.15 || o.w > 1 || o.h > 1) return null;
  if (o.x < 0 || o.y < 0 || o.x + o.w > 1.0001 || o.y + o.h > 1.0001) return null;
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}
