/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: solids and the view that draws them
 *  Ref      |  roadmap DI1, GU1 (CMP1c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A model writes a box (x, y, z, w, d, h) or a cylinder
 *           |  (x, y, z, r, h) in its own units and never projects it:
 *           |  the view turns the scene, fits it to the canvas and
 *           |  gives the faces, shaded by which way they face.
 *  How      |  `project` is a plain orthographic view (yaw about the
 *           |  vertical, pitch above the horizon). `boxFaces` and
 *           |  `cylinderGeo` give the shapes to draw; `orderSolids`
 *           |  puts them back to front by which solid can hide which
 *           |  (a separating plane on x, y or z), not by centre, so a
 *           |  small part on the edge of a big board is not buried;
 *           |  `fitView` picks the scale and the origin so the whole
 *           |  scene sits in the canvas with room for callouts. Both
 *           |  the checker and the Cockpit use these, so what is
 *           |  checked is what is drawn.
 *  Note     |  Pure maths on numbers; no DOM, no markup.
 * ------------------------------------------------------------------
 */

import {
  type Canvas,
  type Done,
  no,
  num,
  type Raw,
  r2,
  SKETCH_LIMITS,
  SKETCH_VIEWS,
  type SketchShape,
  type SketchView,
  world,
} from './compose-sketch-spec';

const RAD = Math.PI / 180;
type Pt = [number, number];

/** A world point on the canvas, and how near it is to the viewer (larger is nearer). */
export function project(
  v: SketchView,
  x: number,
  y: number,
  z: number,
): { x: number; y: number; near: number } {
  const c = Math.cos(v.yaw * RAD);
  const s = Math.sin(v.yaw * RAD);
  const xr = x * c - y * s;
  const yr = x * s + y * c;
  const sp = Math.sin(v.pitch * RAD);
  const cp = Math.cos(v.pitch * RAD);
  return { x: r2(v.x + xr * v.scale), y: r2(v.y + (yr * sp - z * cp) * v.scale), near: yr * cp + z * sp };
}

/* ------------------------------------------------------------------ the solids, as written */

/** A box or a cylinder checked: its numbers held to the solid range, its size above zero. */
export function cleanSolid(raw: Raw, t: 'box' | 'cylinder', where: string): Done {
  const need = (keys: string[]): string | null => {
    const bad = keys.filter((k) => world(raw[k]) === undefined);
    return bad.length ? `${where} needs a number for ${bad.join(', ')}` : null;
  };
  const s: SketchShape = { type: t };
  if (t === 'box') {
    const err = need(['x', 'y', 'w', 'd', 'h']);
    if (err)
      return no(
        `${err} (a box is x, y, z for its corner and w, d, h for its width, depth and height; z is 0 when left out)`,
      );
    const [w, d, h] = [world(raw.w), world(raw.d), world(raw.h)] as number[];
    if ((w as number) <= 0 || (d as number) <= 0 || (h as number) <= 0)
      return no(`${where} needs a width, a depth and a height above 0`);
    Object.assign(s, { x: world(raw.x), y: world(raw.y), z: world(raw.z) ?? 0, w, d, h });
  } else {
    const err = need(['x', 'y', 'r', 'h']);
    if (err)
      return no(
        `${err} (a cylinder is x, y, z for the centre of its base, r for its radius and h for its height)`,
      );
    const [r, h] = [world(raw.r), world(raw.h)] as number[];
    if ((r as number) <= 0 || (h as number) <= 0) return no(`${where} needs a radius and a height above 0`);
    Object.assign(s, { x: world(raw.x), y: world(raw.y), z: world(raw.z) ?? 0, r, h });
  }
  return { ok: true, value: s };
}

/** The corners of a solid's footprint and its z range, for ordering and for fitting. */
function extent(s: SketchShape): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number } {
  const n = (v: unknown) => (typeof v === 'number' ? v : 0);
  if (s.type === 'box')
    return {
      x0: n(s.x),
      x1: n(s.x) + n(s.w),
      y0: n(s.y),
      y1: n(s.y) + n(s.d),
      z0: n(s.z),
      z1: n(s.z) + n(s.h),
    };
  return {
    x0: n(s.x) - n(s.r),
    x1: n(s.x) + n(s.r),
    y0: n(s.y) - n(s.r),
    y1: n(s.y) + n(s.r),
    z0: n(s.z),
    z1: n(s.z) + n(s.h),
  };
}

/* ------------------------------------------------------------------ what to draw */

export interface Face {
  pts: Pt[];
  /** top is lit from above; lit faces turn to the light, dim faces away from it. */
  shade: 'top' | 'lit' | 'dim';
}
export interface BoxGeo {
  kind: 'box';
  faces: Face[];
  /** The footprint at the base, for the soft shadow of a raised solid. */
  foot: Pt[];
}
export interface CylinderGeo {
  kind: 'cylinder';
  /** The side: a path that runs down the left, round the bottom, up the right. */
  side: string;
  top: { cx: number; cy: number; rx: number; ry: number };
  foot: { cx: number; cy: number; rx: number; ry: number };
}

/** The faces of a box seen from this view: the top, and the vertical faces that turn toward the viewer. */
export function boxFaces(s: SketchShape, v: SketchView): BoxGeo {
  const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : 0);
  const [x, y, z, w, d, h] = [n('x'), n('y'), n('z'), n('w'), n('d'), n('h')];
  const c = Math.cos(v.yaw * RAD);
  const sn = Math.sin(v.yaw * RAD);
  const cp = Math.cos(v.pitch * RAD);
  const at = (px: number, py: number, pz: number): Pt => {
    const p = project(v, px, py, pz);
    return [p.x, p.y];
  };
  const corners: Pt[] = [
    [x, y],
    [x + w, y],
    [x + w, y + d],
    [x, y + d],
  ];
  // Edge i runs from corner i to corner i+1; its outward normal in the world is one of these.
  const normals: Pt[] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  const sides: { pts: Pt[]; nx: number }[] = [];
  if (cp > 0.02)
    for (let i = 0; i < 4; i++) {
      const [nx, ny] = normals[i] as Pt;
      const xr = nx * c - ny * sn;
      const yr = nx * sn + ny * c;
      if (yr <= 0.001) continue;
      const a = corners[i] as Pt;
      const b = corners[(i + 1) % 4] as Pt;
      sides.push({
        pts: [at(a[0], a[1], z), at(b[0], b[1], z), at(b[0], b[1], z + h), at(a[0], a[1], z + h)],
        nx: xr,
      });
    }
  // The face turned most to the left of the screen takes the light; the others are in shade.
  const lit = sides.reduce((m, f, i) => (f.nx < (sides[m] as { nx: number }).nx ? i : m), 0);
  const faces: Face[] = sides.map((f, i) => ({ pts: f.pts, shade: i === lit ? 'lit' : 'dim' }));
  if (v.pitch > 0.5) faces.push({ pts: corners.map(([px, py]) => at(px, py, z + h)), shade: 'top' });
  return { kind: 'box', faces, foot: corners.map(([px, py]) => at(px, py, z)) };
}

/** A cylinder's side, its top and its footprint: a circle seen from above is an ellipse as flat as the pitch. */
export function cylinderGeo(s: SketchShape, v: SketchView): CylinderGeo {
  const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : 0);
  const bottom = project(v, n('x'), n('y'), n('z'));
  const top = project(v, n('x'), n('y'), n('z') + n('h'));
  const rx = r2(Math.max(0.5, n('r') * v.scale));
  const ry = r2(Math.max(0.3, rx * Math.sin(v.pitch * RAD)));
  return {
    kind: 'cylinder',
    side: `M ${r2(bottom.x - rx)} ${top.y} L ${r2(bottom.x - rx)} ${bottom.y} A ${rx} ${ry} 0 0 0 ${r2(bottom.x + rx)} ${bottom.y} L ${r2(bottom.x + rx)} ${top.y} Z`,
    top: { cx: top.x, cy: top.y, rx, ry },
    foot: { cx: bottom.x, cy: bottom.y, rx, ry },
  };
}

/** A box much wider than it is tall: a board, a base plate, a table top. Things stand on it. */
export const isPlate = (s: SketchShape): boolean =>
  s.type === 'box' &&
  typeof s.h === 'number' &&
  typeof s.w === 'number' &&
  typeof s.d === 'number' &&
  s.h * 4 < Math.min(s.w, s.d);

/**
 * Where a callout on a plate points when it goes to `side`: the edge of its top on that side, a little inside, so the
 * leader runs over the board's own edge and not across the parts standing on its middle.
 */
export function plateAnchor(s: SketchShape, v: SketchView, side: 'left' | 'right'): Pt {
  const top = boxFaces(s, v).faces.find((f) => f.shade === 'top');
  const [cx, cy] = solidAnchor(s, v);
  if (!top) return [cx, cy];
  const pts = top.pts;
  const pick = pts.reduce((m, p) => ((side === 'left' ? p[0] < m[0] : p[0] > m[0]) ? p : m), pts[0] as Pt);
  const k = 0.22;
  return [r2(pick[0] + (cx - pick[0]) * k), r2(pick[1] + (cy - pick[1]) * k)];
}

/** Where a callout on a solid points: the middle of its top. */
export function solidAnchor(s: SketchShape, v: SketchView): Pt {
  const e = extent(s);
  const p = project(v, (e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2, e.z1);
  return [p.x, p.y];
}

/** The box that holds everything a solid draws on the canvas. */
export function solidBounds(
  s: SketchShape,
  v: SketchView,
): { x0: number; x1: number; y0: number; y1: number } {
  if (s.type === 'box') {
    const g = boxFaces(s, v);
    const all = [...g.foot, ...g.faces.flatMap((f) => f.pts)];
    return {
      x0: Math.min(...all.map((p) => p[0])),
      x1: Math.max(...all.map((p) => p[0])),
      y0: Math.min(...all.map((p) => p[1])),
      y1: Math.max(...all.map((p) => p[1])),
    };
  }
  const g = cylinderGeo(s, v);
  return {
    x0: g.top.cx - g.top.rx,
    x1: g.top.cx + g.top.rx,
    y0: g.top.cy - g.top.ry,
    y1: g.foot.cy + g.foot.ry,
  };
}

/* ------------------------------------------------------------------ the order they are drawn in */

/**
 * The solids back to front. A may be hidden by B only when no plane on x, y or z puts A on the far side of B from the
 * viewer; so a solid is drawn first when such a plane exists. Centres break what the planes leave open. Returns the
 * solids' own indices in drawing order.
 */
export function orderSolids(solids: SketchShape[], v: SketchView): number[] {
  const n = solids.length;
  const ext = solids.map(extent);
  const sx = Math.sin(v.yaw * RAD) * Math.cos(v.pitch * RAD);
  const sy = Math.cos(v.yaw * RAD) * Math.cos(v.pitch * RAD);
  const sz = Math.sin(v.pitch * RAD);
  const eps = 1e-9;
  /** True when i must be drawn before j (j can hide i, i cannot hide j). */
  const before = (i: number, j: number): boolean => {
    const a = ext[i] as ReturnType<typeof extent>;
    const b = ext[j] as ReturnType<typeof extent>;
    return (
      (sx > eps && a.x1 <= b.x0) ||
      (sx < -eps && a.x0 >= b.x1) ||
      (sy > eps && a.y1 <= b.y0) ||
      (sy < -eps && a.y0 >= b.y1) ||
      (sz > eps && a.z1 <= b.z0) ||
      (sz < -eps && a.z0 >= b.z1)
    );
  };
  const near = ext.map((e) => {
    const p = project(v, (e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2, (e.z0 + e.z1) / 2);
    return p.near;
  });
  // The same drawing in any written order gives the same order: ties are settled by where the solids are.
  const at = (i: number) => {
    const e = ext[i] as ReturnType<typeof extent>;
    return [e.z0, e.y0, e.x0, e.z1, e.y1, e.x1];
  };
  const seed = [...Array(n).keys()].sort((a, b) => {
    const d = (near[a] as number) - (near[b] as number);
    if (Math.abs(d) > 1e-9) return d;
    const [pa, pb] = [at(a), at(b)];
    for (let k = 0; k < pa.length; k++) if (pa[k] !== pb[k]) return (pa[k] as number) - (pb[k] as number);
    return a - b;
  });
  const out: number[] = [];
  const state = new Array<number>(n).fill(0); // 0 not seen, 1 on the stack, 2 done
  const visit = (i: number) => {
    if (state[i] !== 0) return;
    state[i] = 1;
    // Everything that must come before i goes first (a cycle is cut where it is met).
    for (const j of seed) if (j !== i && state[j] === 0 && before(j, i) && !before(i, j)) visit(j);
    state[i] = 2;
    out.push(i);
  };
  for (const i of seed) visit(i);
  return out;
}

/* ------------------------------------------------------------------ the view */

/** A view as a model writes it: a name, or { yaw, pitch, scale?, x?, y? }. Undefined when it is neither. */
export function readView(v: unknown): { yaw: number; pitch: number; scale?: number; x?: number; y?: number } {
  const named = (t: string) => {
    const k = t.toLowerCase().replace(/[\s_-]+/g, '');
    if (/^(iso|isometric|3d|axonometric|dimetric)$/.test(k)) return SKETCH_VIEWS.iso;
    if (/^(corner|angled|perspective|threequarter)$/.test(k)) return SKETCH_VIEWS.corner;
    if (/^(top|plan|above|birdseye|overhead)$/.test(k)) return SKETCH_VIEWS.top;
    if (/^(front|side|elevation|flat)$/.test(k)) return SKETCH_VIEWS.front;
    return undefined;
  };
  if (typeof v === 'string') return { ...(named(v) ?? SKETCH_VIEWS.iso) };
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ...SKETCH_VIEWS.iso };
  const o = v as Raw;
  const base =
    (typeof o.type === 'string' || typeof o.name === 'string' || typeof o.kind === 'string'
      ? named(String(o.type ?? o.name ?? o.kind))
      : undefined) ?? SKETCH_VIEWS.iso;
  const yaw = num(o.yaw ?? o.rotate ?? o.rotation ?? o.angle);
  const pitch = num(o.pitch ?? o.tilt ?? o.elevation);
  const scale = num(o.scale ?? o.zoom);
  return {
    yaw: yaw === undefined ? base.yaw : r2(Math.min(180, Math.max(-180, yaw))),
    pitch: pitch === undefined ? base.pitch : r2(Math.min(90, Math.max(0, pitch))),
    ...(scale !== undefined && scale > 0 && { scale: r2(scale) }),
    ...(num(o.x) !== undefined && { x: r2(num(o.x) as number) }),
    ...(num(o.y) !== undefined && { y: r2(num(o.y) as number) }),
  };
}

/** The bounds of every solid at a view (scale 1 and no shift unless the view says so). */
export function sceneBounds(
  solids: SketchShape[],
  v: SketchView,
): { x0: number; x1: number; y0: number; y1: number } {
  let b = {
    x0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  for (const s of solids) {
    const e = solidBounds(s, v);
    b = {
      x0: Math.min(b.x0, e.x0),
      x1: Math.max(b.x1, e.x1),
      y0: Math.min(b.y0, e.y0),
      y1: Math.max(b.y1, e.y1),
    };
  }
  return b;
}

/**
 * The scale and origin that put the whole scene in the canvas, leaving `gutterL` and `gutterR` free for callouts
 * (and a margin all round). A model that gives a scale keeps it, and the scene is centred unless it gave x and y too;
 * a scene that then does not fit is refused with what to leave out.
 */
export function fitView(
  solids: SketchShape[],
  c: Canvas,
  given: { yaw: number; pitch: number; scale?: number; x?: number; y?: number },
  gutter: { l: number; r: number },
): { ok: true; view: SketchView } | { ok: false; why: string } {
  const unit: SketchView = { yaw: given.yaw, pitch: given.pitch, scale: 1, x: 0, y: 0 };
  const b = sceneBounds(solids, unit);
  const bw = Math.max(1e-6, b.x1 - b.x0);
  const bh = Math.max(1e-6, b.y1 - b.y0);
  const m = 12;
  const availW = Math.max(20, c.w - gutter.l - gutter.r - 2 * m);
  const availH = Math.max(20, c.h - 2 * m);
  const fit = Math.min(availW / bw, availH / bh);
  const scale = r2(given.scale ?? fit);
  const centred = (avail: number, size: number, lo: number, shift: number) =>
    (avail - size * scale) / 2 + shift - lo * scale;
  const x = given.x ?? r2(centred(availW, bw, b.x0, gutter.l + m));
  const y = given.y ?? r2(centred(availH, bh, b.y0, m));
  const view: SketchView = { yaw: given.yaw, pitch: given.pitch, scale, x, y };
  if (given.scale !== undefined || given.x !== undefined || given.y !== undefined) {
    const e = sceneBounds(solids, view);
    const o = SKETCH_LIMITS.overflow;
    if (e.x0 < -o || e.y0 < -o || e.x1 > c.w + o || e.y1 > c.h + o)
      return no(
        "the solids reach past the canvas at that scale and place; leave out the view's scale, x and y and they are fitted for you",
      ) as { ok: false; why: string };
  }
  return { ok: true, view };
}
