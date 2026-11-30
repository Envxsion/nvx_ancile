/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: trust, worth and care
 *  Ref      |  D13 · DX1 section 15 (the icon family) · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for what the product keeps and weighs:
 *           |  growth that never closes (thinking, memory learning),
 *           |  how hard to think, the Pro mark, a permission given,
 *           |  a way out, what something is worth, a standard to
 *           |  weigh against and a reflection that opens out.
 *  How      |  16 grid, one pen (types.ts). `a` and `g` are the
 *           |  accent and the glint of the Pro duotone style.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const TRUST_GLYPHS = {
  // Growth: a crescent that takes up a pearl at a time. Thinking, and memory learning.
  growth: {
    d: 'M9 2.5a5.5 5.5 0 0 0 0 11 3.8 5.5 0 0 1 0-11Z',
    g: 'M11.5 5.5h.01M12.5 8h.01M11.5 10.5h.01',
    d12: 'M9 2.5a5.5 5.5 0 0 0 0 11 3.8 5.5 0 0 1 0-11Z',
  },
  // How hard to think: a dial and its needle.
  effort: {
    d: 'M2.8 11.5a5.5 5.5 0 1 1 10.4 0M2.8 11.5h1.5M11.7 11.5h1.5',
    a: 'M8 10.8L10.6 7',
    g: 'M8 11h.01',
  },
  // The Pro mark: a pennant with a thinner one inside it.
  proMark: {
    d: 'M4 2.5h8v11l-4-2.8-4 2.8z',
    a: 'M6.2 4.6h3.6v5.4L8 8.7 6.2 10z',
    d12: 'M4 2.5h8v11l-4-2.8-4 2.8z',
  },
  // A permission given: a stalk rising from the ground.
  consent: {
    d: 'M8 14C7.6 9.5 8.8 5.5 11.5 2.5c-1.5 3.5-2.3 7.5-1.8 11.5M3.5 14h9',
    a: 'M5.5 14c.4-2 1-3 2-3.8',
  },
  // There is always a way out: a frame and an arrow leaving it.
  wayOut: {
    d: 'M10 2.5H3v11h7',
    a: 'M6.5 8H14M11.5 5.5L14 8l-2.5 2.5',
    d12: 'M10 2.5H3v11h7M6.5 8H14',
  },
  // What something is worth: a coin with a crescent in it.
  value: {
    d: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
    a: 'M8.6 5.8a2.6 2.6 0 0 1 0 4.4 1.8 2.6 0 0 0 0-4.4Z',
    d12: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
  },
  // A standard to weigh against: scales.
  balance: {
    d: 'M3 4.5h10M8 3v9.5M5.5 12.5h5',
    a: 'M3 4.5L1.8 8.6a1.9 1.2 0 0 0 2.4 0L3 4.5ZM13 4.5l-1.2 4.1a1.9 1.2 0 0 0 2.4 0L13 4.5Z',
    d12: 'M3 4.5h10M8 3v9.5M5.5 12.5h5',
  },
  // A reflection that opens out: three petals on one base.
  reflect: {
    d: 'M8 3c2 2.6 2 5.6 0 8-2-2.4-2-5.4 0-8ZM8 11c-3-.6-5-2.8-5.4-5.5C5.2 6.1 7 8.1 8 11ZM8 11c3-.6 5-2.8 5.4-5.5C10.8 6.1 9 8.1 8 11Z',
    a: 'M5 13.5h6',
    d12: 'M8 3c2 2.6 2 5.6 0 8-2-2.4-2-5.4 0-8ZM3 13.5h10',
  },
} as const satisfies Record<string, Glyph>;
