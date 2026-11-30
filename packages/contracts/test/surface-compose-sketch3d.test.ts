/**
 * ------------------------------------------------------------------
 *  Title    |  compose: the sketch block's solids, repeat, g and callouts
 *  Ref      |  roadmap DI1, GU1 (CMP1c)
 *  ID       |  contracts tests
 * ------------------------------------------------------------------
 *  Purpose  |  Prove a model never projects by hand: a box and a
 *           |  cylinder are fitted to the canvas, shaded and put back
 *           |  to front; a repeat writes 40 pins as two lines; callouts
 *           |  do not overlap; what is wrong is refused with the line
 *           |  that says what to write instead.
 *  How      |  The real normaliser, checker and layout maths, as a
 *           |  model's surface_emit call goes through them.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  type ComposeBlock,
  checkSurface,
  composeText,
  normaliseSurfaceCall,
  SKETCH_LIMITS,
  type SketchShape,
  type SketchView,
  sketchBoxFaces,
  sketchCylinder,
  sketchLayoutTags,
  sketchSceneBounds,
  sketchTagEntries,
  sketchWords,
} from '../src';
import { cleanSketch } from '../src/surface-kinds/compose-sketch';

const check = (spec: unknown) => checkSurface(normaliseSurfaceCall({ kind: 'compose', spec }).call, {});
const ok = (spec: unknown) => {
  const c = check(spec);
  if (!c.ok) throw new Error(c.problems.map((p) => p.message).join('; '));
  return c.call.spec as { blocks: ComposeBlock[] };
};
const sketchOf = (block: Record<string, unknown>): ComposeBlock => {
  const b = ok({ blocks: [block] }).blocks.find((x) => x.type === 'sketch');
  if (!b) throw new Error('no sketch block was kept');
  return b;
};
const sk = (shapes: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'sketch',
  w: 600,
  h: 400,
  shapes,
  ...extra,
});
const notDrawn = (block: Record<string, unknown>): string => {
  const t = ok({ blocks: [{ type: 'text', text: 'Board' }, block] }).blocks.find((b) => b.problem === true);
  if (!t) throw new Error('the sketch was drawn');
  return String(t.text);
};
const shapesOf = (b: ComposeBlock) => b.shapes as SketchShape[];
const viewOf = (b: ComposeBlock) => b.view as SketchView;

const board = { type: 'box', x: 0, y: 0, z: 0, w: 85, d: 56, h: 2, tone: 'success', tag: 'Board' };

describe('sketch solids: a box and a cylinder in the model’s own units', () => {
  it('keeps a box, fills it softly when no fill is named, and fits the whole scene inside the canvas', () => {
    const b = sketchOf(sk([board, { type: 'cylinder', x: 70, y: 10, z: 2, r: 4, h: 6, tone: 'gold' }]));
    const [box, cyl] = shapesOf(b);
    expect(box).toMatchObject({ type: 'box', w: 85, d: 56, h: 2, z: 0, fill: 'soft', tone: 'success' });
    expect(cyl).toMatchObject({ type: 'cylinder', r: 4, h: 6, tone: 'gold', fill: 'soft' });
    const v = viewOf(b);
    expect(v).toMatchObject({ yaw: 45, pitch: 35 });
    expect(v.scale).toBeGreaterThan(0);
    // Nothing the solids draw leaves the canvas, and the room kept for the callout is not drawn on.
    const bounds = sketchSceneBounds(shapesOf(b), v);
    expect(bounds.x0).toBeGreaterThanOrEqual(0);
    expect(bounds.y0).toBeGreaterThanOrEqual(0);
    expect(bounds.x1).toBeLessThanOrEqual(600);
    expect(bounds.y1).toBeLessThanOrEqual(400);
  });

  it('a box with no fill named is filled; fill none draws only its edges', () => {
    const open = shapesOf(sketchOf(sk([{ ...board, fill: 'none' }])))[0];
    expect(open?.fill).toBeUndefined();
  });

  it('shades by which way a face looks: a top and two sides, one lit and one in shade, in the corner view', () => {
    const b = sketchOf(sk([board]));
    const g = sketchBoxFaces(shapesOf(b)[0] as SketchShape, viewOf(b));
    expect(g.faces.map((f) => f.shade).sort()).toEqual(['dim', 'lit', 'top']);
    for (const f of g.faces) expect(f.pts).toHaveLength(4);
  });

  it('draws only a top from above and only the sides head on, never a face that turns away', () => {
    const above = sketchOf(sk([board], { view: 'top' }));
    expect(viewOf(above).pitch).toBe(90);
    expect(
      sketchBoxFaces(shapesOf(above)[0] as SketchShape, viewOf(above)).faces.map((f) => f.shade),
    ).toEqual(['top']);
    const front = sketchOf(sk([board], { view: 'front' }));
    expect(viewOf(front).pitch).toBe(0);
    const faces = sketchBoxFaces(shapesOf(front)[0] as SketchShape, viewOf(front)).faces;
    expect(faces.map((f) => f.shade)).toEqual(['lit']);
  });

  it('takes a view as yaw and pitch, held to what can be drawn', () => {
    const b = sketchOf(sk([board], { view: { yaw: 400, pitch: -20 } }));
    expect(viewOf(b)).toMatchObject({ yaw: 180, pitch: 0 });
  });

  it('draws a cylinder as a side and an ellipse as flat as the pitch makes it', () => {
    const b = sketchOf(sk([{ type: 'cylinder', x: 0, y: 0, r: 5, h: 10 }], { view: { yaw: 0, pitch: 90 } }));
    const g = sketchCylinder(shapesOf(b)[0] as SketchShape, viewOf(b));
    expect(g.top.rx).toBeCloseTo(g.top.ry, 1);
    const side = sketchOf(sk([{ type: 'cylinder', x: 0, y: 0, r: 5, h: 10 }], { view: 'front' }));
    const flat = sketchCylinder(shapesOf(side)[0] as SketchShape, viewOf(side));
    expect(flat.top.ry).toBeLessThan(flat.top.rx / 10);
    expect(flat.side).toMatch(/^M [-\d. ]+ L [-\d. ]+ A /);
  });

  it('puts a small part on the back edge of a big board after the board, in whatever order they were written', () => {
    const chip = { type: 'box', x: 10, y: 2, z: 2, w: 10, d: 10, h: 4, label: 'Chip' };
    const written = (list: unknown[]) => shapesOf(sketchOf(sk(list))).map((s) => s.label ?? s.tag);
    // The board's centre is nearer the viewer than the chip's, yet the chip sits on it and must be drawn after it.
    expect(written([chip, board])).toEqual(['Board', 'Chip']);
    expect(written([board, chip])).toEqual(['Board', 'Chip']);
  });

  it('keeps flat shapes where they were written and puts only the solids back to front', () => {
    const back = { type: 'box', x: 0, y: 0, w: 10, d: 10, h: 10, label: 'Back' };
    const front = { type: 'box', x: 20, y: 20, w: 10, d: 10, h: 10, label: 'Front' };
    const b = sketchOf(sk([front, { type: 'text', x: 5, y: 15, text: 'Legend' }, back]));
    expect(shapesOf(b).map((s) => s.label ?? s.text)).toEqual(['Back', 'Legend', 'Front']);
  });

  it('holds a check of a stored sketch with solids the same again', () => {
    const first = ok({
      blocks: [
        sk([
          board,
          {
            type: 'repeat',
            count: 6,
            dx: 8,
            shapes: [{ type: 'cylinder', x: 6, y: 6, z: 2, r: 2, h: 5, label: 'Pin {n}' }],
          },
          { type: 'box', x: 30, y: 20, z: 2, w: 14, d: 14, h: 3, tag: 'CPU' },
        ]),
      ],
    });
    const again = checkSurface({ kind: 'compose', spec: first });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.call.spec).toEqual(first);
  });

  it('refuses a solid with a missing number, saying what a box is', () => {
    expect(notDrawn(sk([{ type: 'box', x: 1, y: 1, w: 5 }], { view: 'iso' }))).toMatch(
      /shape 1 \(box\) needs a number for d, h \(a box is x, y, z for its corner and w, d, h/,
    );
    expect(notDrawn(sk([{ type: 'cylinder', x: 1, y: 1, r: 0, h: 2 }]))).toMatch(
      /radius and a height above 0/,
    );
  });

  it('refuses a scale and place that push the scene off the canvas, and says to leave them out', () => {
    expect(notDrawn(sk([board], { view: { scale: 40 } }))).toMatch(/leave out the view.s scale, x and y/);
    const fine = sketchOf(sk([board], { view: { scale: 3 } }));
    expect(viewOf(fine).scale).toBe(3);
  });

  it('reads a cube, a position and a size written as lists, and a box with no depth as the flat rectangle it was', () => {
    const b = sketchOf(
      sk([
        { type: 'cube', position: [5, 6, 1], size: [10, 20, 30], color: 'red' },
        { type: 'cylinder3d', center: [40, 40, 0], radius: 3, height: 9 },
      ]),
    );
    expect(shapesOf(b)[0]).toMatchObject({
      type: 'box',
      x: 5,
      y: 6,
      z: 1,
      w: 10,
      d: 20,
      h: 30,
      tone: 'danger',
    });
    expect(shapesOf(b)[1]).toMatchObject({ type: 'cylinder', x: 40, y: 40, r: 3, h: 9 });
    const flat = sketchOf({
      type: 'sketch',
      w: 100,
      h: 100,
      shapes: [{ type: 'box', x: 5, y: 5, w: 30, h: 20 }],
    });
    expect(shapesOf(flat)[0]).toMatchObject({ type: 'rect', w: 30, h: 20 });
    expect(flat.view).toBeUndefined();
  });
});

describe('sketch repeat and g: a part written once', () => {
  const pin = { type: 'box', x: 0, y: 0, z: 2, w: 1.2, d: 1.2, h: 5, label: 'Pin {n}' };

  it('lays out a row of 40 pins as two repeats, odd and even, each pin named by its number', () => {
    const b = sketchOf(
      sk([
        board,
        { type: 'repeat', count: 20, dx: 2.54, from: 1, by: 2, shapes: [{ ...pin, y: 2 }] },
        { type: 'repeat', count: 20, dx: 2.54, from: 2, by: 2, shapes: [{ ...pin, y: 4.54 }] },
      ]),
    );
    const pins = shapesOf(b).filter((s) => typeof s.label === 'string' && s.label.startsWith('Pin'));
    expect(pins).toHaveLength(40);
    expect(pins.map((p) => p.label).slice(0, 4)).toContain('Pin 1');
    expect(pins.map((p) => p.label)).toEqual(expect.arrayContaining(['Pin 39', 'Pin 40']));
    const xs = pins.filter((p) => ['Pin 1', 'Pin 3', 'Pin 39'].includes(String(p.label))).map((p) => p.x);
    expect(xs.sort((a, c) => (a as number) - (c as number))).toEqual([0, 2.54, 48.26]);
  });

  it('moves a solid in its own units on all three axes', () => {
    const b = sketchOf(sk([{ type: 'repeat', count: 3, dx: 10, dy: 5, dz: 2, shapes: [{ ...pin }] }]));
    expect(
      shapesOf(b)
        .map((s) => [s.x, s.y, s.z])
        .sort((a, c) => (a[0] as number) - (c[0] as number)),
    ).toEqual([
      [0, 0, 2],
      [10, 5, 4],
      [20, 10, 6],
    ]);
  });

  it('wraps copies of flat shapes in a g that moves them, and leaves the first copy where it is', () => {
    const b = sketchOf({
      type: 'sketch',
      w: 200,
      h: 100,
      shapes: [
        {
          type: 'repeat',
          count: 3,
          dx: 40,
          shapes: [{ type: 'circle', cx: 20, cy: 50, r: 10, label: 'Dot {n}' }],
        },
      ],
    });
    const s = shapesOf(b);
    expect(s.map((x) => x.type)).toEqual(['circle', 'g', 'g']);
    expect(s[1]).toMatchObject({ x: 40, y: 0 });
    expect(s[2]).toMatchObject({ x: 80 });
    expect(((s[2] as SketchShape).shapes as SketchShape[])[0]?.label).toBe('Dot 3');
  });

  it('draws a g moved, scaled and turned about its own origin, and counts what is in it', () => {
    const b = sketchOf({
      type: 'sketch',
      w: 200,
      h: 100,
      shapes: [
        {
          type: 'g',
          x: 100,
          y: 50,
          rotate: 45,
          scale: 2,
          shapes: [{ type: 'rect', x: -10, y: -10, w: 20, h: 20 }],
        },
      ],
    });
    const g = shapesOf(b)[0] as SketchShape;
    expect(g).toMatchObject({ type: 'g', x: 100, y: 50, rotate: 45, scale: 2 });
    expect((g.shapes as SketchShape[])[0]).toMatchObject({ type: 'rect', x: -10, y: -10 });
    expect(composeText(ok({ blocks: [b] }))).toBeTypeOf('string');
  });

  it('refuses a count out of range, an empty repeat, a repeat off the canvas, and more shapes than the cap', () => {
    expect(notDrawn(sk([{ type: 'repeat', count: 81, shapes: [pin] }]))).toMatch(
      /at most 80 copies and this asks for 81/,
    );
    expect(notDrawn(sk([{ type: 'repeat', shapes: [pin] }]))).toMatch(/needs a count/);
    expect(notDrawn(sk([{ type: 'repeat', count: 3 }]))).toMatch(/needs shapes to repeat/);
    expect(
      notDrawn({
        type: 'sketch',
        w: 100,
        h: 100,
        shapes: [{ type: 'repeat', count: 20, dx: 40, shapes: [{ type: 'rect', x: 0, y: 0, w: 5, h: 5 }] }],
      }),
    ).toMatch(/goes past the canvas by copy/);
    const many = { type: 'repeat', count: 80, dx: 1, shapes: [pin, pin, pin, pin] };
    expect(notDrawn(sk([many]))).toMatch(
      new RegExp(`at most ${SKETCH_LIMITS.shapes} shapes once every repeat is laid out`),
    );
  });

  it('refuses a solid or a tag inside a g, and a g nested too deep', () => {
    expect(notDrawn(sk([{ type: 'g', shapes: [{ type: 'box', x: 0, y: 0, w: 1, d: 1, h: 1 }] }]))).toMatch(
      /solids go at the top level/,
    );
    expect(
      notDrawn(sk([{ type: 'g', shapes: [{ type: 'rect', x: 0, y: 0, w: 5, h: 5, tag: 'A' }] }])),
    ).toMatch(/tag inside a g/);
    const deep = {
      type: 'g',
      shapes: [{ type: 'g', shapes: [{ type: 'g', shapes: [{ type: 'rect', x: 1, y: 1, w: 5, h: 5 }] }] }],
    };
    expect(notDrawn(sk([deep]))).toMatch(/deep; flatten it/);
    expect(notDrawn(sk([{ type: 'g', shapes: [] }]))).toMatch(/needs shapes/);
  });

  it('fits a 40-pin header, a board and twelve callouts under the cap, and says how many it holds', () => {
    const parts = Array.from({ length: 12 }, (_, i) => ({
      type: 'box',
      x: 4 + i * 6,
      y: 12 + (i % 3) * 14,
      z: 2,
      w: 5,
      d: 6,
      h: 3,
      tag: `Part ${i + 1}`,
    }));
    const b = sketchOf(
      sk([
        board,
        {
          type: 'repeat',
          count: 20,
          dx: 2.54,
          from: 1,
          by: 2,
          shapes: [
            { ...pin, y: 2 },
            { type: 'text', x: 0, y: 0, text: '{n}' },
          ],
        },
        {
          type: 'repeat',
          count: 20,
          dx: 2.54,
          from: 2,
          by: 2,
          shapes: [
            { ...pin, y: 4.54 },
            { type: 'text', x: 0, y: 6, text: '{n}' },
          ],
        },
        ...parts,
      ]),
    );
    const n = shapesOf(b).length;
    expect(n).toBeGreaterThan(90);
    expect(n).toBeLessThanOrEqual(SKETCH_LIMITS.shapes);
  });
});

describe('sketch callouts: a tag names a part and its label finds room', () => {
  it('lays out ten tags at the same height with none on another, inside the canvas', () => {
    const c = { w: 400, h: 300 };
    const entries = Array.from({ length: 10 }, (_, i) => ({
      key: String(i),
      text: `Part number ${i}`,
      ax: i % 2 ? 300 : 100,
      ay: 150,
      mid: 200,
    }));
    const out = sketchLayoutTags(entries, c);
    expect(out).toHaveLength(10);
    for (const side of ['left', 'right'] as const) {
      const ys = out
        .filter((t) => t.side === side)
        .map((t) => t.ty)
        .sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++)
        expect((ys[i] as number) - (ys[i - 1] as number)).toBeGreaterThanOrEqual(13);
      for (const y of ys) {
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(c.h);
      }
    }
    // A leader starts at the label and ends on the part.
    const first = out[0] as (typeof out)[number];
    expect(first.leader.at(-1)).toEqual(first.at);
  });

  it('puts a tag on the side of the drawing its part is on, and keeps room for the words in the fitted view', () => {
    const b = sketchOf(
      sk([
        { ...board, tag: 'Raspberry Pi 4 Model B' },
        { type: 'box', x: 60, y: 30, z: 2, w: 10, d: 10, h: 4, tag: 'USB' },
      ]),
    );
    const v = viewOf(b);
    const bounds = sketchSceneBounds(shapesOf(b), v);
    // The first callout's words are long: the picture leaves the room they need on the side they are on.
    expect(Math.max(bounds.x0, 600 - bounds.x1)).toBeGreaterThan(150);
    const tags = sketchLayoutTags(sketchTagEntries(shapesOf(b), v, (bounds.x0 + bounds.x1) / 2, 300), {
      w: 600,
      h: 400,
    });
    expect(tags.map((t) => t.text).sort()).toEqual(['Raspberry Pi 4 Model B', 'USB']);
  });

  it('points a callout on a board at its edge on the side it goes to, and one on a tall part at the middle of its top', () => {
    const b = sketchOf(sk([board, { type: 'box', x: 30, y: 20, z: 2, w: 10, d: 10, h: 12, tag: 'Tall' }]));
    const v = viewOf(b);
    const shapes = shapesOf(b);
    const bounds = sketchSceneBounds(shapes, v);
    const entries = sketchTagEntries(shapes, v, (bounds.x0 + bounds.x1) / 2, 300);
    const at = (name: string) => entries.find((e) => e.text === name) as (typeof entries)[number];
    const boardShape = shapes.find((s) => s.tag === 'Board') as SketchShape;
    const top = sketchBoxFaces(boardShape, v).faces.find((f) => f.shade === 'top');
    const middle = (top?.pts.reduce((a, p) => a + p[0], 0) ?? 0) / 4;
    // Well away from the middle of the board, towards the end it goes to, and still on the board.
    expect(Math.abs(at('Board').ax - middle)).toBeGreaterThan(20);
    const xs = (top?.pts ?? []).map((p) => p[0]);
    expect(at('Board').ax).toBeGreaterThan(Math.min(...xs));
    expect(at('Board').ax).toBeLessThan(Math.max(...xs));
    // The tall part's callout is the middle of its own top, as before.
    const tall = shapes.find((s) => s.tag === 'Tall') as SketchShape;
    const tallTop = sketchBoxFaces(tall, v).faces.find((f) => f.shade === 'top');
    expect(at('Tall').ax).toBeCloseTo((tallTop?.pts.reduce((a, p) => a + p[0], 0) ?? 0) / 4, 0);
  });

  it('refuses more than 24 tags and markup in one, and says its words and its tags as text', () => {
    const tagged = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ type: 'rect', x: 5 + i * 4, y: 5, w: 3, h: 3, tag: `T${i}` }));
    expect(notDrawn({ type: 'sketch', w: 200, h: 100, shapes: tagged(25) })).toMatch(/at most 24 tags/);
    expect(
      notDrawn({
        type: 'sketch',
        w: 200,
        h: 100,
        shapes: [{ type: 'rect', x: 1, y: 1, w: 5, h: 5, tag: '<b>x</b>' }],
      }),
    ).toMatch(/markup in its tag/);
    const b = sketchOf(
      sk([board, { type: 'box', x: 5, y: 5, w: 5, d: 5, h: 5, label: 'USB port', tag: 'USB' }]),
    );
    expect(sketchWords(b)).toEqual(expect.arrayContaining(['Board', 'USB', 'USB port']));
    expect(composeText(ok({ blocks: [b] }))).toContain('USB');
  });
});

describe('sketch grounds: a hairline pattern under the drawing', () => {
  const rect = { type: 'rect', x: 5, y: 5, w: 20, h: 20 };
  const flat = (extra: Record<string, unknown>) =>
    sketchOf({ type: 'sketch', w: 100, h: 100, shapes: [rect], ...extra });

  it('puts a drawing of solids on a blueprint unless it says otherwise, and a flat drawing on nothing', () => {
    expect(sketchOf(sk([board])).ground).toBe('blueprint');
    expect(sketchOf(sk([board], { ground: 'dots' })).ground).toBe('dots');
    // None is kept under solids, where it undoes the default; on a flat drawing it is the same as saying nothing.
    expect(sketchOf(sk([board], { ground: 'none' })).ground).toBe('none');
    expect(flat({}).ground).toBeUndefined();
    expect(flat({ ground: 'none' }).ground).toBeUndefined();
    expect(flat({ ground: 'grid' }).ground).toBe('grid');
  });

  it('keeps the four grounds and refuses a fifth, naming them', () => {
    for (const g of ['grid', 'blueprint', 'dots', 'ruler']) expect(flat({ ground: g }).ground).toBe(g);
    // What a model writes is read first (an odd word is no ground); a stored sketch that names one it cannot draw is refused.
    const bad = cleanSketch({ w: 100, h: 100, shapes: [rect], ground: 'plaid' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.why).toMatch(/ground is one of none, grid, blueprint, dots, ruler/);
  });

  it('reads what a model calls a background: graph paper, a plan, dotted, a scale, true, or a colour it cannot use', () => {
    const read = (bg: unknown) => flat({ background: bg }).ground;
    expect(read('graph paper')).toBe('grid');
    expect(read(true)).toBe('grid');
    expect(read('technical')).toBe('blueprint');
    expect(read('dot-grid')).toBe('dots');
    expect(read('ruler')).toBe('ruler');
    expect(read('#ffffff')).toBeUndefined();
    expect(sketchOf({ type: 'sketch', w: 100, h: 100, shapes: [rect], grid: true }).ground).toBe('grid');
  });

  it('holds a check of a stored sketch with a ground the same again', () => {
    const first = ok({ blocks: [sk([board], { ground: 'ruler' })] });
    const again = checkSurface({ kind: 'compose', spec: first });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.call.spec).toEqual(first);
  });
});

describe('sketch strokes and fills', () => {
  const flat = (shape: Record<string, unknown>) =>
    shapesOf(sketchOf({ type: 'sketch', w: 200, h: 100, shapes: [shape] }))[0] as SketchShape;

  it('keeps an arrowhead at the end, the start or both, and a dotted stroke', () => {
    const line = { type: 'line', x1: 10, y1: 10, x2: 90, y2: 10 };
    expect(flat({ ...line, arrow: true }).arrow).toBe(true);
    expect(flat({ ...line, arrow: 'start' }).arrow).toBe('start');
    expect(flat({ ...line, arrow: 'both' }).arrow).toBe('both');
    expect(flat({ ...line, arrowStart: true, arrowEnd: true }).arrow).toBe('both');
    expect(flat({ ...line }).arrow).toBeUndefined();
    expect(flat({ ...line, dash: 'dot' }).dash).toBe('dot');
    expect(flat({ ...line, dotted: true }).dash).toBe('dot');
    expect(flat({ ...line, dashed: true }).dash).toBe(true);
  });

  it('keeps linear and radial fills and reads gradient and sphere as them', () => {
    const c = { type: 'circle', cx: 50, cy: 50, r: 20 };
    expect(flat({ ...c, fill: 'radial' }).fill).toBe('radial');
    expect(flat({ ...c, fill: 'linear' }).fill).toBe('linear');
    expect(flat({ ...c, fill: 'gradient' }).fill).toBe('linear');
    expect(flat({ ...c, fill: 'sphere' }).fill).toBe('radial');
    expect(notDrawn({ type: 'sketch', w: 100, h: 100, shapes: [{ ...c, fill: 7 }] })).toMatch(
      /the fills are none, soft, solid, linear, radial/,
    );
  });
});
