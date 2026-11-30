/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: reading what models write first
 *  Ref      |  roadmap DI1, GU1 (CMP1, CMP1c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A model's first try at a drawing is read as ours before
 *           |  it is checked: svg or drawing as the type, elements for
 *           |  shapes, width and height, colour names, a stray fill
 *           |  colour, a cube for a box, a position written as a list.
 *  How      |  `normaliseSketch` returns a block in our words and notes
 *           |  what it read as what; `cleanSketch` (compose-sketch.ts)
 *           |  still checks every number and word after it.
 *  Note     |  A `box` with no depth in a sketch with no solid in it is
 *           |  a flat rectangle, as it always was.
 * ------------------------------------------------------------------
 */

import {
  arr,
  isObj,
  num,
  type Raw,
  SKETCH_FILLS,
  SKETCH_SHAPES,
  type SketchShapeType,
  type SketchTone,
} from './compose-sketch-spec';

const SHAPE_NAMES: Record<string, SketchShapeType> = {
  rectangle: 'rect',
  square: 'rect',
  roundrect: 'rect',
  oval: 'ellipse',
  dot: 'circle',
  point: 'circle',
  disc: 'circle',
  disk: 'circle',
  segment: 'line',
  arrow: 'line',
  connector: 'line',
  edge: 'line',
  polygon: 'poly',
  polyline: 'poly',
  triangle: 'poly',
  label: 'text',
  caption: 'text',
  tspan: 'text',
  words: 'text',
  string: 'text',
  cube: 'box',
  cuboid: 'box',
  block: 'box',
  prism: 'box',
  box3d: 'box',
  isobox: 'box',
  slab: 'box',
  cylinder3d: 'cylinder',
  cyl: 'cylinder',
  pillar: 'cylinder',
  column: 'cylinder',
  tube: 'cylinder',
  can: 'cylinder',
  group: 'g',
  transform: 'g',
  layer: 'g',
  array: 'repeat',
  loop: 'repeat',
  copies: 'repeat',
  row: 'repeat',
};

const TONE_WORDS: [RegExp, SketchTone][] = [
  [/^(ink|black|dark|default|currentcolor|foreground|text|white|primary_ink)$/, 'ink'],
  [
    /^(muted|grey|gray|silver|dim|faint|light|lightgrey|lightgray|darkgrey|darkgray|neutral|secondary)$/,
    'muted',
  ],
  [/^(accent|purple|violet|indigo|teal|cyan|aqua|pink|magenta|brand|highlight|series)$/, 'accent'],
  [/^(info|blue|navy|sky|azure|lightblue|darkblue)$/, 'info'],
  [/^(success|ok|good|green|lime|emerald|positive|done|lightgreen|darkgreen)$/, 'success'],
  [/^(warn|warning|amber|yellow|orange|caution)$/, 'warn'],
  [/^(danger|error|red|crimson|bad|critical|negative|failed|fail|maroon)$/, 'danger'],
  [/^(gold|golden|bronze)$/, 'gold'],
];

/** The tone nearest a colour a model wrote: a name, #rgb, #rrggbb or rgb(). Undefined when it is not a colour at all. */
export function toneFromColour(v: unknown): SketchTone | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '');
  for (const [re, tone] of TONE_WORDS) if (re.test(t)) return tone;
  let rgb: [number, number, number] | undefined;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (hex) {
    const h = hex[1] as string;
    const f = h.length === 3 ? [...h].map((x) => x + x) : (h.match(/../g) as string[]);
    rgb = [
      Number.parseInt(f[0] as string, 16),
      Number.parseInt(f[1] as string, 16),
      Number.parseInt(f[2] as string, 16),
    ];
  }
  const fn = /^rgba?\((\d+),(\d+),(\d+)/.exec(t);
  if (fn) rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  if (!rgb) return undefined;
  const [r, g, b] = rgb.map((x) => x / 255) as [number, number, number];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const sat = mx === 0 ? 0 : (mx - mn) / mx;
  if (sat < 0.18) return mx < 0.45 ? 'ink' : 'muted';
  const d = mx - mn;
  let hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 340) return 'danger';
  if (hue < 42) return mx > 0.6 && sat > 0.6 && hue > 36 ? 'gold' : 'warn';
  if (hue < 70) return 'warn';
  if (hue < 165) return 'success';
  if (hue < 255) return 'info';
  return 'accent';
}

const first = (o: Raw, keys: readonly string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

const LIST_KEYS = [
  'shapes',
  'elements',
  'items',
  'children',
  'objects',
  'parts',
  'drawing',
  'content',
  'body',
];

/** A triple a model wrote as a list or as { x, y, z } (or w, d, h): the three numbers, or undefined. */
function triple(v: unknown, keys: [string, string, string]): [unknown, unknown, unknown] | undefined {
  if (Array.isArray(v) && v.length >= 2) return [v[0], v[1], v[2]];
  if (isObj(v)) return [v[keys[0]] ?? v.x ?? v.w, v[keys[1]] ?? v.y ?? v.d, v[keys[2]] ?? v.z ?? v.h];
  return undefined;
}

/** True when a shape, or anything inside it, is written as a solid: a depth, a z, a name like cube. */
function writtenAsSolid(raw: unknown): boolean {
  if (!isObj(raw)) return false;
  const name = String(first(raw, ['type', 'shape', 'kind', 'tag', 'element']) ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (/^(cube|cuboid|prism|box3d|isobox|slab|cylinder|cylinder3d|cyl|pillar|column|tube|can)$/.test(name))
    return true;
  if (name === 'box' && first(raw, ['d', 'depth', 'length', 'z']) !== undefined) return true;
  if (name === 'box' && (Array.isArray(raw.size) ? raw.size.length === 3 : false)) return true;
  return arr(first(raw, LIST_KEYS)).some(writtenAsSolid);
}

/** One shape read as ours: names, sizes, colours and the lines of a text or a line written another way. */
function normShape(raw: unknown, notes: string[], solid: boolean): unknown {
  if (!isObj(raw)) return raw;
  const o: Raw = { ...raw };
  const nameRaw = String(first(o, ['type', 'shape', 'kind', 'tag', 'element']) ?? '').toLowerCase();
  const key = nameRaw.replace(/[\s_-]+/g, '');
  let type: string = (SKETCH_SHAPES as readonly string[]).includes(key) ? key : (SHAPE_NAMES[key] ?? nameRaw);
  if (!nameRaw)
    type = o.text !== undefined || o.content !== undefined ? 'text' : o.points ? 'poly' : o.d ? 'path' : '';
  // A box with no depth, in a drawing with no solid in it, is the flat rectangle it always was.
  if (type === 'box' && !solid && first(o, ['d', 'depth', 'length', 'z']) === undefined) type = 'rect';
  if (type !== nameRaw && nameRaw) notes.push(`${nameRaw} read as ${type}`);
  o.type = type;
  if (key === 'polygon' || key === 'triangle') o.closed = o.closed ?? true;
  if (key === 'arrow') o.arrow = o.arrow ?? true;
  // `tag` named a shape's kind in some drawings (svg tag); it is the callout's words here, so it is kept only as words.
  for (const k of ['shape', 'kind', 'element']) if (k !== 'type') delete o[k];
  if (typeof o.tag !== 'string' || (SKETCH_SHAPES as readonly string[]).includes(String(o.tag).toLowerCase()))
    o.tag = first(o, ['callout', 'annotation', 'pointer']);
  // Colour: `tone`, or a colour name or hex a model wrote as `color`, `colour`, `stroke` or `fill`.
  const colourIn = first(o, ['tone', 'color', 'colour', 'stroke']);
  if (colourIn !== undefined && !/^(none|transparent|inherit|unset)$/i.test(String(colourIn).trim())) {
    const mapped = toneFromColour(colourIn);
    if (typeof colourIn === 'string' && mapped && mapped !== colourIn.toLowerCase())
      notes.push(`${colourIn} read as ${mapped}`);
    o.tone = mapped ?? colourIn;
  }
  if (o.fill !== undefined) {
    const f = o.fill;
    if (f === true) o.fill = 'soft';
    else if (f === false) o.fill = 'none';
    else if (typeof f === 'string') {
      const low = f.trim().toLowerCase();
      if ((SKETCH_FILLS as readonly string[]).includes(low)) o.fill = low;
      else if (/^(transparent|nofill|clear|empty|unfilled)$/.test(low)) o.fill = 'none';
      else if (/^(filled|full|opaque|dense)$/.test(low)) o.fill = 'solid';
      else if (/^(gradient|lineargradient|shaded|shading|sheen)$/.test(low)) o.fill = 'linear';
      else if (/^(radialgradient|sphere|spherical|glow|round)$/.test(low)) o.fill = 'radial';
      else {
        o.fill = 'soft';
        const t = toneFromColour(low);
        if (t && (o.tone === undefined || o.tone === 'ink')) o.tone = t;
        notes.push(`the fill colour ${f.slice(0, 20)} read as a soft fill`);
      }
    }
  }
  for (const k of ['color', 'colour', 'stroke']) delete o[k];
  if (o.dash === undefined) {
    const d = first(o, ['dashed', 'dotted', 'strokeDasharray', 'stroke_dasharray', 'dasharray']);
    if (d === true || (typeof d === 'string' && d !== 'none' && d !== '') || (typeof d === 'number' && d > 0))
      o.dash = true;
  }
  if (o.dotted === true || (typeof o.dash === 'string' && /^dot/i.test(o.dash))) o.dash = 'dot';
  else if (typeof o.dash === 'string') o.dash = o.dash !== 'none';
  else if (typeof o.dash === 'number') o.dash = o.dash !== 0;
  if (o.depth === undefined) {
    const d = first(o, ['elevation', 'raise', 'z']);
    if (typeof d === 'number' && type !== 'box' && type !== 'cylinder') o.depth = d;
    else if (o.shadow === true || o.raised === true || o['3d'] === true) o.depth = 1;
  }
  if (o.group === undefined) o.group = first(o, ['layer', 'step']);
  if (typeof o.group === 'number') o.group = String(o.group);
  if (o.label === undefined && type !== 'text')
    o.label = first(o, ['aria-label', 'ariaLabel', 'title', 'alt', 'name']);
  if (type === 'rect') {
    o.w = first(o, ['w', 'width']);
    o.h = first(o, ['h', 'height']);
    o.r = first(o, ['r', 'rx', 'radius', 'rounded', 'cornerRadius']);
    if (o.r === true) o.r = 4;
  }
  if (type === 'box') {
    const at = triple(first(o, ['position', 'pos', 'origin', 'at', 'corner']), ['x', 'y', 'z']);
    if (at) [o.x, o.y, o.z] = at;
    const size = triple(first(o, ['size', 'dimensions', 'dims']), ['w', 'd', 'h']);
    if (size) [o.w, o.d, o.h] = size;
    o.w = first(o, ['w', 'width', 'sx']);
    o.d = first(o, ['d', 'depth', 'length', 'l', 'sy']);
    o.h = first(o, ['h', 'height', 'sz']);
    if (o.z === undefined) o.z = first(o, ['elevation', 'base']);
  }
  if (type === 'cylinder') {
    const at = triple(first(o, ['position', 'pos', 'origin', 'at', 'center', 'centre']), ['x', 'y', 'z']);
    if (at) [o.x, o.y, o.z] = at;
    o.x = first(o, ['x', 'cx']);
    o.y = first(o, ['y', 'cy']);
    o.r = first(o, ['r', 'radius']);
    if (o.r === undefined && num(o.diameter) !== undefined) o.r = (num(o.diameter) as number) / 2;
    o.h = first(o, ['h', 'height', 'length']);
    if (o.z === undefined) o.z = first(o, ['elevation', 'base']);
  }
  if (type === 'circle') {
    o.cx = first(o, ['cx', 'x', 'centerX']);
    o.cy = first(o, ['cy', 'y', 'centerY']);
    o.r = first(o, ['r', 'radius']);
    if (o.r === undefined && num(o.diameter) !== undefined) o.r = (num(o.diameter) as number) / 2;
    if (Array.isArray(o.center)) {
      o.cx = o.center[0];
      o.cy = o.center[1];
    }
  }
  if (type === 'ellipse') {
    o.cx = first(o, ['cx', 'x']);
    o.cy = first(o, ['cy', 'y']);
    if (Array.isArray(o.center)) {
      o.cx = o.center[0];
      o.cy = o.center[1];
    }
  }
  if (type === 'line') {
    const from = first(o, ['from', 'start', 'p1']);
    const to = first(o, ['to', 'end', 'p2']);
    if (Array.isArray(from)) [o.x1, o.y1] = from;
    else if (isObj(from)) [o.x1, o.y1] = [from.x, from.y];
    if (Array.isArray(to)) [o.x2, o.y2] = to;
    else if (isObj(to)) [o.x2, o.y2] = [to.x, to.y];
    const a = first(o, ['arrow', 'arrowhead', 'arrowEnd', 'directed']);
    const twoWay = o.doubleArrow === true || o.bidirectional === true || a === 'both';
    const atStart = twoWay || o.arrowStart === true || o.startArrow === true || a === 'start';
    const atEnd = twoWay || a === true || a === 'end' || a === 'true' || o.arrowEnd === true;
    if (atStart && atEnd) o.arrow = 'both';
    else if (atStart) o.arrow = 'start';
    else if (atEnd) o.arrow = true;
    else if (a !== undefined) o.arrow = false;
  }
  if (type === 'poly') {
    o.points = first(o, ['points', 'vertices', 'coords', 'path']);
    if (o.closed === undefined && (key === 'polygon' || key === 'triangle')) o.closed = true;
  }
  if (type === 'path') o.d = first(o, ['d', 'path', 'data', 'commands']);
  if (type === 'g' || type === 'repeat') {
    const inner = first(o, LIST_KEYS);
    o.shapes = arr(inner).map((s) => normShape(s, notes, solid));
    for (const k of LIST_KEYS) if (k !== 'shapes') delete o[k];
  }
  if (type === 'text') {
    o.text = first(o, ['text', 'content', 'value', 'string', 'label', 'caption']);
    const fs = first(o, ['size', 'fontSize', 'font_size', 'fontsize']);
    if (typeof fs === 'number') o.size = fs <= 13 ? 's' : fs <= 19 ? 'm' : 'l';
    else if (typeof fs === 'string') {
      const low = fs.toLowerCase();
      const n = num(low);
      o.size = /^(s|sm|small|xs|tiny)$/.test(low)
        ? 's'
        : /^(l|lg|large|xl|big|title)$/.test(low)
          ? 'l'
          : n !== undefined
            ? n <= 13
              ? 's'
              : n <= 19
                ? 'm'
                : 'l'
            : 'm';
    }
    const an = first(o, ['anchor', 'textAnchor', 'text_anchor', 'align', 'textAlign']);
    if (typeof an === 'string')
      o.anchor = /^(left|start)$/i.test(an)
        ? 'start'
        : /^(right|end)$/i.test(an)
          ? 'end'
          : /^(center|centre|middle)$/i.test(an)
            ? 'middle'
            : an;
    const wt = first(o, ['weight', 'fontWeight', 'font_weight', 'bold']);
    if (
      wt === true ||
      (typeof wt === 'string' && /^(bold|strong|[6-9]00)$/.test(wt)) ||
      (typeof wt === 'number' && wt >= 600)
    )
      o.weight = 'bold';
    else delete o.weight;
    if (o.label === o.text) delete o.label;
  }
  return o;
}

/** A sketch block in the words models use, read as ours: the type, the list of shapes, the canvas size. */
export function normaliseSketch(o: Raw, notes: string[]): Raw {
  const out: Raw = { ...o, type: 'sketch' };
  let w = first(o, ['w', 'width']);
  let h = first(o, ['h', 'height']);
  const vb = first(o, ['viewBox', 'viewbox', 'view_box']);
  const parts = Array.isArray(vb) ? vb : typeof vb === 'string' ? vb.split(/[\s,]+/) : [];
  if (parts.length === 4) {
    w = w ?? parts[2];
    h = h ?? parts[3];
    notes.push('the viewBox read as w and h');
  }
  if (isObj(o.size)) {
    w = w ?? o.size.w ?? o.size.width;
    h = h ?? o.size.h ?? o.size.height;
  } else if (Array.isArray(o.size) && o.size.length === 2) {
    w = w ?? o.size[0];
    h = h ?? o.size[1];
  }
  // A canvas written in words or percent has no size we can read: it takes the usual one.
  out.w = num(w) ?? (w === undefined ? 400 : w);
  out.h = num(h) ?? (h === undefined ? 300 : h);
  const list = first(o, LIST_KEYS);
  if (o.shapes === undefined && list !== undefined) notes.push('elements read as shapes');
  const items = arr(list);
  const solid = o.view !== undefined || o.projection !== undefined || items.some(writtenAsSolid);
  out.shapes = items.map((s) => normShape(s, notes, solid));
  if (o.view === undefined && o.projection !== undefined) out.view = o.projection;
  // The ground under the drawing: graph paper, a blueprint, dots or a ruler, or whatever else a model calls a background.
  const bg = first(o, ['ground', 'background', 'backdrop', 'pattern', 'paper', 'bg', 'grid']);
  if (bg !== undefined) {
    const word = typeof bg === 'string' ? bg.toLowerCase().replace(/[\s_-]+/g, '') : '';
    const g =
      bg === true
        ? 'grid'
        : /^(grid|graph|graphpaper|squared|squares|paper|lines)$/.test(word)
          ? 'grid'
          : /^(blueprint|plan|technical|drafting|cyanotype)$/.test(word)
            ? 'blueprint'
            : /^(dots|dotted|dotgrid|stipple)$/.test(word)
              ? 'dots'
              : /^(ruler|rulers|scale|measure|measured|ticks)$/.test(word)
                ? 'ruler'
                : 'none';
    out.ground = g;
    if (word && g === 'none' && !/^(none|plain|clear|transparent)$/.test(word))
      notes.push(`the background ${word.slice(0, 20)} read as no ground`);
  }
  for (const k of ['background', 'backdrop', 'pattern', 'paper', 'bg', 'grid']) delete out[k];
  for (const k of [
    'viewBox',
    'viewbox',
    'view_box',
    'width',
    'height',
    'elements',
    'items',
    'children',
    'objects',
    'parts',
    'drawing',
    'content',
    'body',
    'size',
    'projection',
  ])
    delete out[k];
  if (typeof out.title !== 'string' && out.title !== undefined) delete out.title;
  return out;
}
