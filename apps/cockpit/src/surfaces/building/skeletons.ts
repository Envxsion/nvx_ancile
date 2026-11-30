/**
 * ------------------------------------------------------------------
 *  Title    |  The wireframes a surface is built from while it waits
 *  Ref      |  GEN1 · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One small drawing for each kind of surface (a form, a
 *           |  chart, a table, a plan and so on) and a generic one for
 *           |  until the kind is known, as plain data: a list of parts,
 *           |  each with a place, a shape and the beat it is drawn on.
 *  How      |  A part is a line of text (a bar), an outlined box, a
 *           |  filled box, a bar of a chart, a ring, a path, a toggle
 *           |  knob or a dropdown's panel. skeletonFor(kind) returns
 *           |  the parts and the height they need in a 320 wide
 *           |  drawing; SurfaceBuilding draws them and motion.ts
 *           |  decides how (if at all) they arrive. Nothing here is
 *           |  made by a model: the same kind always draws the same.
 *  Note     |  Beats count up in the order a person would build the
 *           |  thing: outline, then the words, then what opens.
 * ------------------------------------------------------------------
 */

export type PartType = 'line' | 'box' | 'fill' | 'bar' | 'ring' | 'path' | 'knob' | 'panel';

export interface Part {
  t: PartType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The beat this part is drawn on (0 is first). */
  at: number;
  /** A path's own geometry. */
  d?: string;
}

export interface Skeleton {
  /** The drawing's own name, which is the kind or "generic". */
  id: string;
  /** Height in a 320 wide drawing. */
  height: number;
  parts: Part[];
}

const line = (x: number, y: number, w: number, at: number): Part => ({ t: 'line', x, y, w, h: 5, at });
const box = (x: number, y: number, w: number, h: number, at: number): Part => ({ t: 'box', x, y, w, h, at });
const fill = (x: number, y: number, w: number, h: number, at: number): Part => ({
  t: 'fill',
  x,
  y,
  w,
  h,
  at,
});
const bar = (x: number, y: number, w: number, h: number, at: number): Part => ({ t: 'bar', x, y, w, h, at });
const ring = (cx: number, cy: number, r: number, at: number): Part => ({
  t: 'ring',
  x: cx - r,
  y: cy - r,
  w: r * 2,
  h: r * 2,
  at,
});
const path = (d: string, at: number): Part => ({ t: 'path', x: 0, y: 0, w: 0, h: 0, at, d });
/** A dropdown: the field draws, its chevron follows, then the list opens under it. */
const dropdown = (x: number, y: number, w: number, at: number): Part[] => [
  box(x, y, w, 22, at),
  path(`M${x + w - 18} ${y + 9} l5 5 l5 -5`, at + 1),
  { t: 'panel', x, y: y + 26, w, h: 34, at: at + 2 },
  line(x + 10, y + 34, w * 0.5, at + 3),
  line(x + 10, y + 46, w * 0.34, at + 3),
];
/** A toggle: the pill draws, then the knob slides over. */
const toggle = (x: number, y: number, at: number): Part[] => [
  box(x, y, 30, 16, at),
  { t: 'knob', x: x + 17, y: y + 3, w: 10, h: 10, at: at + 1 },
];

/** Every skeleton starts with the same header: a slot for the shapes that roll in, and a title bar. */
const HEAD: Part[] = [line(112, 18, 120, 0), box(256, 11, 56, 18, 1)];
export const HEAD_FRAME = { x: 8, y: 8, w: 84, h: 24 };

const body = (kind: string): { height: number; parts: Part[] } => {
  switch (kind) {
    case 'form':
      return {
        height: 204,
        parts: [
          line(8, 46, 64, 0),
          box(8, 56, 304, 22, 1),
          line(8, 88, 80, 2),
          ...dropdown(8, 98, 304, 3),
          ...toggle(8, 172, 8),
          line(46, 176, 90, 9),
          fill(232, 168, 80, 24, 10),
        ],
      };
    case 'choices':
      return {
        height: 164,
        parts: [
          line(8, 46, 200, 0),
          box(8, 60, 304, 26, 1),
          ring(24, 73, 6, 2),
          line(40, 71, 120, 2),
          box(8, 92, 304, 26, 3),
          ring(24, 105, 6, 4),
          line(40, 103, 150, 4),
          box(8, 124, 304, 26, 5),
          ring(24, 137, 6, 6),
          line(40, 135, 96, 6),
        ],
      };
    case 'chart':
      return {
        height: 168,
        parts: [
          path('M14 48 V146 H312', 0),
          ...[50, 78, 40, 92, 66, 84, 58].map((h, i) => bar(28 + i * 40, 146 - h, 24, h, 1 + i)),
          line(28, 156, 40, 8),
          line(80, 156, 56, 9),
        ],
      };
    case 'table':
      return {
        height: 176,
        parts: [
          box(8, 46, 304, 20, 0),
          line(16, 54, 56, 1),
          line(120, 54, 56, 1),
          line(224, 54, 56, 1),
          ...[0, 1, 2, 3, 4].flatMap((i): Part[] => [
            path(`M8 ${74 + i * 20} H312`, 2 + i),
            line(16, 82 + i * 20 - 3, 52 + ((i * 7) % 22), 2 + i),
            line(120, 82 + i * 20 - 3, 70 - ((i * 9) % 24), 2 + i),
            line(224, 82 + i * 20 - 3, 40 + ((i * 5) % 18), 2 + i),
          ]),
        ],
      };
    case 'plan':
      return {
        height: 176,
        parts: [0, 1, 2, 3].flatMap((i): Part[] => [
          ring(18, 56 + i * 30, 7, i * 2),
          ...(i < 3 ? [path(`M18 ${63 + i * 30} V${79 + i * 30}`, i * 2 + 1)] : []),
          line(36, 50 + i * 30, 190 - i * 24, i * 2 + 1),
          line(36, 62 + i * 30, 120, i * 2 + 1),
        ]),
      };
    case 'timeline':
      return {
        height: 148,
        parts: [
          path('M12 70 H312', 0),
          ...[40, 120, 200, 280].flatMap((x, i): Part[] => [
            ring(x, 70, 5, 1 + i),
            line(x - 20, 50, 40, 1 + i),
          ]),
          line(24, 90, 120, 5),
          line(96, 102, 160, 6),
          line(150, 114, 120, 7),
        ],
      };
    case 'figures':
      return {
        height: 108,
        parts: [0, 1, 2].flatMap((i): Part[] => [
          box(8 + i * 104, 46, 96, 56, i * 2),
          fill(16 + i * 104, 56, 52, 12, i * 2 + 1),
          line(16 + i * 104, 78, 40, i * 2 + 1),
        ]),
      };
    case 'compare':
      return {
        height: 164,
        parts: [
          box(8, 46, 148, 110, 0),
          box(164, 46, 148, 110, 1),
          line(18, 58, 70, 2),
          line(174, 58, 70, 3),
          line(18, 80, 110, 4),
          line(174, 80, 100, 5),
          line(18, 96, 90, 6),
          line(174, 96, 120, 7),
          line(18, 112, 100, 8),
          line(174, 112, 80, 9),
        ],
      };
    case 'diagram':
      return {
        height: 150,
        parts: [
          box(8, 56, 80, 32, 0),
          path('M88 72 H120', 1),
          box(120, 56, 80, 32, 2),
          path('M200 72 H232', 3),
          box(232, 56, 80, 32, 4),
          path('M160 88 V108', 5),
          box(120, 108, 80, 32, 6),
        ],
      };
    case 'changes':
      return {
        height: 164,
        parts: [0, 1, 2, 3, 4].flatMap((i): Part[] => [
          ...(i % 2 === 1 ? [fill(8, 48 + i * 24, 304, 18, i)] : []),
          path(`M14 ${57 + i * 24} h8`, i),
          line(32, 54 + i * 24, 150 + ((i * 37) % 110), i),
        ]),
      };
    case 'schedule':
      return {
        height: 150,
        parts: [
          ring(24, 68, 14, 0),
          path('M24 59 V68 H31', 1),
          line(48, 58, 160, 2),
          line(48, 72, 110, 3),
          ...[0, 1, 2, 3, 4, 5, 6].map((i) => box(8 + i * 44, 104, 36, 22, 4 + i)),
        ],
      };
    case 'memory':
      return {
        height: 116,
        parts: [
          box(8, 46, 304, 64, 0),
          ring(24, 62, 6, 1),
          line(40, 59, 200, 2),
          line(40, 73, 240, 3),
          line(40, 87, 150, 4),
        ],
      };
    case 'action':
      return {
        height: 116,
        parts: [
          box(8, 46, 304, 60, 0),
          line(20, 58, 160, 1),
          line(20, 70, 240, 2),
          fill(20, 82, 80, 18, 3),
          fill(110, 82, 80, 18, 4),
        ],
      };
    case 'compose':
      return {
        height: 176,
        parts: [
          box(8, 46, 148, 52, 0),
          line(18, 58, 90, 1),
          line(18, 72, 60, 1),
          box(164, 46, 148, 52, 2),
          ring(188, 72, 12, 3),
          line(212, 68, 80, 3),
          box(8, 106, 96, 60, 4),
          bar(20, 132, 12, 24, 5),
          bar(40, 124, 12, 32, 6),
          bar(60, 138, 12, 18, 7),
          box(112, 106, 200, 28, 8),
          line(122, 118, 120, 9),
          box(112, 138, 200, 28, 10),
          line(122, 150, 90, 11),
        ],
      };
    case 'canvas':
      // A stage with something turning on it: a sphere on an orbit with two bodies, a title and a key.
      return {
        height: 212,
        parts: [
          box(8, 46, 304, 150, 0),
          ring(160, 121, 24, 1),
          path('M104 121 a56 20 0 1 0 112 0 a56 20 0 1 0 -112 0', 2),
          ring(104, 121, 5, 3),
          ring(216, 121, 5, 4),
          line(20, 58, 80, 5),
          line(20, 70, 52, 6),
          fill(20, 172, 56, 12, 7),
          fill(84, 172, 40, 12, 8),
        ],
      };
    default:
      return {
        height: 160,
        parts: [line(8, 48, 220, 0), line(8, 60, 264, 1), line(8, 72, 180, 2), ...dropdown(8, 90, 200, 3)],
      };
  }
};

/** The kinds that have a drawing of their own; anything else, and "until the kind is known", is generic. */
export const SKELETON_KINDS = [
  'form',
  'choices',
  'chart',
  'table',
  'plan',
  'timeline',
  'figures',
  'compare',
  'diagram',
  'changes',
  'schedule',
  'memory',
  'action',
  'compose',
  'canvas',
] as const;

const KNOWN = new Set<string>(SKELETON_KINDS);

/** The drawing for a kind (the generic one for a kind with none, or none yet). */
export function skeletonFor(kind?: string | null): Skeleton {
  const id = kind && KNOWN.has(kind) ? kind : 'generic';
  const b = body(id);
  // The header's own beats come first; the body's start two beats later, so the title is there before the content.
  const parts = [...HEAD, ...b.parts.map((p) => ({ ...p, at: p.at + 2 }))];
  return { id, height: b.height, parts };
}

/** The last beat a skeleton uses. */
export const lastBeat = (s: Skeleton): number => s.parts.reduce((m, p) => Math.max(m, p.at), 0);
