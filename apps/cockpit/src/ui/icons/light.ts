/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: light and moments
 *  Ref      |  D13 · DX1 section 15 (the icon family) · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for how richly the app is drawn (the three
 *           |  fidelity modes), the first run, a milestone, an
 *           |  announcement, what is new, the texture layer and the
 *           |  workspace's calm centre.
 *  How      |  16 grid, one pen (types.ts). `a` and `g` are the
 *           |  accent and the glint of the Pro duotone style.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const LIGHT_GLYPHS = {
  // Beautiful: a drop of light held in a ring.
  fidelityBeautiful: {
    d: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
    a: 'M8 4.5c2 1.6 2.6 3.2 2.6 4.4a2.6 2.6 0 0 1-5.2 0c0-1.2.6-2.8 2.6-4.4Z',
    g: 'M8 9.3h.01',
    d12: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
  },
  // Balanced: a bowl with one flame in it.
  fidelityBalanced: {
    d: 'M3.5 9.5q4.5 5 9 0zM2.5 9.5h11',
    a: 'M8 8c-1.2-1.1-.7-2.7 0-4 .7 1.3 1.2 2.9 0 4Z',
  },
  // Performance: a rising line that wastes nothing.
  fidelityPerformance: {
    d: 'M2 13c3.5 0 5-1 6.5-3.5S11 4.5 14 3.5',
    a: 'M11.5 2.9l2.6.6-.8 2.4',
    g: 'M7.8 10.2h.01',
  },
  // The first run: a low sun over a horizon.
  firstLight: {
    d: 'M3.5 12a4.5 4.5 0 0 1 9 0M1.5 12.5h13',
    a: 'M8 3v1.8M3.6 5l1.2 1.2M12.4 5l-1.2 1.2',
  },
  // A milestone: an eight-pointed star round a small diamond.
  celebrate: {
    d: 'M8 1.8l1.3 3L12.4 3.6l-1.2 3.2L14.2 8l-3 1.2 1.2 3.2-3.1-1.2L8 14.2l-1.3-3L3.6 12.4l1.2-3.2L1.8 8l3-1.2L3.6 3.6l3.1 1.2z',
    a: 'M8 5.9L10.1 8 8 10.1 5.9 8z',
    d12: 'M8 2l1.2 2.8L12.4 3.6 11.2 6.8 14 8l-2.8 1.2 1.2 3.2-3.2-1.2L8 14l-1.2-2.8-3.2 1.2 1.2-3.2L2 8l2.8-1.2-1.2-3.2 3.2 1.2z',
  },
  // Something important has arrived: a dome with two beaters.
  announce: {
    d: 'M3 8.5a5 1.6 0 0 0 10 0 5 1.6 0 0 0-10 0ZM3 8.5c0 3.4 2.2 5 5 5s5-1.6 5-5',
    a: 'M4 2.6l3.6 5M12 2.6l-3.6 5',
    g: 'M3.8 2.2h.01M12.2 2.2h.01',
  },
  // What is new: a pennant on a pole.
  whatsNew: {
    d: 'M5 14.5V2',
    a: 'M5 3.6l7 1.6c-.5 2.6-1.4 4.4-3 6L5 9.8',
    g: 'M5 1.9h.01',
  },
  // The texture layer, and private ground: contours round one point.
  terrain: {
    d: 'M3.5 8c0-3 2.5-5 5-5s4.5 2 4.5 4.5-2 5.5-5 5.5S3.5 11 3.5 8Z',
    a: 'M6 8c0-1.5 1-3 2.5-3S11.5 6 11.5 7.5 10 11 8.5 11 6 9.5 6 8Z',
    g: 'M8.5 8h.01',
    d12: 'M3.5 8c0-3 2.5-5 5-5s4.5 2 4.5 4.5-2 5.5-5 5.5S3.5 11 3.5 8Z',
  },
  // The calm centre with tiles around it.
  workspace: {
    d: 'M2.5 2.5h11v11h-11zM2.5 6H6M10 6h3.5M2.5 10H6M10 10h3.5M6 2.5V6M10 2.5V6M6 10v3.5M10 10v3.5',
    a: 'M6 6h4v4H6z',
    d12: 'M2.5 2.5h11v11h-11z',
  },
} as const satisfies Record<string, Glyph>;
