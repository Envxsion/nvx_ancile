/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: the shapes the family is made of
 *  Ref      |  D13 · ui/Icon.tsx · docs/brand.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a glyph is, the five sizes it is cut for, and
 *           |  the pen that draws it at each. Drawn for Ancile on
 *           |  one 16 grid, never adapted from a stock pack.
 *  How      |  A glyph has a pen (`d`), and optionally an accent (`a`:
 *           |  strokes that carry the idea) and a glint (`g`: dots
 *           |  and flames). In the plain style all three are one
 *           |  ink. In the Pro duotone style the accent is gold and
 *           |  the glint saffron; the pen keeps the ink, and violet
 *           |  keeps its signal meaning (icons.css). `d12` is a
 *           |  simpler drawing for 12 px, where a glyph's detail
 *           |  would clog. Sizes 12, 16, 20, 24 and 32 each get one
 *           |  stroke weight, so a glyph stays the same pen as it
 *           |  grows. Names say the job, never a motif.
 *  Note     |  Directional glyphs carry `flip`: a right-to-left
 *           |  layout mirrors them (icons.css).
 *           |  TODO(phase-6): RTL layouts themselves.
 * ------------------------------------------------------------------
 */

export interface Glyph {
  /** The pen, in 16-grid path data. */
  d: string;
  /** Strokes that carry the idea: gold on Pro duotone. Drawn after the pen. */
  a?: string;
  /** Dots and flames: saffron on Pro duotone. Zero-length segments ("h.01") are round dots. */
  g?: string;
  /** A simpler drawing for 12 px (the pen only; `a` and `g` still draw over it). */
  d12?: string;
  /** Mirrors in a right-to-left layout. */
  flip?: true;
}

/** The sizes a glyph is cut for. Any size draws as the nearest cut. */
export const ICON_SIZES = [12, 16, 20, 24, 32] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/**
 * The cut drawn at a rendered size in px: 12 and under, up to 18, up to 22, up to 28, and larger. A glyph asked for
 * at 13 to 18 px (the app's 14, 15 and 16) is the 16 cut, as it always was.
 */
export function cutOf(size: number): IconSize {
  return size <= 12 ? 12 : size <= 18 ? 16 : size <= 22 ? 20 : size <= 28 ? 24 : 32;
}

/**
 * One pen weight per cut, in grid units (16 across): about 1.3 px at 12, 1.5 at 16, 1.75 at 20, 2 at 24 and
 * 2.5 at 32, so no cut is thinner than the one below it.
 */
export const STROKE_OF: Readonly<Record<IconSize, number>> = {
  12: 1.7,
  16: 1.5,
  20: 1.4,
  24: 1.33,
  32: 1.25,
};
