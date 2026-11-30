/**
 * ------------------------------------------------------------------
 *  Title    |  compose: the sketch block, a safe vector drawing
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts tests
 * ------------------------------------------------------------------
 *  Purpose  |  Prove one general drawing block is checked through the
 *           |  real checker: a 555 pinout passes, a bad path command,
 *           |  too many shapes, an unknown tone and markup in text are
 *           |  each not drawn with a plain reason, and the shapes
 *           |  models write first are read as ours.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  COMPOSE_INFO,
  COMPOSE_TYPES,
  COMPOSE_USE,
  type ComposeBlock,
  type ComposeSpec,
  checkSurface,
  composeText,
  estimateTokens,
  normaliseSurfaceCall,
  SKETCH_LIMITS,
  type SketchShape,
  surfaceGuide,
} from '../src';
import { cleanSketch, parsePath, toneFromColour } from '../src/surface-kinds/compose-sketch';

const check = (spec: unknown, ctx = {}) =>
  checkSurface(normaliseSurfaceCall({ kind: 'compose', spec }).call, ctx);
const ok = (spec: unknown): ComposeSpec => {
  const c = check(spec);
  if (!c.ok) throw new Error(c.problems.map((p) => p.message).join('; '));
  return c.call.spec as ComposeSpec;
};
const sketchOf = (spec: unknown): ComposeBlock => {
  const b = ok(spec).blocks.find((x) => x.type === 'sketch');
  if (!b) throw new Error('no sketch block was kept');
  return b;
};
/** A sketch beside a line of words, so a refused sketch shows as text and the card still draws. */
const beside = (sk: unknown) => ({ blocks: [{ type: 'text', text: 'Pinout' }, sk] });
const notDrawn = (sk: unknown): string => {
  const t = ok(beside(sk)).blocks.find((b) => b.problem === true);
  if (!t) throw new Error('the sketch was drawn');
  return String(t.text);
};

/** An 8-pin DIP (a 555 timer): a raised body with a notch, four pins a side, each labelled. */
const CHIP_555 = (() => {
  const names = ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THRES', 'DISCH', 'VCC'];
  const shapes: Record<string, unknown>[] = [
    {
      type: 'rect',
      x: 110,
      y: 20,
      w: 100,
      h: 180,
      r: 6,
      fill: 'soft',
      tone: 'info',
      depth: 2,
      label: '555 timer body',
      group: 'body',
    },
    { type: 'path', d: 'M 140 20 A 20 20 0 0 0 180 20', tone: 'info', group: 'body' },
    { type: 'text', x: 160, y: 118, text: '555', size: 'l', anchor: 'middle', weight: 'bold', group: 'body' },
  ];
  names.forEach((name, i) => {
    const left = i < 4;
    const y = left ? 44 + i * 44 : 44 + (7 - i) * 44;
    shapes.push(
      {
        type: 'rect',
        x: left ? 80 : 210,
        y: y - 7,
        w: 30,
        h: 14,
        fill: 'solid',
        tone: 'muted',
        depth: 1,
        label: `Pin ${i + 1}, ${name}`,
        group: 'pins',
      },
      {
        type: 'text',
        x: left ? 72 : 248,
        y: y + 4,
        text: name,
        size: 's',
        anchor: left ? 'end' : 'start',
        group: 'pins',
      },
      {
        type: 'text',
        x: left ? 118 : 202,
        y: y + 4,
        text: String(i + 1),
        size: 's',
        anchor: left ? 'start' : 'end',
        tone: 'muted',
        group: 'pins',
      },
    );
  });
  return { type: 'sketch', title: 'Pins of a 555 timer', w: 320, h: 220, shapes };
})();

describe('sketch: a drawing the checker accepts', () => {
  it('keeps a 555-style chip sketch whole, with its tones, depth and groups', () => {
    const b = sketchOf({ title: 'A 555 timer', blocks: [CHIP_555] });
    const shapes = b.shapes as SketchShape[];
    expect(b.w).toBe(320);
    expect(b.h).toBe(220);
    expect(b.title).toBe('Pins of a 555 timer');
    expect(shapes.filter((s) => s.type === 'rect')).toHaveLength(9);
    expect(shapes.filter((s) => s.type === 'text').map((s) => s.text)).toContain('VCC');
    expect(shapes[0]).toMatchObject({ type: 'rect', fill: 'soft', tone: 'info', depth: 2, group: 'body' });
    // The path was written again from numbers: capitals, spaces, an arc with its flags.
    expect(shapes[1]?.d).toBe('M 140 20 A 20 20 0 0 0 180 20');
  });

  it('holds a check of a stored sketch the same again', () => {
    const first = ok({ blocks: [CHIP_555] });
    const again = checkSurface({ kind: 'compose', spec: first });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.call.spec).toEqual(first);
  });

  it('is a block type, named in the guide with an example that passes', () => {
    expect(COMPOSE_TYPES).toContain('sketch');
    expect(surfaceGuide('compose')).toContain('sketch{w,h');
    const m = /e\.g\. (\{"type":"sketch".*\]\})/.exec(COMPOSE_INFO.guide);
    expect(m).not.toBeNull();
    const eg = JSON.parse(m?.[1] as string);
    // A board and a repeat of ten pins: laid out, that is eleven shapes, back to front, in a view fitted to the canvas.
    const b = sketchOf({ blocks: [eg] });
    expect(b.shapes).toHaveLength(11);
    expect(b.view).toMatchObject({ yaw: 45, pitch: 35 });
    expect((b.shapes as SketchShape[]).filter((s) => s.tag)).toHaveLength(1);
  });

  it('names the solids, repeat, g, tag and the new fills in the guide, and a line the tool description carries', () => {
    const g = surfaceGuide('compose');
    for (const w of [
      'box{x,y,z,w,d,h}',
      'cylinder{x,y,z,r,h}',
      'repeat{count',
      'g{x,y,scale,rotate',
      'tag',
      'radial',
    ])
      expect(g, w).toContain(w);
    expect(COMPOSE_USE).toContain('3D');
  });

  it('adds under 60 tokens to the line the tool description carries', () => {
    const before =
      'compose {title?, blocks [{type, ...props, children?}]}: a card you lay out yourself, ONLY when no kind above fits; then use it freely (see its guide)';
    expect(estimateTokens(COMPOSE_USE) - estimateTokens(before)).toBeLessThan(60);
  });

  it('says its words and its labels as text, for a client that cannot draw it', () => {
    const t = composeText(ok({ blocks: [CHIP_555] }));
    expect(t).toContain('Pins of a 555 timer');
    expect(t).toContain('THRES');
    expect(t).toContain('Pin 8, VCC');
  });

  it('clamps a coordinate to the canvas and a little past it, never further', () => {
    const b = sketchOf({
      blocks: [
        {
          type: 'sketch',
          w: 100,
          h: 100,
          shapes: [
            { type: 'rect', x: -400, y: 90, w: 900, h: 900 },
            { type: 'text', x: 5000, y: 1, text: 'edge' },
          ],
        },
      ],
    });
    const [r, t] = b.shapes as SketchShape[];
    expect(r?.x).toBe(-SKETCH_LIMITS.overflow);
    expect((r?.x as number) + (r?.w as number)).toBeLessThanOrEqual(100 + SKETCH_LIMITS.overflow);
    expect((r?.y as number) + (r?.h as number)).toBeLessThanOrEqual(100 + SKETCH_LIMITS.overflow);
    expect(t?.x).toBe(100 + SKETCH_LIMITS.overflow);
  });
});

describe('sketch: what is not drawn, and why in plain words', () => {
  const rect = { type: 'rect', x: 1, y: 1, w: 10, h: 10 };
  const sk = (shapes: unknown[], extra: Record<string, unknown> = {}) => ({
    type: 'sketch',
    w: 100,
    h: 100,
    shapes,
    ...extra,
  });

  it('refuses a path command it does not draw, and relative letters', () => {
    expect(notDrawn(sk([{ type: 'path', d: 'M 10 10 S 20 20 30 30' }]))).toMatch(
      /"S" is not drawn; use only M, L, H, V, C, Q, A and Z/,
    );
    expect(notDrawn(sk([{ type: 'path', d: 'M 10 10 l 5 5' }]))).toMatch(/lowercase.*capital L/);
    expect(notDrawn(sk([{ type: 'path', d: 'M 10 10 L 20' }]))).toMatch(/L needs 2 numbers/);
    expect(notDrawn(sk([{ type: 'path', d: 'L 10 10' }]))).toMatch(/starts with M/);
    expect(notDrawn(sk([{ type: 'path', d: 'M 10 10 L 20 %' }]))).toMatch(/not a number or a path command/);
  });

  it('refuses more shapes than the cap, naming the cap and the count', () => {
    const shapes = Array.from({ length: SKETCH_LIMITS.shapes + 1 }, () => rect);
    expect(notDrawn(sk(shapes))).toMatch(
      new RegExp(`at most ${SKETCH_LIMITS.shapes} shapes and this has ${SKETCH_LIMITS.shapes + 1}`),
    );
    expect(sketchOf(beside(sk(shapes.slice(0, SKETCH_LIMITS.shapes)))).shapes).toHaveLength(
      SKETCH_LIMITS.shapes,
    );
  });

  it('refuses a tone outside the closed list and names the list', () => {
    const why = notDrawn(sk([{ ...rect, tone: 'banana' }]));
    expect(why).toMatch(/shape 1 \(rect\) has the tone "banana"/);
    expect(why).toContain('ink, muted, accent, info, success, warn, danger, gold');
  });

  it('refuses markup in text and in a label, but reads Markdown marks as words', () => {
    expect(notDrawn(sk([{ type: 'text', x: 5, y: 5, text: '<script>alert(1)</script>' }]))).toMatch(
      /markup in its text/,
    );
    expect(notDrawn(sk([{ type: 'text', x: 5, y: 5, text: 'a <b>bold</b> pin' }]))).toMatch(
      /markup in its text/,
    );
    expect(notDrawn(sk([{ ...rect, label: '<img src=x onerror=1>' }]))).toMatch(/markup in its label/);
    expect(notDrawn(sk([{ type: 'text', x: 5, y: 5, text: 'javascript:alert(1)' }]))).toMatch(/markup/);
    const b = sketchOf(beside(sk([{ type: 'text', x: 5, y: 5, text: '**VCC** and x < 5' }])));
    expect((b.shapes as SketchShape[])[0]?.text).toBe('VCC and x < 5');
  });

  it('refuses a canvas out of range and a shape it has no name for', () => {
    expect(notDrawn(sk([rect], { w: 2000 }))).toMatch(/40 to 800 units/);
    expect(notDrawn(sk([rect], { h: 10 }))).toMatch(/40 to 800 units/);
    expect(notDrawn(sk([{ type: 'star', x: 1 }]))).toMatch(
      /shape 1 is "star", which is not drawn \(rect, circle/,
    );
    expect(notDrawn(sk([{ type: 'rect', x: 1, y: 1 }]))).toMatch(/needs a number for w, h/);
    expect(notDrawn(sk([]))).toMatch(/needs shapes/);
  });

  it('a card with only a refused sketch is refused with the usual reason', () => {
    const c = check({
      blocks: [{ type: 'sketch', w: 100, h: 100, shapes: [{ type: 'path', d: 'M 1 1 Z Z 5' }] }],
    });
    expect(c.ok).toBe(false);
  });

  it('carries no raw SVG, links or scripts: unknown keys are not kept', () => {
    const b = sketchOf(
      beside(
        sk([
          {
            ...rect,
            href: 'https://evil.example',
            onclick: 'x()',
            style: 'fill:red',
            xlink: 'x',
            raw: '<svg onload=1>',
          },
        ]),
      ),
    );
    expect(Object.keys((b.shapes as SketchShape[])[0] as object).sort()).toEqual([
      'h',
      'type',
      'w',
      'x',
      'y',
    ]);
    expect(notDrawn(sk([{ type: 'foreignObject', x: 1, y: 1 }]))).toMatch(
      /"foreignobject", which is not drawn/,
    );
    expect(notDrawn(sk([{ type: 'image', x: 1, y: 1 }]))).toMatch(/"image", which is not drawn/);
  });
});

describe('sketch: path parser', () => {
  const c = { w: 100, h: 100 };
  it('writes a path again from numbers, with implicit repeats', () => {
    expect(parsePath('M10,10 L20,20 30,30 H50 V60 Z', c)).toEqual({
      ok: true,
      d: 'M 10 10 L 20 20 L 30 30 H 50 V 60 Z',
    });
    expect(parsePath('M 0 0 C 10 10 20 10 30 0 Q 40 20 50 0 A 5 5 0 1 1 60 0', c)).toEqual({
      ok: true,
      d: 'M 0 0 C 10 10 20 10 30 0 Q 40 20 50 0 A 5 5 0 1 1 60 0',
    });
    // a second pair after M is a line
    expect(parsePath('M 1 1 2 2', c)).toEqual({ ok: true, d: 'M 1 1 L 2 2' });
  });
  it('rejects the rest', () => {
    for (const d of [
      '',
      'M 1',
      'M 1 1 Z 3',
      'M 1 1 T 3 3',
      'M 1 1 L 1e999 2',
      'M 1 1 L 2 2 <',
      'M 1 1 a 1 1 0 0 0 5 5',
    ]) {
      expect(parsePath(d, c).ok, d).toBe(false);
    }
  });
});

describe('sketch: the shapes a model writes first', () => {
  const read = (block: Record<string, unknown>) => sketchOf({ blocks: [block] });
  it('reads svg or drawing as the type, elements for shapes, and width and height', () => {
    for (const type of ['svg', 'drawing', 'diagram']) {
      const b = read({
        type,
        width: '300px',
        height: 200,
        elements: [{ type: 'rectangle', x: 10, y: 10, width: 50, height: 30, radius: 4 }],
      });
      expect(b.type).toBe('sketch');
      expect(b.w).toBe(300);
      expect(b.h).toBe(200);
      expect((b.shapes as SketchShape[])[0]).toMatchObject({ type: 'rect', w: 50, h: 30, r: 4 });
    }
  });

  it('reads a viewBox, a polygon, a polyline of strings, an arrow, a circle by radius and centre', () => {
    const b = read({
      type: 'svg',
      viewBox: '0 0 240 120',
      shapes: [
        { shape: 'polygon', points: '10,10 50,10 30,40' },
        { type: 'polyline', points: [10, 10, 20, 20, 30, 10] },
        { type: 'arrow', from: [10, 50], to: [90, 50] },
        { type: 'dot', x: 100, y: 60, radius: 5 },
        { type: 'oval', cx: 50, cy: 80, rx: 20, ry: 10 },
        { type: 'label', x: 5, y: 110, content: 'Sun', fontSize: 22, textAnchor: 'middle', fontWeight: 700 },
      ],
    });
    expect([b.w, b.h]).toEqual([240, 120]);
    const s = b.shapes as SketchShape[];
    expect(s[0]).toMatchObject({
      type: 'poly',
      closed: true,
      points: [
        [10, 10],
        [50, 10],
        [30, 40],
      ],
    });
    expect(s[1]).toMatchObject({
      type: 'poly',
      points: [
        [10, 10],
        [20, 20],
        [30, 10],
      ],
    });
    expect(s[2]).toMatchObject({ type: 'line', x1: 10, y1: 50, x2: 90, y2: 50, arrow: true });
    expect(s[3]).toMatchObject({ type: 'circle', cx: 100, cy: 60, r: 5 });
    expect(s[4]).toMatchObject({ type: 'ellipse', rx: 20, ry: 10 });
    expect(s[5]).toMatchObject({ type: 'text', text: 'Sun', size: 'l', anchor: 'middle', weight: 'bold' });
  });

  it('maps colour names and hex to the nearest tone', () => {
    const cases: [string, string][] = [
      ['red', 'danger'],
      ['green', 'success'],
      ['blue', 'info'],
      ['orange', 'warn'],
      ['yellow', 'warn'],
      ['gold', 'gold'],
      ['gray', 'muted'],
      ['black', 'ink'],
      ['purple', 'accent'],
      ['#ff0000', 'danger'],
      ['#00aa00', 'success'],
      ['#2255cc', 'info'],
      ['#888888', 'muted'],
      ['rgb(200, 30, 30)', 'danger'],
    ];
    for (const [colour, tone] of cases) {
      const b = read({
        type: 'sketch',
        w: 100,
        h: 100,
        shapes: [{ type: 'circle', cx: 50, cy: 50, r: 10, color: colour }],
      });
      expect((b.shapes as SketchShape[])[0]?.tone ?? 'ink', colour).toBe(tone === 'ink' ? 'ink' : tone);
    }
    expect(toneFromColour('banana')).toBeUndefined();
  });

  it('maps a stray fill colour to a soft fill, taking its tone when none was given', () => {
    const b = read({
      type: 'sketch',
      w: 100,
      h: 100,
      shapes: [
        { type: 'rect', x: 1, y: 1, w: 20, h: 20, fill: '#ffcc00' },
        { type: 'rect', x: 1, y: 30, w: 20, h: 20, fill: 'green', tone: 'info' },
        { type: 'rect', x: 1, y: 60, w: 20, h: 20, fill: 'transparent' },
        { type: 'rect', x: 1, y: 80, w: 10, h: 10, fill: true },
      ],
    });
    const s = b.shapes as SketchShape[];
    expect(s[0]).toMatchObject({ fill: 'soft', tone: 'warn' });
    expect(s[1]).toMatchObject({ fill: 'soft', tone: 'info' });
    expect(s[2]?.fill).toBeUndefined();
    expect(s[3]?.fill).toBe('soft');
  });

  it('still refuses a colour that is not a colour at all', () => {
    const r = cleanSketch({
      w: 100,
      h: 100,
      shapes: [{ type: 'rect', x: 1, y: 1, w: 5, h: 5, tone: 'banana' }],
    });
    expect(r.ok).toBe(false);
  });
});
