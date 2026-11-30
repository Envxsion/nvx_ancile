/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: callouts that do not overlap
 *  Ref      |  roadmap DI1, GU1 (CMP1c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A shape with a `tag` gets a label at the side of the
 *           |  drawing and a leader line to the part. The model names
 *           |  the part; it does not place the words.
 *  How      |  Each tag goes to the side its part is on, the labels of
 *           |  a side are sorted by height and pushed apart by a line
 *           |  and a bit (a collision pass that shifts the run up if it
 *           |  reaches the bottom), and each leader runs from the part
 *           |  to its label in two straight pieces. The same maths
 *           |  sizes the gutters the view leaves free for the labels.
 *  Note     |  Pure: numbers and strings in, numbers and strings out.
 * ------------------------------------------------------------------
 */

import { isPlate, plateAnchor, solidAnchor } from './compose-sketch-3d';
import { isObj, isSolid, r2, SKETCH_LIMITS, type SketchShape, type SketchView } from './compose-sketch-spec';

/** A callout's text size in canvas units, and the pad kept round the drawing. */
export const TAG = { size: 13, pad: 6, gap: 17, lead: 14 } as const;

/** What a label will measure: a canvas unit is about 0.58 of the size for each character. */
export const tagWidth = (text: string): number => Math.ceil(text.length * TAG.size * 0.58) + 2;

export interface TagEntry {
  /** The shape's place in the sketch, as the Cockpit finds it again. */
  key: string;
  text: string;
  ax: number;
  ay: number;
  /** The x its side is judged against: the middle of the solids for a solid, the middle of the canvas for a flat shape. */
  mid: number;
}
export interface TagLayout {
  key: string;
  text: string;
  side: 'left' | 'right';
  /** Where the words start (left) or end (right), and the line they sit on. */
  tx: number;
  ty: number;
  /** The leader: the part, a bend, the label. */
  leader: [number, number][];
  /** The point on the part the leader ends in. */
  at: [number, number];
}

type Pt = [number, number];
const nums = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];

/** The point a callout on a flat shape points to, in the shape's own units. Undefined for a shape with no place. */
export function flatAnchor(s: SketchShape): Pt | undefined {
  const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : undefined);
  switch (s.type) {
    case 'rect':
      return [(n('x') ?? 0) + (n('w') ?? 0) / 2, (n('y') ?? 0) + (n('h') ?? 0) / 2];
    case 'circle':
    case 'ellipse':
      return [n('cx') ?? 0, n('cy') ?? 0];
    case 'line':
      return [((n('x1') ?? 0) + (n('x2') ?? 0)) / 2, ((n('y1') ?? 0) + (n('y2') ?? 0)) / 2];
    case 'text':
      return [n('x') ?? 0, (n('y') ?? 0) - 4];
    case 'poly': {
      const p = Array.isArray(s.points) ? (s.points as Pt[]) : [];
      if (!p.length) return undefined;
      return [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];
    }
    case 'path': {
      const ns = nums(
        String(s.d ?? '')
          .match(/-?\d+(?:\.\d+)?/g)
          ?.map(Number),
      );
      const xs = ns.filter((_, i) => i % 2 === 0);
      const ys = ns.filter((_, i) => i % 2 === 1);
      if (!xs.length || !ys.length) return undefined;
      return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    }
    default:
      return undefined;
  }
}

/**
 * The tagged shapes of a sketch, each with the point its callout points to. A solid points from its place at `view`
 * and is judged against `sceneMid`; a flat shape points from where it is and is judged against `flatMid`.
 */
export function tagEntries(
  shapes: SketchShape[],
  view: SketchView | undefined,
  sceneMid: number,
  flatMid: number,
): TagEntry[] {
  const out: TagEntry[] = [];
  shapes.forEach((s, i) => {
    if (!isObj(s) || typeof s.tag !== 'string' || !s.tag) return;
    const solid = isSolid(s) && view !== undefined;
    let a = solid ? solidAnchor(s, view as SketchView) : flatAnchor(s);
    // A callout on a board points to its edge on the side it goes to, not to the middle where parts stand.
    if (solid && a && isPlate(s)) a = plateAnchor(s, view as SketchView, a[0] < sceneMid ? 'left' : 'right');
    if (a) out.push({ key: String(i), text: s.tag, ax: a[0], ay: a[1], mid: solid ? sceneMid : flatMid });
  });
  return out.slice(0, SKETCH_LIMITS.tags);
}

/** Which side each tag goes to: the side of the middle of the drawing its part is on. */
export const sideOf = (ax: number, middle: number): 'left' | 'right' => (ax < middle ? 'left' : 'right');

/** The width the labels of each side need, leader room included: what the view keeps free on that side. */
export function gutters(entries: TagEntry[], w: number): { l: number; r: number } {
  let l = 0;
  let r = 0;
  for (const e of entries) {
    const need = tagWidth(e.text) + TAG.pad + TAG.lead + 8;
    if (sideOf(e.ax, e.mid) === 'left') l = Math.max(l, need);
    else r = Math.max(r, need);
  }
  const cap = Math.round(w * 0.34);
  return { l: Math.min(l, cap), r: Math.min(r, cap) };
}

/** Push labels apart by `gap`, keeping each as near its part as it can and all inside [lo, hi]. */
function spread(want: number[], lo: number, hi: number, gap: number): number[] {
  const order = want.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ys = order.map(([y]) => Math.min(hi, Math.max(lo, y)));
  for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i] as number, (ys[i - 1] as number) + gap);
  // A run that reached the bottom moves back up, label by label.
  for (let i = ys.length - 1; i >= 0; i--) {
    const cap = i === ys.length - 1 ? hi : (ys[i + 1] as number) - gap;
    ys[i] = Math.min(ys[i] as number, cap);
  }
  // …and if that pushed the top past the edge, the run is squeezed (gap shrinks) rather than overlapped.
  const first = ys[0] as number;
  if (first < lo) {
    const room = (hi - lo) / Math.max(1, ys.length - 1);
    return restore(
      order,
      ys.map((_, i) => lo + i * Math.min(gap, room)),
    );
  }
  return restore(order, ys);
}
function restore(order: (readonly [number, number])[], ys: number[]): number[] {
  const out = new Array<number>(ys.length).fill(0);
  order.forEach(([, i], k) => {
    out[i] = r2(ys[k] as number);
  });
  return out;
}

/** The labels and leaders of a sketch's tags, none on another. */
export function layoutTags(entries: TagEntry[], c: { w: number; h: number }): TagLayout[] {
  const out: TagLayout[] = [];
  for (const side of ['left', 'right'] as const) {
    const mine = entries.filter((e) => sideOf(e.ax, e.mid) === side);
    if (!mine.length) continue;
    const ys = spread(
      mine.map((e) => e.ay),
      TAG.pad + TAG.size,
      c.h - TAG.pad - 2,
      TAG.gap,
    );
    mine.forEach((e, i) => {
      const ty = ys[i] as number;
      const width = tagWidth(e.text);
      const tx = side === 'left' ? TAG.pad : c.w - TAG.pad;
      // The leader starts a little past the words, bends toward the part, then meets it.
      const startX = side === 'left' ? tx + width + 4 : tx - width - 4;
      const bendX = side === 'left' ? startX + TAG.lead : startX - TAG.lead;
      const near = side === 'left' ? e.ax <= bendX : e.ax >= bendX;
      const lead: [number, number][] = near
        ? [
            [startX, r2(ty - TAG.size * 0.32)],
            [r2(e.ax), r2(e.ay)],
          ]
        : [
            [startX, r2(ty - TAG.size * 0.32)],
            [r2(bendX), r2(ty - TAG.size * 0.32)],
            [r2(e.ax), r2(e.ay)],
          ];
      out.push({ key: e.key, text: e.text, side, tx, ty, leader: lead, at: [r2(e.ax), r2(e.ay)] });
    });
  }
  return out;
}
