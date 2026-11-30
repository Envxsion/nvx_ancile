/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: repeat and the transform group
 *  Ref      |  roadmap DI1, GU1 (CMP1c) · a row of 40 pins is one part written once
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Two ways to write a part once. `repeat` lays out count
 *           |  copies, each moved on by (dx, dy, dz), with {n} in a
 *           |  word standing for the copy's number. `g` draws its
 *           |  shapes moved, scaled and turned as one.
 *  How      |  `expandRepeat` gives each copy's raw shapes: a solid is
 *           |  moved in its own units (x, y, z), a flat shape is wrapped
 *           |  in a `g` that moves it, so the checker cleans every copy
 *           |  as it cleans a shape written by hand. `groupFields`
 *           |  checks a `g`'s own numbers.
 *  Note     |  The count is held (SKETCH_LIMITS.repeat) and the whole
 *           |  sketch is held to SKETCH_LIMITS.shapes once the copies
 *           |  are laid out.
 * ------------------------------------------------------------------
 */

import { arr, type Canvas, isObj, isSolid, num, type Raw, r2, SKETCH_LIMITS } from './compose-sketch-spec';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** {n} is the copy's number (from, then by more each time); {i} counts from 0. Only the words of a shape change. */
function numbered(shape: Raw, n: number, i: number): Raw {
  const sub = (v: unknown): unknown =>
    typeof v === 'string' ? v.replace(/\{n\}/g, String(n)).replace(/\{i\}/g, String(i)) : v;
  const out: Raw = { ...shape };
  for (const k of ['text', 'label', 'tag', 'group', 'content', 'name', 'title'])
    if (k in out) out[k] = sub(out[k]);
  if (Array.isArray(out.shapes)) out.shapes = out.shapes.map((s) => (isObj(s) ? numbered(s, n, i) : s));
  return out;
}

/** What is inside a repeat, under the names models use for it. */
const insideOf = (raw: Raw): unknown[] =>
  arr(raw.shapes ?? raw.children ?? raw.of ?? raw.items ?? raw.shape ?? raw.parts);

/**
 * The copies of a repeat, each a list of raw shapes ready to be cleaned. Solids are moved in their own units; flat
 * shapes are wrapped in a `g` that moves them (the first copy needs no wrapper).
 */
export function expandRepeat(
  raw: Raw,
  at: string,
  c: Canvas,
): { ok: true; copies: Raw[][] } | { ok: false; why: string } {
  const count = num(raw.count ?? raw.times ?? raw.n);
  const max = SKETCH_LIMITS.repeat;
  if (count === undefined || count < 1 || !Number.isInteger(count))
    return { ok: false, why: `${at} (repeat) needs a count, a whole number from 1 to ${max}` };
  if (count > max)
    return { ok: false, why: `${at} (repeat) is at most ${max} copies and this asks for ${count}` };
  const inside = insideOf(raw).filter(isObj);
  if (!inside.length)
    return { ok: false, why: `${at} (repeat) needs shapes to repeat: "shapes": [{"type":"box", ...}]` };
  const [dx, dy, dz] = [
    num(raw.dx ?? raw.stepX) ?? 0,
    num(raw.dy ?? raw.stepY) ?? 0,
    num(raw.dz ?? raw.stepZ) ?? 0,
  ];
  const from = num(raw.from ?? raw.start) ?? 1;
  const by = num(raw.by ?? raw.stepN) ?? 1;
  const copies: Raw[][] = [];
  for (let i = 0; i < count; i++) {
    const solids: Raw[] = [];
    const flat: Raw[] = [];
    for (const t of inside) {
      const s = numbered(clone(t), from + i * by, i);
      const kind = typeof s.type === 'string' ? s.type.toLowerCase() : '';
      if (isSolid({ type: kind })) {
        const [x, y, z] = [num(s.x) ?? 0, num(s.y) ?? 0, num(s.z) ?? 0];
        solids.push({ ...s, x: r2(x + i * dx), y: r2(y + i * dy), z: r2(z + i * dz) });
      } else flat.push(s);
    }
    const moved = i > 0 && (dx !== 0 || dy !== 0);
    if (moved && flat.length) {
      if (flat.some((s) => typeof s.tag === 'string'))
        return {
          ok: false,
          why: `${at} (repeat) repeats a shape that has a tag; a tag goes on a solid in a repeat, or on shapes written one by one`,
        };
      const reach = Math.max(c.w, c.h) + SKETCH_LIMITS.overflow;
      if (Math.abs(i * dx) > reach || Math.abs(i * dy) > reach)
        return {
          ok: false,
          why: `${at} (repeat) goes past the canvas by copy ${i + 1} (${count} copies, ${dx} across and ${dy} down each); use a smaller step or fewer copies`,
        };
      flat.splice(0, flat.length, { type: 'g', x: i * dx, y: i * dy, shapes: flat.slice() });
    }
    copies.push([...flat, ...solids]);
  }
  return { ok: true, copies };
}

/** A `g`'s own numbers: where its origin moves to, how much it is scaled and how far it is turned (about that origin). */
export function groupFields(
  raw: Raw,
  c: Canvas,
): { ok: true; x: number; y: number; scale: number; rotate: number } | { ok: false; why: string } {
  const reach = 2 * Math.max(c.w, c.h);
  const clamp = (v: number, lo: number, hi: number) => r2(Math.min(hi, Math.max(lo, v)));
  const x = num(raw.x ?? raw.tx ?? raw.translateX) ?? 0;
  const y = num(raw.y ?? raw.ty ?? raw.translateY) ?? 0;
  const t = raw.translate;
  const [tx, ty] = Array.isArray(t) ? [num(t[0]) ?? 0, num(t[1]) ?? 0] : [0, 0];
  const scale = num(raw.scale ?? raw.zoom) ?? 1;
  const rotate = num(raw.rotate ?? raw.rotation ?? raw.angle) ?? 0;
  if (scale <= 0) return { ok: false, why: 'a g needs a scale above 0' };
  return {
    ok: true,
    x: clamp(x + tx, -reach, reach),
    y: clamp(y + ty, -reach, reach),
    scale: clamp(scale, 0.05, 20),
    rotate: clamp(rotate, -360, 360),
  };
}
