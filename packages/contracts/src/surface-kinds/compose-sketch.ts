/**
 * ------------------------------------------------------------------
 *  Title    |  compose: the sketch block, a safe vector drawing
 *  Ref      |  roadmap DI1, GU1 (CMP1, CMP1c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One general drawing primitive a model composes into a
 *           |  card: the pins of a chip, the planets in order, a
 *           |  neuron, a network, a layout, a board in three
 *           |  dimensions. Not a pinout widget: a small closed list of
 *           |  shapes on a w by h canvas.
 *  How      |  `cleanSketch` checks the shapes and gives back the
 *           |  clean block (coordinates clamped to the canvas, a path
 *           |  parsed and written again from numbers, a tone from the
 *           |  closed list, a `repeat` laid out as its copies, solids
 *           |  put back to front in a view fitted to the canvas).
 *           |  `normaliseSketch` reads what models write first.
 *           |  The pieces live in compose-sketch-*.ts: the shared
 *           |  lists, the path parser, the solids and their view, the
 *           |  callout layout, repeat and g, and the reader.
 *  Note     |  There is no raw SVG and no markup here: the Cockpit
 *           |  builds every element from this clean spec. Colour is a
 *           |  tone name only and the Cockpit maps it to an Aperture
 *           |  token. This file imports nothing from compose.ts, so
 *           |  both compose files can load it without a cycle.
 * ------------------------------------------------------------------
 */

import { cleanSolid, fitView, orderSolids, readView, sceneBounds } from './compose-sketch-3d';
import { expandRepeat, groupFields } from './compose-sketch-nest';
import { parsePath } from './compose-sketch-path';
import {
  arr,
  type Canvas,
  type Done,
  isObj,
  isSolid,
  isTone,
  len,
  no,
  num,
  oneOf,
  pos,
  type Raw,
  r2,
  SKETCH_ANCHORS,
  SKETCH_FILLS,
  SKETCH_GROUNDS,
  SKETCH_LIMITS,
  SKETCH_SHAPES,
  SKETCH_SIZES,
  SKETCH_TONES,
  type SketchShape,
  type SketchShapeType,
  type SketchView,
  words,
} from './compose-sketch-spec';
import { gutters, tagEntries } from './compose-sketch-tags';
import { plain } from './rules';

export { parsePath } from './compose-sketch-path';
export { normaliseSketch, toneFromColour } from './compose-sketch-read';
export * from './compose-sketch-spec';

/* ------------------------------------------------------------------ the checker */

/** A running count over one sketch: shapes once repeats are laid out, and callouts. */
interface State {
  leaves: number;
  tags: number;
}

/** A list of points as models write them: [[x, y]], [{x, y}], a flat list of numbers or "x,y x,y". */
function pointsOf(v: unknown): [number, number][] | undefined {
  let list: unknown[] = [];
  if (typeof v === 'string') {
    const ns = v
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (ns.some((n) => !Number.isFinite(n))) return undefined;
    for (let i = 0; i + 1 < ns.length; i += 2) list.push([ns[i], ns[i + 1]]);
  } else if (Array.isArray(v)) {
    list = v.length && v.every((x) => typeof x === 'number') ? [] : v;
    if (!list.length && v.length) for (let i = 0; i + 1 < v.length; i += 2) list.push([v[i], v[i + 1]]);
  } else return undefined;
  const out: [number, number][] = [];
  for (const p of list) {
    const x = Array.isArray(p) ? num(p[0]) : isObj(p) ? num(p.x) : undefined;
    const y = Array.isArray(p) ? num(p[1]) : isObj(p) ? num(p.y) : undefined;
    if (x === undefined || y === undefined) return undefined;
    out.push([x, y]);
  }
  return out;
}

/** What every shape may take: a tone, a fill, a dash, a depth, its words, its group, a callout. */
function commonProps(
  raw: Raw,
  s: SketchShape,
  t: SketchShapeType,
  where: string,
  st: State,
  nested: boolean,
): Done | null {
  if (raw.tone !== undefined) {
    const tone = typeof raw.tone === 'string' ? raw.tone.toLowerCase() : '';
    if (!isTone(tone))
      return no(
        `${where} has the tone ${typeof raw.tone === 'string' ? `"${raw.tone.slice(0, 20)}"` : 'that is not a word'}; the tones are ${SKETCH_TONES.join(', ')}`,
      );
    if (tone !== 'ink') s.tone = tone;
  }
  if (t !== 'text') {
    // A solid with no fill named is filled softly; to draw only its edges, say fill "none".
    const f = raw.fill === undefined ? (isSolid(s) ? 'soft' : 'none') : oneOf(raw.fill, SKETCH_FILLS);
    if (f === undefined)
      return no(
        `${where} has the fill ${JSON.stringify(raw.fill).slice(0, 20)}; the fills are ${SKETCH_FILLS.join(', ')}`,
      );
    if (f !== 'none') s.fill = f;
    const depth = num(raw.depth);
    if (depth !== undefined && depth >= 1) s.depth = depth >= 2 ? 2 : 1;
    if (raw.dash === true) s.dash = true;
    else if (raw.dash === 'dot') s.dash = 'dot';
  }
  if (raw.label !== undefined) {
    const w = words(raw.label, SKETCH_LIMITS.label);
    if (w.markup) return no(`${where} has markup in its label; write it as plain words`);
    if (w.text) s.label = w.text;
  }
  if (raw.group !== undefined) {
    const g = words(raw.group, SKETCH_LIMITS.group);
    if (g.text) s.group = g.text;
  }
  if (raw.tag !== undefined && raw.tag !== null && raw.tag !== false) {
    const w = words(raw.tag, SKETCH_LIMITS.tag);
    if (w.markup) return no(`${where} has markup in its tag; write it as plain words`);
    if (w.text) {
      if (nested)
        return no(`${where} has a tag inside a g; put the tag on a shape at the top level, or on a solid`);
      if (++st.tags > SKETCH_LIMITS.tags)
        return no(
          `a sketch has at most ${SKETCH_LIMITS.tags} tags (callouts); tag the parts that matter and say the rest in the card's words`,
        );
      s.tag = w.text;
    }
  }
  return null;
}

/** One shape checked and cleaned; `why` says which shape and what to change. A `g` holds its own cleaned shapes. */
function cleanShape(raw: unknown, at: string, c: Canvas, st: State, depth: number): Done {
  if (!isObj(raw)) return no(`${at} is not a shape (${SKETCH_SHAPES.join(', ')})`);
  const type = typeof raw.type === 'string' ? raw.type.toLowerCase() : '';
  if (!(SKETCH_SHAPES as readonly string[]).includes(type) || type === 'repeat')
    return no(
      `${at} is ${type ? `"${type.slice(0, 20)}"` : 'a shape with no type'}, which is not drawn (${SKETCH_SHAPES.join(', ')})`,
    );
  const t = type as SketchShapeType;
  const where = `${at} (${t})`;
  if (++st.leaves > SKETCH_LIMITS.shapes)
    return no(
      `a sketch holds at most ${SKETCH_LIMITS.shapes} shapes once every repeat is laid out and this has more; draw the parts that matter, or draw it in two sketches`,
    );
  const s: SketchShape = { type: t };
  const need = (keys: string[], read: (k: string) => number | undefined): string | null => {
    const bad = keys.filter((k) => read(k) === undefined);
    return bad.length ? `${where} needs a number for ${bad.join(', ')}` : null;
  };
  const px = (k: string) => pos(raw[k], c.w, c.lo);
  const py = (k: string) => pos(raw[k], c.h, c.lo);
  let err: string | null = null;
  switch (t) {
    case 'rect': {
      err = need(['x', 'y'], (k) => (k === 'x' ? px(k) : py(k))) ?? need(['w', 'h'], (k) => len(raw[k], c));
      if (err) return no(err);
      const x = px('x') as number;
      const y = py('y') as number;
      const w = len(raw.w, c) as number;
      const h = len(raw.h, c) as number;
      if (w <= 0 || h <= 0) return no(`${where} needs a width and a height above 0`);
      Object.assign(s, {
        x,
        y,
        w: r2(Math.min(w, c.w + SKETCH_LIMITS.overflow - x)),
        h: r2(Math.min(h, c.h + SKETCH_LIMITS.overflow - y)),
      });
      const r = len(raw.r, c);
      if (r) s.r = r2(Math.min(r, Math.min(w, h) / 2));
      break;
    }
    case 'circle': {
      err = need(['cx', 'cy'], (k) => (k === 'cx' ? px(k) : py(k))) ?? need(['r'], (k) => len(raw[k], c));
      if (err) return no(err);
      const r = len(raw.r, c) as number;
      if (r <= 0) return no(`${where} needs a radius above 0`);
      Object.assign(s, { cx: px('cx'), cy: py('cy'), r });
      break;
    }
    case 'ellipse': {
      err =
        need(['cx', 'cy'], (k) => (k === 'cx' ? px(k) : py(k))) ?? need(['rx', 'ry'], (k) => len(raw[k], c));
      if (err) return no(err);
      const rx = len(raw.rx, c) as number;
      const ry = len(raw.ry, c) as number;
      if (rx <= 0 || ry <= 0) return no(`${where} needs radii above 0`);
      Object.assign(s, { cx: px('cx'), cy: py('cy'), rx, ry });
      break;
    }
    case 'line': {
      err = need(['x1', 'x2'], px) ?? need(['y1', 'y2'], py);
      if (err) return no(err);
      Object.assign(s, { x1: px('x1'), y1: py('y1'), x2: px('x2'), y2: py('y2') });
      const a = typeof raw.arrow === 'string' ? raw.arrow.toLowerCase() : raw.arrow;
      if (a === true || a === 'end' || a === 'true') s.arrow = true;
      else if (a === 'start' || a === 'both') s.arrow = a;
      break;
    }
    case 'poly': {
      const pts = pointsOf(raw.points);
      if (!pts || pts.length < 2) return no(`${where} needs points as [[x, y], [x, y], ...], at least 2`);
      if (pts.length > SKETCH_LIMITS.points) return no(`${where} has at most ${SKETCH_LIMITS.points} points`);
      s.points = pts.map(([x, y]) => [pos(x, c.w, c.lo) as number, pos(y, c.h, c.lo) as number]);
      if (raw.closed === true) s.closed = true;
      break;
    }
    case 'path': {
      const p = parsePath(raw.d, c);
      if (!p.ok) return no(`${where}: ${p.why}`);
      s.d = p.d;
      break;
    }
    case 'text': {
      err = need(['x', 'y'], (k) => (k === 'x' ? px(k) : py(k)));
      if (err) return no(err);
      const w = words(raw.text, SKETCH_LIMITS.text);
      if (w.markup)
        return no(
          `${where} has markup in its text; words are drawn as plain text, so write them without tags or entities`,
        );
      if (!w.text) return no(`${where} needs some words in "text"`);
      Object.assign(s, { x: px('x'), y: py('y'), text: w.text, size: oneOf(raw.size, SKETCH_SIZES) ?? 'm' });
      s.anchor = oneOf(raw.anchor, SKETCH_ANCHORS) ?? 'start';
      if (raw.weight === 'bold') s.weight = 'bold';
      break;
    }
    case 'box':
    case 'cylinder': {
      if (depth > 0) return no(`${where} sits inside a g; solids go at the top level of the sketch`);
      const d = cleanSolid(raw, t, where);
      if (!d.ok) return d;
      Object.assign(s, d.value);
      break;
    }
    case 'g': {
      if (depth >= SKETCH_LIMITS.nest)
        return no(`${where} sits more than ${SKETCH_LIMITS.nest} deep; flatten it`);
      const f = groupFields(raw, c);
      if (!f.ok) return no(`${where}: ${f.why}`);
      const inner = cleanList(
        arr(raw.shapes),
        { w: c.w, h: c.h, lo: Math.max(c.w, c.h) },
        st,
        depth + 1,
        `${where}, `,
      );
      if (!inner.ok) return no(inner.why);
      if (!inner.out.length) return no(`${where} needs shapes: "shapes": [{"type":"rect", ...}]`);
      Object.assign(s, {
        x: f.x,
        y: f.y,
        ...(f.scale !== 1 && { scale: f.scale }),
        ...(f.rotate !== 0 && { rotate: f.rotate }),
      });
      s.shapes = inner.out;
      break;
    }
  }
  if (t === 'g') {
    // A g takes only its group name and label: its look is its shapes' own.
    for (const k of ['label', 'group'] as const) {
      const w = words(raw[k], k === 'label' ? SKETCH_LIMITS.label : SKETCH_LIMITS.group);
      if (w.markup) return no(`${where} has markup in its ${k}; write it as plain words`);
      if (w.text) s[k] = w.text;
    }
    return { ok: true, value: s };
  }
  const bad = commonProps(raw, s, t, where, st, depth > 0);
  if (bad) return bad;
  return { ok: true, value: s };
}

/** A list of shapes cleaned in order, a `repeat` laid out as the copies it stands for. */
function cleanList(
  list: unknown[],
  c: Canvas,
  st: State,
  depth: number,
  prefix: string,
): { ok: true; out: Raw[] } | { ok: false; why: string } {
  const out: Raw[] = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const at = `${prefix}shape ${i + 1}`;
    const kind = isObj(raw) && typeof raw.type === 'string' ? raw.type.toLowerCase() : '';
    if (kind === 'repeat' && isObj(raw)) {
      const r = expandRepeat(raw, at, c);
      if (!r.ok) return r;
      for (let k = 0; k < r.copies.length; k++) {
        const one = cleanList(r.copies[k] as unknown[], c, st, depth, `${at} (repeat) copy ${k + 1}, `);
        if (!one.ok) return one;
        out.push(...one.out);
      }
      continue;
    }
    const d = cleanShape(raw, at, c, st, depth);
    if (!d.ok) return d;
    out.push(d.value);
  }
  return { ok: true, out };
}

/** A sketch block checked: the clean block, or the plain reason it is not drawn. */
export function cleanSketch(raw: Raw): Done {
  const w = num(raw.w);
  const h = num(raw.h);
  const { min, max } = SKETCH_LIMITS;
  if (w === undefined || h === undefined)
    return no(`a sketch needs w and h, the size of its canvas in units (${min} to ${max} each)`);
  if (w < min || w > max || h < min || h > max)
    return no(
      `a sketch's w and h are each ${min} to ${max} units (you sent ${r2(w)} by ${r2(h)}); draw on a smaller canvas`,
    );
  const c: Canvas = { w: r2(w), h: r2(h) };
  const shapes = arr(raw.shapes);
  if (!shapes.length) return no('a sketch needs shapes: [{"type":"rect","x":10,"y":10,"w":50,"h":30}, ...]');
  if (shapes.length > SKETCH_LIMITS.shapes)
    return no(
      `a sketch holds at most ${SKETCH_LIMITS.shapes} shapes and this has ${shapes.length}; draw the parts that matter, or draw it in two sketches`,
    );
  const st: State = { leaves: 0, tags: 0 };
  const listed = cleanList(shapes, c, st, 0, '');
  if (!listed.ok) return no(listed.why);
  const out = listed.out as SketchShape[];
  const block: Raw = { type: 'sketch', w: c.w, h: c.h };
  const solids = out.filter((s) => isSolid(s));
  if (solids.length) {
    // The view: yaw and pitch as written (an iso corner view when not), scaled and placed so the whole scene and the
    // labels of its callouts sit in the canvas. A model that gave a scale and a place keeps them.
    const given = readView(raw.view);
    const unit: SketchView = { yaw: given.yaw, pitch: given.pitch, scale: 1, x: 0, y: 0 };
    const b = sceneBounds(solids, unit);
    const mid = (b.x0 + b.x1) / 2;
    const gut = gutters(tagEntries(solids, unit, mid, c.w / 2), c.w);
    const fit = fitView(solids, c, given, gut);
    if (!fit.ok) return no(fit.why);
    const order = orderSolids(solids, fit.view);
    const placed = order.map((i) => solids[i] as SketchShape);
    let k = 0;
    for (let i = 0; i < out.length; i++)
      if (isSolid(out[i] as SketchShape)) out[i] = placed[k++] as SketchShape;
    block.view = fit.view;
  }
  block.shapes = out;
  // The ground: as written, else a blueprint under solids. None is only kept where it undoes that default.
  const ground = oneOf(raw.ground, SKETCH_GROUNDS);
  if (raw.ground !== undefined && ground === undefined)
    return no(
      `a sketch's ground is one of ${SKETCH_GROUNDS.join(', ')} (you sent ${JSON.stringify(raw.ground).slice(0, 20)})`,
    );
  const chosen = ground ?? (solids.length ? 'blueprint' : 'none');
  if (chosen !== 'none' || solids.length) block.ground = chosen;
  if (raw.title !== undefined) {
    const t = words(typeof raw.title === 'string' ? plain(raw.title) : raw.title, SKETCH_LIMITS.title);
    if (t.text) block.title = t.text;
  }
  return { ok: true, value: block };
}

/** The words of a stored sketch: its title, then each shape's label, tag and text, for a client that cannot draw it. */
export function sketchWords(b: Raw): string[] {
  const out: string[] = [];
  const walk = (list: unknown[]) => {
    for (const s of list)
      if (isObj(s)) {
        if (typeof s.label === 'string') out.push(s.label);
        if (typeof s.tag === 'string' && s.tag !== s.label) out.push(s.tag);
        if (s.type === 'text' && typeof s.text === 'string') out.push(s.text);
        if (s.type === 'g') walk(arr(s.shapes));
      }
  };
  walk(arr(b.shapes));
  return out;
}
