/**
 * Artifact windows: the geometry. Where a window can be in a room: kept wholly inside it and between its minimum
 * and the room's size, docked at an edge at a size that leaves the conversation its share, moved and sized by hand
 * or key, snapped, offered a dock at an edge, and a placement kept as fractions that come back on another room.
 */
import { describe, expect, it } from 'vitest';
import {
  BIG,
  canDock,
  canFloat,
  cascade,
  clampRect,
  defaultDock,
  dockLimits,
  dockRect,
  dockSize,
  fromFractions,
  KEEP,
  MIN,
  moveBy,
  offerAt,
  offerRect,
  readFractions,
  resizeByKey,
  resizeFrom,
  roomOf,
  STEP,
  snapToEdges,
  toFractions,
} from '../src/artifacts/winGeometry';

const room = roomOf(1000, 700);
const inside = (r: { x: number; y: number; w: number; h: number }, of = room) =>
  r.x >= of.x && r.y >= of.y && r.x + r.w <= of.x + of.w && r.y + r.h <= of.y + of.h;

describe('a window is kept inside its room', () => {
  it('pulls a rectangle that is off every edge back in, and never past the minimum or the room', () => {
    expect(inside(clampRect({ x: -500, y: -500, w: 400, h: 300 }, room))).toBe(true);
    expect(inside(clampRect({ x: 5000, y: 5000, w: 400, h: 300 }, room))).toBe(true);
    const big = clampRect({ x: 0, y: 0, w: 9000, h: 9000 }, room);
    expect([big.w, big.h]).toEqual([1000, 700]);
    const tiny = clampRect({ x: 10, y: 10, w: 5, h: 5 }, room);
    expect([tiny.w, tiny.h]).toEqual([MIN.w, MIN.h]);
  });

  it('lets the room win when the room is smaller than the minimum: the window fills it, never overhangs', () => {
    const small = roomOf(300, 200);
    const r = clampRect({ x: 40, y: 40, w: 600, h: 600 }, small);
    expect(r).toEqual({ x: 0, y: 0, w: 300, h: 200 });
  });

  it('survives a zero or NaN rectangle', () => {
    const r = clampRect({ x: Number.NaN, y: Number.NaN, w: 0, h: 0 }, room);
    expect(Number.isFinite(r.x + r.y + r.w + r.h)).toBe(true);
    expect(inside(r)).toBe(true);
  });

  it('floats only in a room with room to float in', () => {
    expect(canFloat({ w: 1000, h: 700 })).toBe(true);
    expect(canFloat({ w: 400, h: 700 })).toBe(false);
    expect(canFloat({ w: 1000, h: 300 })).toBe(false);
  });
});

describe('a dock', () => {
  it('leaves the conversation its share and keeps a window readable', () => {
    const l = dockLimits('right', room);
    expect(l.max).toBe(room.w - KEEP.w);
    expect(dockSize('right', 9999, room)).toBe(l.max);
    expect(dockSize('right', 10, room)).toBe(l.min);
  });

  it('is not offered where it would leave the conversation too little', () => {
    expect(canDock('right', { w: 1000, h: 700 })).toBe(true);
    expect(canDock('right', { w: 600, h: 700 })).toBe(false);
    expect(canDock('bottom', { w: 1000, h: 380 })).toBe(false);
  });

  it('is the old panel by default: 46% of the width, 380 to 780 px', () => {
    expect(defaultDock('right', roomOf(1140, 800))).toBe(524);
    expect(defaultDock('right', roomOf(3180, 1000))).toBe(780);
    expect(defaultDock('right', roomOf(800, 800))).toBe(380);
  });

  it('sits against its edge, full height at the sides and full width at the bottom', () => {
    expect(dockRect('right', 400, room)).toEqual({ x: 600, y: 0, w: 400, h: 700 });
    expect(dockRect('left', 400, room)).toEqual({ x: 0, y: 0, w: 400, h: 700 });
    expect(dockRect('bottom', 300, room)).toEqual({ x: 0, y: 400, w: 1000, h: 300 });
  });
});

describe('moving and sizing', () => {
  const win = { x: 100, y: 100, w: 400, h: 300 };

  it('moves by a distance and stops at the room', () => {
    expect(moveBy(win, 50, -20, room)).toEqual({ x: 150, y: 80, w: 400, h: 300 });
    expect(moveBy(win, 10_000, 10_000, room)).toEqual({ x: 600, y: 400, w: 400, h: 300 });
    expect(moveBy(win, -10_000, -10_000, room)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });

  it('sizes from a corner with the opposite corner fixed, and comes back when the pointer does', () => {
    const grown = resizeFrom(win, 'se', 80, 60, room);
    expect(grown).toEqual({ x: 100, y: 100, w: 480, h: 360 });
    // A hold that ran into a limit and came back is where the pointer says, not where the limit left it.
    expect(resizeFrom(win, 'se', 5000, 5000, room)).toEqual({ x: 100, y: 100, w: 900, h: 600 });
    expect(resizeFrom(win, 'se', 20, 20, room)).toEqual({ x: 100, y: 100, w: 420, h: 320 });
    const nw = resizeFrom(win, 'nw', -50, -40, room);
    expect(nw).toEqual({ x: 50, y: 60, w: 450, h: 340 });
  });

  it('never shrinks under the minimum or grows past the room', () => {
    const squeezed = resizeFrom(win, 'e', -5000, 0, room);
    expect(squeezed.w).toBe(MIN.w);
    const pulled = resizeFrom(win, 'w', -5000, 0, room);
    expect(pulled.x).toBe(0);
    expect(inside(pulled)).toBe(true);
  });

  it('sizes by key from the bottom right, in steps', () => {
    expect(resizeByKey(win, 'right', STEP, room).w).toBe(416);
    expect(resizeByKey(win, 'down', BIG, room).h).toBe(364);
    expect(resizeByKey(win, 'left', 5000, room).w).toBe(MIN.w);
  });
});

describe('holding a window at an edge', () => {
  it('offers a dock at the left, right and bottom, and the whole room at the top', () => {
    expect(offerAt({ x: 4, y: 300 }, room)).toEqual({ kind: 'dock', edge: 'left' });
    expect(offerAt({ x: 996, y: 300 }, room)).toEqual({ kind: 'dock', edge: 'right' });
    expect(offerAt({ x: 500, y: 698 }, room)).toEqual({ kind: 'dock', edge: 'bottom' });
    expect(offerAt({ x: 500, y: 3 }, room)).toEqual({ kind: 'fill' });
    expect(offerAt({ x: 500, y: 300 }, room)).toBeNull();
    expect(offerAt({ x: -40, y: 300 }, room)).toBeNull();
  });

  it('says where the window would land', () => {
    expect(offerRect({ kind: 'fill' }, room)).toEqual(room);
    expect(offerRect({ kind: 'dock', edge: 'right' }, room, { right: 300 })).toEqual({
      x: 700,
      y: 0,
      w: 300,
      h: 700,
    });
    expect(offerRect(null, room)).toBeNull();
  });

  it('sticks to an edge it comes close to while it moves', () => {
    expect(snapToEdges({ x: 9, y: 200, w: 300, h: 300 }, room)).toEqual({ x: 0, y: 200, w: 300, h: 300 });
    expect(snapToEdges({ x: 693, y: 396, w: 300, h: 300 }, room)).toEqual({ x: 700, y: 400, w: 300, h: 300 });
    expect(snapToEdges({ x: 100, y: 100, w: 300, h: 300 }, room)).toEqual({ x: 100, y: 100, w: 300, h: 300 });
  });
});

describe('a new floating window', () => {
  it('steps down and left from the one before it, always inside the room', () => {
    const first = cascade([], room);
    const second = cascade([first], room);
    expect(second.x).toBeLessThan(first.x);
    expect(second.y).toBeGreaterThan(first.y);
    expect(inside(first)).toBe(true);
    expect(inside(second)).toBe(true);
  });
});

describe('a placement kept across window sizes', () => {
  it('comes back on another room in the same place and shape, inside it', () => {
    const r = { x: 200, y: 100, w: 500, h: 350 };
    const f = toFractions(r, room);
    const again = fromFractions(f, roomOf(2000, 1400));
    expect(again).toEqual({ x: 400, y: 200, w: 1000, h: 700 });
    const smaller = fromFractions(f, roomOf(800, 600));
    expect(inside(smaller, roomOf(800, 600))).toBe(true);
  });

  it('is never trusted from storage: off the room, too small, or not numbers are dropped', () => {
    expect(readFractions({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
    expect(readFractions({ x: 0.8, y: 0.1, w: 0.5, h: 0.5 })).toBeNull();
    expect(readFractions({ x: -0.2, y: 0.1, w: 0.5, h: 0.5 })).toBeNull();
    expect(readFractions({ x: 0.1, y: 0.1, w: 0.02, h: 0.5 })).toBeNull();
    expect(readFractions({ x: '0.1', y: 0.1, w: 0.5, h: 0.5 })).toBeNull();
    expect(readFractions({ x: Number.NaN, y: 0, w: 0.5, h: 0.5 })).toBeNull();
    expect(readFractions(null)).toBeNull();
    expect(readFractions('x')).toBeNull();
  });
});
