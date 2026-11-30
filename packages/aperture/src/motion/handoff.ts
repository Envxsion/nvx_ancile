/**
 * ------------------------------------------------------------------
 *  Title    |  The hand-off path
 *  Ref      |  D11, DX4 (Hand off) · DX1 §09, §15 · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The line work travels along when it passes from one
 *           |  tile to another: a trace by Day, a beacon by Night. It
 *           |  leaves from the side facing its target and never
 *           |  crosses its own tile, the target, or any other tile.
 *  How      |  handoffPath() is pure. The side: a target on the left
 *           |  is left, one on the right is right, one above or below
 *           |  is top or bottom; when it is both (diagonal), the wider
 *           |  gap decides. It leaves that side square, a short stub
 *           |  of `clearance`, and enters the target's facing side the
 *           |  same way. Between the stubs it is routed on a grid of
 *           |  the tiles' edges (each pushed out by the clearance) and
 *           |  the channels between them, the shortest way with the
 *           |  fewest turns, then each corner is rounded into a curve
 *           |  that stays clear of the tiles. A straight run is bowed
 *           |  into a shallow arc where there is room.
 *  Note     |  Boxes are in one coordinate space (screen px). With no
 *           |  way round (the target walled in), the path is straight
 *           |  and `routed` is false, so the caller can show the
 *           |  hand-off on the receiving tile alone.
 * ------------------------------------------------------------------
 */

import type { Box } from './morph';

export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface Point {
  x: number;
  y: number;
}

export interface HandoffPath {
  /** SVG path data: lines and quadratic curves. */
  d: string;
  /** The routed corners, from the exit point to the entry point. */
  points: readonly Point[];
  /** The side it leaves from and the side of the target it enters. */
  from: Side;
  to: Side;
  /** Its length in px (the curves measured as drawn). */
  length: number;
  /** False when no way round was found and the path is a straight line. */
  routed: boolean;
  /** The point `t` of the way along it (0 to 1): where the beacon is. */
  at(t: number): Point;
}

export interface HandoffOptions {
  /** How far the path keeps from every tile, in px. */
  clearance?: number;
  /** The largest corner radius, in px. */
  radius?: number;
}

const NORMAL: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};
const OPPOSITE: Record<Side, Side> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

const right = (b: Box) => b.left + b.width;
const bottom = (b: Box) => b.top + b.height;
const cx = (b: Box) => b.left + b.width / 2;
const cy = (b: Box) => b.top + b.height / 2;
const clamp = (v: number, lo: number, hi: number) =>
  lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));

/** The side of `from` that faces `to`: left, right, top or bottom. */
export function facingSide(from: Box, to: Box): Side {
  const gapX =
    to.left >= right(from) ? to.left - right(from) : from.left >= right(to) ? from.left - right(to) : -1;
  const gapY =
    to.top >= bottom(from) ? to.top - bottom(from) : from.top >= bottom(to) ? from.top - bottom(to) : -1;
  const horizontal =
    gapX >= 0 && gapY >= 0
      ? gapX >= gapY
      : gapX >= 0
        ? true
        : gapY >= 0
          ? false
          : Math.abs(cx(to) - cx(from)) >= Math.abs(cy(to) - cy(from));
  if (horizontal) return cx(to) >= cx(from) ? 'right' : 'left';
  return cy(to) >= cy(from) ? 'bottom' : 'top';
}

/** Where on a side a path leaves or arrives: as close to `toward` as the side allows, clear of its corners. */
function portOn(b: Box, side: Side, toward: number, inset: number): Point {
  if (side === 'left' || side === 'right') {
    const y = clamp(toward, b.top + Math.min(inset, b.height / 2), bottom(b) - Math.min(inset, b.height / 2));
    return { x: side === 'left' ? b.left : right(b), y };
  }
  const x = clamp(toward, b.left + Math.min(inset, b.width / 2), right(b) - Math.min(inset, b.width / 2));
  return { x, y: side === 'top' ? b.top : bottom(b) };
}

/** Is the point strictly inside the box grown by `pad`? */
const inside = (p: Point, b: Box, pad: number) =>
  p.x > b.left - pad && p.x < right(b) + pad && p.y > b.top - pad && p.y < bottom(b) + pad;

/** Does the axis-aligned segment pass through the box grown by `pad` (its inside, not its edge)? */
function segmentHits(a: Point, c: Point, b: Box, pad: number): boolean {
  const x1 = Math.min(a.x, c.x);
  const x2 = Math.max(a.x, c.x);
  const y1 = Math.min(a.y, c.y);
  const y2 = Math.max(a.y, c.y);
  return x1 < right(b) + pad && x2 > b.left - pad && y1 < bottom(b) + pad && y2 > b.top - pad;
}

const uniqSorted = (v: number[]) =>
  [...new Set(v.map((n) => Math.round(n * 100) / 100))].sort((p, q) => p - q);

/** A small binary heap of states by cost (two parallel arrays). */
class Heap {
  private cost: number[] = [];
  private st: number[] = [];
  get size() {
    return this.cost.length;
  }
  private swap(i: number, j: number) {
    const c = this.cost;
    const s = this.st;
    [c[i], c[j]] = [c[j] as number, c[i] as number];
    [s[i], s[j]] = [s[j] as number, s[i] as number];
  }
  private c(i: number) {
    return this.cost[i] as number;
  }
  push(cost: number, state: number) {
    this.cost.push(cost);
    this.st.push(state);
    let i = this.cost.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.c(p) <= this.c(i)) break;
      this.swap(p, i);
      i = p;
    }
  }
  /** The cheapest state and its cost; call only while size > 0. */
  pop(): { cost: number; state: number } {
    const top = { cost: this.c(0), state: this.st[0] as number };
    const lastC = this.cost.pop() as number;
    const lastS = this.st.pop() as number;
    if (this.cost.length) {
      this.cost[0] = lastC;
      this.st[0] = lastS;
      let i = 0;
      const n = this.cost.length;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < n && this.c(l) < this.c(m)) m = l;
        if (r < n && this.c(r) < this.c(m)) m = r;
        if (m === i) break;
        this.swap(m, i);
        i = m;
      }
    }
    return top;
  }
}

const DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const dirIndex = (d: Point) => DIRS.findIndex((q) => q.x === d.x && q.y === d.y);
const dirAt = (i: number): Point => DIRS[i] as Point;
/** An element known to be there (noUncheckedIndexedAccess). */
const nth = <T>(a: ArrayLike<T>, i: number): T => a[i] as T;

/**
 * The shortest way with the fewest turns from `s` (leaving along `d0`) to `e` (arriving along `d1`), on the
 * grid of `xs` and `ys`, never through the boxes grown by `pad`. Null when there is no way.
 */
function route(
  s: Point,
  e: Point,
  d0: Point,
  d1: Point,
  xs: number[],
  ys: number[],
  boxes: readonly Box[],
  pad: number,
  bend: number,
): Point[] | null {
  const W = xs.length;
  const H = ys.length;
  const ix = (x: number) => xs.indexOf(Math.round(x * 100) / 100);
  const iy = (y: number) => ys.indexOf(Math.round(y * 100) / 100);
  const si = ix(s.x);
  const sj = iy(s.y);
  const ei = ix(e.x);
  const ej = iy(e.y);
  if (si < 0 || sj < 0 || ei < 0 || ej < 0) return null;
  // Which grid points and which steps between neighbours are clear, worked out once.
  const free = new Uint8Array(W * H);
  const east = new Uint8Array(W * H);
  const south = new Uint8Array(W * H);
  for (let i = 0; i < W; i++)
    for (let j = 0; j < H; j++) {
      const p = { x: nth(xs, i), y: nth(ys, j) };
      free[j * W + i] = boxes.some((b) => inside(p, b, pad)) ? 0 : 1;
      if (i + 1 < W) {
        const q = { x: nth(xs, i + 1), y: p.y };
        east[j * W + i] = boxes.some((b) => segmentHits(p, q, b, pad)) ? 0 : 1;
      }
      if (j + 1 < H) {
        const q = { x: p.x, y: nth(ys, j + 1) };
        south[j * W + i] = boxes.some((b) => segmentHits(p, q, b, pad)) ? 0 : 1;
      }
    }
  const stepClear = (i: number, j: number, ni: number, nj: number) =>
    ni !== i ? east[j * W + Math.min(i, ni)] === 1 : south[Math.min(j, nj) * W + i] === 1;
  const state = (i: number, j: number, d: number) => (j * W + i) * 4 + d;
  const best = new Float64Array(W * H * 4).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(W * H * 4).fill(-1);
  const heap = new Heap();
  const start = state(si, sj, dirIndex(d0));
  best[start] = 0;
  heap.push(0, start);
  const goalDir = dirIndex(d1);
  let goal = -1;
  while (heap.size) {
    const { cost, state: st } = heap.pop();
    if (cost > nth(best, st)) continue;
    const d = st % 4;
    const cell = (st - d) / 4;
    const i = cell % W;
    const j = (cell - i) / W;
    if (i === ei && j === ej) {
      if (d === goalDir) {
        goal = st;
        break;
      }
    }
    for (let nd = 0; nd < 4; nd++) {
      const dir = dirAt(nd);
      // Never straight back the way it came.
      if (dir.x === -dirAt(d).x && dir.y === -dirAt(d).y) continue;
      const ni = i + dir.x;
      const nj = j + dir.y;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H || !free[nj * W + ni] || !stepClear(i, j, ni, nj)) continue;
      const step =
        Math.abs(nth(xs, ni) - nth(xs, i)) + Math.abs(nth(ys, nj) - nth(ys, j)) + (nd === d ? 0 : bend);
      const ns = state(ni, nj, nd);
      if (cost + step < nth(best, ns)) {
        best[ns] = cost + step;
        prev[ns] = st;
        heap.push(cost + step, ns);
      }
    }
    // Arriving at the goal facing another way can still turn there, for the price of a bend.
    if (i === ei && j === ej && d !== goalDir) {
      const ns = state(i, j, goalDir);
      if (cost + bend < nth(best, ns)) {
        best[ns] = cost + bend;
        prev[ns] = st;
        heap.push(cost + bend, ns);
      }
    }
  }
  if (goal < 0) return null;
  const cells: Point[] = [];
  for (let st = goal; st >= 0; st = nth(prev, st)) {
    const cell = (st - (st % 4)) / 4;
    const i = cell % W;
    const j = (cell - i) / W;
    const p = { x: nth(xs, i), y: nth(ys, j) };
    const last = cells[cells.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) cells.push(p);
  }
  return cells.reverse();
}

/** Drop points that sit on a straight line between their neighbours. */
function simplify(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const n = out.length;
    const b = out[n - 1];
    if (b && b.x === p.x && b.y === p.y) continue;
    const a = out[n - 2];
    if (a && b) {
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) {
        out[n - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const quad = (a: Point, c: Point, b: Point, t: number): Point => lerp(lerp(a, c, t), lerp(c, b, t), t);
const fmt = (n: number) => String(Math.round(n * 100) / 100);

interface Piece {
  kind: 'L' | 'Q';
  to: Point;
  c?: Point;
}

/** Flatten pieces into points for measuring, the beacon, and the clearance check. */
function flatten(start: Point, pieces: Piece[]): Point[] {
  const out = [start];
  let at = start;
  for (const p of pieces) {
    if (p.kind === 'L') out.push(p.to);
    else for (let k = 1; k <= 8; k++) out.push(quad(at, p.c as Point, p.to, k / 8));
    at = p.to;
  }
  return out;
}

const clearOf = (pts: Point[], boxes: readonly Box[], pad: number) =>
  pts.every((p) => !boxes.some((b) => inside(p, b, pad)));

/** The path work travels along from one tile to another. See the header for the rules. */
export function handoffPath(
  from: Box,
  to: Box,
  obstacles: readonly Box[] = [],
  opts: HandoffOptions = {},
): HandoffPath {
  const c = Math.max(2, opts.clearance ?? 12);
  const maxR = Math.max(0, opts.radius ?? c * 2);
  const side = facingSide(from, to);
  const enter = OPPOSITE[side];
  const horizontal = side === 'left' || side === 'right';
  // Both ends aim at the overlap of the two sides when there is one, so aligned tiles get a straight line.
  const lo = horizontal ? Math.max(from.top, to.top) : Math.max(from.left, to.left);
  const hi = horizontal ? Math.min(bottom(from), bottom(to)) : Math.min(right(from), right(to));
  const aim0 = hi - lo >= 2 * c ? (lo + hi) / 2 : horizontal ? cy(to) : cx(to);
  const aim1 = hi - lo >= 2 * c ? (lo + hi) / 2 : horizontal ? cy(from) : cx(from);
  const p0 = portOn(from, side, aim0, c);
  const p1 = portOn(to, enter, aim1, c);
  const n0 = NORMAL[side];
  const n1 = NORMAL[enter];
  const s0 = { x: p0.x + n0.x * c, y: p0.y + n0.y * c };
  const s1 = { x: p1.x + n1.x * c, y: p1.y + n1.y * c };
  const boxes = [from, to, ...obstacles.filter((b) => b.width > 0 && b.height > 0)];
  const pad = c - 0.5;

  const xs = [s0.x, s1.x];
  const ys = [s0.y, s1.y];
  for (const b of boxes) {
    xs.push(b.left - c, right(b) + c);
    ys.push(b.top - c, bottom(b) + c);
  }
  const gx = uniqSorted(xs);
  const gy = uniqSorted(ys);
  // The middle of each channel between two lines, so a path runs down the centre of a gap between tiles.
  const mids = (v: number[]) => uniqSorted([...v, ...v.slice(1).map((n, i) => (n + nth(v, i)) / 2)]);
  const grid = route(s0, s1, n0, { x: -n1.x, y: -n1.y }, mids(gx), mids(gy), boxes, pad, c * 3);

  const routed = !!grid;
  const corners = simplify(grid ? [p0, ...grid, p1] : [p0, p1]);

  // Round each corner into a curve that stays clear of the tiles.
  const pieces: Piece[] = [];
  for (let k = 1; k < corners.length - 1; k++) {
    const a = nth(corners, k - 1);
    const v = nth(corners, k);
    const b = nth(corners, k + 1);
    let r = Math.min(maxR, dist(a, v) / 2, dist(v, b) / 2);
    const make = (rr: number) => {
      const into = lerp(v, a, rr / Math.max(dist(a, v), 1e-9));
      const out = lerp(v, b, rr / Math.max(dist(v, b), 1e-9));
      return { into, out };
    };
    let m = make(r);
    if (!clearOf(flatten(m.into, [{ kind: 'Q', c: v, to: m.out }]), boxes, c * 0.25)) {
      r = Math.min(r, c);
      m = make(r);
    }
    pieces.push({ kind: 'L', to: m.into }, { kind: 'Q', c: v, to: m.out });
  }
  pieces.push({ kind: 'L', to: nth(corners, corners.length - 1) });

  // A straight run is bowed into a shallow arc, to whichever side is clear.
  let shape = pieces;
  if (corners.length === 2) {
    const a = nth(corners, 0);
    const b = nth(corners, 1);
    const len = dist(a, b);
    const bow = Math.min(len * 0.15, c * 3);
    const mid = lerp(a, b, 0.5);
    const nx = -(b.y - a.y) / Math.max(len, 1e-9);
    const ny = (b.x - a.x) / Math.max(len, 1e-9);
    for (const sgn of [-1, 1]) {
      const ctl = { x: mid.x + nx * bow * 2 * sgn, y: mid.y + ny * bow * 2 * sgn };
      const curve: Piece[] = [{ kind: 'Q', c: ctl, to: b }];
      const pts = flatten(a, curve).slice(1, -1);
      if (bow > 1 && clearOf(pts, boxes, 0.5)) {
        shape = curve;
        break;
      }
    }
  }

  const start = nth(corners, 0);
  const d = [`M${fmt(start.x)},${fmt(start.y)}`]
    .concat(
      shape.map((p) =>
        p.kind === 'L'
          ? `L${fmt(p.to.x)},${fmt(p.to.y)}`
          : `Q${fmt((p.c as Point).x)},${fmt((p.c as Point).y)} ${fmt(p.to.x)},${fmt(p.to.y)}`,
      ),
    )
    .join(' ');
  const flat = flatten(start, shape);
  const acc = [0];
  for (let k = 1; k < flat.length; k++) acc.push(nth(acc, k - 1) + dist(nth(flat, k - 1), nth(flat, k)));
  const length = nth(acc, acc.length - 1);
  const atT = (t: number): Point => {
    const want = Math.min(1, Math.max(0, t)) * length;
    let k = 1;
    while (k < acc.length - 1 && nth(acc, k) < want) k++;
    if (flat.length < 2) return nth(flat, 0);
    const seg = nth(acc, k) - nth(acc, k - 1);
    return lerp(nth(flat, k - 1), nth(flat, k), seg > 0 ? (want - nth(acc, k - 1)) / seg : 0);
  };
  return { d, points: corners, from: side, to: enter, length, routed, at: atT };
}
