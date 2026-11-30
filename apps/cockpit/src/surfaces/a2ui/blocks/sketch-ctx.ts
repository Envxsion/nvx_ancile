/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: what the sketch's drawing files share
 *  Ref      |  roadmap DI1, GU3 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The sizes, the step order and the small helpers that the
 *           |  flat shapes, the solids and the callouts all use, so
 *           |  each file draws only its own kind.
 *  How      |  `DrawCtx` is what the block hands down: the gradient it
 *           |  defines once for a tone and a fill, the soft shadow's
 *           |  filter, and the draw-in step of each shape.
 * ------------------------------------------------------------------
 */

import type { SketchShape } from '@nvx/contracts';
import type { SVGAttributes } from 'react';

/** One offset of the shadow layer under a raised shape, per level of depth, in canvas units. */
export const LIFT = { x: 1.6, y: 2.4 } as const;
/** Words s, m and l, in canvas units (they scale with the drawing, so these are not screen pixels). */
export const FONT: Record<string, number> = { s: 12, m: 16, l: 24 };
/** The arrowhead's length and half-width, in canvas units. */
export const HEAD = { len: 9, half: 4 } as const;

export type Attrs = SVGAttributes<SVGElement> & Record<`data-${string}`, string | number | undefined>;

/** The gradients a drawing needs: v runs top to bottom, x left to right (a cylinder's side), r from a lit point (a sphere). */
export type GradKind = 'v' | 'x' | 'r';

export interface DrawCtx {
  /** The id of the gradient for a tone, a fill and a kind; the block defines each one once. */
  grad(tone: string, fill: string, kind: GradKind): string;
  /** The id of the blur a raised shape's shadow sits in. */
  soft: string;
}

export const toneOf = (sh: SketchShape): string => (typeof sh.tone === 'string' ? sh.tone : 'ink');

/** Steps of the draw-in: a group is one step, every other shape its own, in the order they were written. */
export function stepsOf(shapes: SketchShape[]): { step: number[]; count: number } {
  const groups = new Map<string, number>();
  let next = 0;
  const step = shapes.map((sh) => {
    const g = typeof sh.group === 'string' && sh.group ? sh.group : '';
    if (!g) return next++;
    if (!groups.has(g)) groups.set(g, next++);
    return groups.get(g) as number;
  });
  return { step, count: next };
}

export const f2 = (v: number): number => Math.round(v * 100) / 100;
