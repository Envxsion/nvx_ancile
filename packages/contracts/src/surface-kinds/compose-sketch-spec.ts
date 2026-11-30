/**
 * ------------------------------------------------------------------
 *  Title    |  compose sketch: the closed lists, caps and small helpers
 *  Ref      |  roadmap DI1, GU1 (CMP1, CMP1c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What every other sketch file shares: the shapes, tones,
 *           |  fills and caps, the stored shape's type, and the number
 *           |  and word helpers the checker uses.
 *  How      |  Imports nothing but `plain`, so the checker, the solid
 *           |  geometry, the callout layout and the reader can each load
 *           |  it without a cycle. compose-sketch.ts re-exports it all.
 *  Note     |  CMP1c: the shape cap went from 120 to 240 so a 40-pin
 *           |  header, a board and its callouts fit in one drawing; a
 *           |  `repeat` writes a part once and the checker lays out the
 *           |  copies, so the model's own call stays short.
 * ------------------------------------------------------------------
 */

import { plain } from './rules';

export type Raw = Record<string, unknown>;
export const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
export const arr = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];

export const SKETCH_LIMITS = {
  /** Shapes in one sketch once every `repeat` is laid out (a `g` holds its own, counted too). */
  shapes: 240,
  min: 40,
  max: 800,
  text: 80,
  label: 120,
  title: 160,
  group: 24,
  /** The words of a callout. */
  tag: 40,
  /** Callouts in one sketch: more than this cannot be told apart. */
  tags: 24,
  points: 60,
  pathChars: 3000,
  pathSegments: 300,
  /** Copies in one `repeat`. */
  repeat: 80,
  /** How deep a `g` may sit inside a `g`. */
  nest: 2,
  /** How far past the canvas a coordinate may go, for the width of a stroke. */
  overflow: 8,
  /** A solid's coordinates, in its own units (the view fits them to the canvas). */
  world: 10000,
} as const;

export const SKETCH_SHAPES = [
  'rect',
  'circle',
  'ellipse',
  'line',
  'poly',
  'path',
  'text',
  'box',
  'cylinder',
  'repeat',
  'g',
] as const;
export type SketchShapeType = (typeof SKETCH_SHAPES)[number];
/** The two solids: drawn in the sketch's view, never projected by the model. */
export const SKETCH_SOLIDS = ['box', 'cylinder'] as const;
export const SKETCH_TONES = ['ink', 'muted', 'accent', 'info', 'success', 'warn', 'danger', 'gold'] as const;
export type SketchTone = (typeof SKETCH_TONES)[number];
/** soft and solid are flat (a raised shape gets a gradient); linear is lit from the top, radial from the top left like a sphere. */
export const SKETCH_FILLS = ['none', 'soft', 'solid', 'linear', 'radial'] as const;
export const SKETCH_SIZES = ['s', 'm', 'l'] as const;
export const SKETCH_ANCHORS = ['start', 'middle', 'end'] as const;
export const SKETCH_ARROWS = ['end', 'start', 'both'] as const;
/** Path commands a model may use: absolute positions only. */
export const SKETCH_PATH_COMMANDS = 'MLHVCQAZ';
/**
 * The grounds a drawing may sit on, each a hairline pattern drawn in CSS from tokens: graph paper for a map or a
 * layout, a blueprint for a part, dots for a diagram, a ruler along the edges for something measured. A drawing of
 * solids is on a blueprint unless it says otherwise.
 */
export const SKETCH_GROUNDS = ['none', 'grid', 'blueprint', 'dots', 'ruler'] as const;
export type SketchGround = (typeof SKETCH_GROUNDS)[number];
/** The named views, as yaw and pitch in degrees: iso is the usual corner view, top looks straight down, front straight on. */
export const SKETCH_VIEWS = {
  iso: { yaw: 45, pitch: 35 },
  corner: { yaw: 30, pitch: 28 },
  top: { yaw: 0, pitch: 90 },
  front: { yaw: 0, pitch: 0 },
} as const;

/** A shape as stored: the checker's clean form. */
export interface SketchShape {
  type: SketchShapeType;
  tone?: SketchTone;
  fill?: 'soft' | 'solid' | 'linear' | 'radial';
  depth?: 1 | 2;
  dash?: true | 'dot';
  arrow?: true | 'start' | 'both';
  label?: string;
  tag?: string;
  group?: string;
  [prop: string]: unknown;
}

/** The stored view of a sketch that has solids: the checker fills in every number. */
export interface SketchView {
  yaw: number;
  pitch: number;
  scale: number;
  x: number;
  y: number;
}

export const isTone = (t: unknown): t is SketchTone =>
  typeof t === 'string' && (SKETCH_TONES as readonly string[]).includes(t);
export const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v.toLowerCase())
    ? (v.toLowerCase() as T)
    : undefined;

const CTRL = /[\p{Cc}‪-‮⁦-⁩]/gu;
/** Markup a drawing's words must not carry: a tag, a script address, an entity that writes one. */
const MARKUP = /<\/?[A-Za-z!][^>]*>|javascript:|data:text\/html|&#?\w+;/i;

export const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim().replace(/px$/i, '')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
export const r2 = (n: number): number => Math.round(n * 100) / 100;

export type Done = { ok: true; value: Raw } | { ok: false; why: string };
export const no = (why: string): Done => ({ ok: false, why });

/** The drawing surface: its size, and how far below zero a coordinate may go (a `g`'s own units reach left of its origin). */
export interface Canvas {
  w: number;
  h: number;
  lo?: number;
}

/** A position: a number held to the canvas and a little past it. */
export const pos = (v: unknown, size: number, lo: number = SKETCH_LIMITS.overflow): number | undefined => {
  const n = num(v);
  if (n === undefined) return undefined;
  const o = SKETCH_LIMITS.overflow;
  return r2(Math.min(size + o, Math.max(-lo, n)));
};
/** A length: at least `lo`, at most the canvas's longer side. */
export const len = (v: unknown, c: Canvas, lo = 0): number | undefined => {
  const n = num(v);
  if (n === undefined) return undefined;
  return r2(Math.min(Math.max(c.w, c.h), Math.max(lo, n)));
};
/** A coordinate of a solid, in its own units. */
export const world = (v: unknown): number | undefined => {
  const n = num(v);
  if (n === undefined) return undefined;
  const m = SKETCH_LIMITS.world;
  return r2(Math.min(m, Math.max(-m, n)));
};

/** One word or line of a drawing's own words: markup is refused, marks a model adds out of habit come off. */
export function words(v: unknown, max: number): { text?: string; markup?: boolean } {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : undefined;
  if (s === undefined) return {};
  if (MARKUP.test(s)) return { markup: true };
  const p = (plain(s) ?? '').replace(CTRL, '').replace(/\s+/g, ' ').trim();
  return { text: p.length > max ? `${p.slice(0, max - 1).trimEnd()}…` : p };
}

export const isSolid = (s: { type?: unknown }): boolean => s.type === 'box' || s.type === 'cylinder';
