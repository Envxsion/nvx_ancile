/**
 * ------------------------------------------------------------------
 *  Title    |  Model mark: shape and initials
 *  Ref      |  MI1 (spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What makes a model's mark readable without colour: a
 *           |  shape for its family and the model's own initials, so
 *           |  Sonnet and Opus (one family, one colour, one shape)
 *           |  differ.
 *  How      |  Pure functions. The colour is in models/identity.ts.
 *           |  Shape repeats the family so colour is never the only
 *           |  signal; unknown families get one from their name, so
 *           |  two of them seldom share colour and shape. Initials
 *           |  come from the model's name. Who pays is not part of
 *           |  the mark: a model on a plan and on a key shares one
 *           |  mark and differs by the payer tag (models/billing.ts).
 *  Note     |  Loads with the thread (ui/ModelMark.tsx), not in the
 *           |  first download. D13 (icons) has not landed, so there
 *           |  are no family glyphs yet: initials stand in.
 *           |  TODO(phase-6): swap in D13's family glyphs where it has
 *           |  one.
 * ------------------------------------------------------------------
 */

import type { Hue } from '../lib/types';
import { familyHue, familyKey, hash, isNeutral } from './identity';

export type MarkShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon' | 'octagon';

const SHAPES: readonly MarkShape[] = ['circle', 'square', 'diamond', 'triangle', 'hexagon', 'octagon'];

/** Shape per family; with FAMILY_HUES no two known families share both. */
export const FAMILY_SHAPES: Record<string, MarkShape> = {
  anthropic: 'circle',
  openai: 'square',
  google: 'diamond',
  qwen: 'hexagon',
  meta: 'triangle',
  mistral: 'octagon',
  deepseek: 'hexagon',
  moonshot: 'diamond',
  xai: 'square',
  zai: 'circle',
  minimax: 'triangle',
  nvidia: 'octagon',
  cohere: 'hexagon',
};

/** The family's shape. Unknown families get one from their name. */
export function familyShape(family: string | null | undefined): MarkShape {
  const key = familyKey(family);
  if (isNeutral(key)) return 'circle';
  return FAMILY_SHAPES[key] ?? (SHAPES[(hash(key) >>> 3) % SHAPES.length] as MarkShape);
}

/**
 * Two letters from a model's name, so models of one family differ: "Claude Sonnet 4.5" is CS and
 * "Claude Opus 4.5" is CO. Version numbers are left out; a one-word name gives one letter.
 */
export function initialsOf(name: string): string {
  const words = name
    .split(/[\s\-_/:·]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((w) => w && !/^[\d.]+$/.test(w) && !/^v\d/i.test(w));
  const first = words[0]?.[0];
  if (!first) return (name.trim()[0] ?? '?').toUpperCase();
  const second = words[1]?.[0];
  return (first + (second ?? '')).toUpperCase();
}

export interface Identity {
  hue: Hue;
  shape: MarkShape;
  initials: string;
  /** The family, folded ("mistralai" is "mistral"); empty when unknown. */
  family: string;
}

export interface IdentitySource {
  name: string;
  family?: string | null | undefined;
  /** A hue the person chose for this model (Settings → Models); it replaces the family's colour, not its shape. */
  chosenHue?: Hue | undefined;
}

export function identityOf(m: IdentitySource): Identity {
  return {
    hue: m.chosenHue ?? familyHue(m.family),
    shape: familyShape(m.family),
    initials: initialsOf(m.name),
    family: familyKey(m.family),
  };
}

/** The shapes as SVG, drawn in a 20 by 20 box; `y` is where the initials sit so they stay centred. */
export const SHAPE_PATHS: Record<MarkShape, { points?: string; y: number }> = {
  circle: { y: 13.1 },
  square: { y: 13.1 },
  diamond: { points: '10,1 19,10 10,19 1,10', y: 13.1 },
  triangle: { points: '10,2 18.6,17.2 1.4,17.2', y: 15 },
  hexagon: { points: '10,1.4 17.6,5.7 17.6,14.3 10,18.6 2.4,14.3 2.4,5.7', y: 13.1 },
  octagon: { points: '6.6,2 13.4,2 18,6.6 18,13.4 13.4,18 6.6,18 2,13.4 2,6.6', y: 13.1 },
};
