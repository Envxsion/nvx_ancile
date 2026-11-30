/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: World
 *  Ref      |  D13 · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for the light, the machine and the look.
 *  How      |  Drawn on the 16 grid with one pen (round caps, round
 *           |  joins, no fill). `d` is the pen; `a` and `g` are the
 *           |  accent and the glint, drawn in the same ink and in
 *           |  gold and saffron on Pro (types.ts). `d12` is the cut
 *           |  for 12 px where the full drawing would clog.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const WORLD_GLYPHS = {
  sun: {
    d: 'M8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1',
  },
  moon: { d: 'M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z' },
  monitor: { d: 'M2 3h12v8H2zM6 14h4M8 11v3' },
  paint: {
    d: 'M8 2.5a5.5 5.5 0 0 0 0 11c1 0 1.3-.8.9-1.5-.5-.9 0-1.8 1.1-1.8H12a1.5 1.5 0 0 0 1.5-1.5C13.5 5.2 11 2.5 8 2.5ZM5.2 7.2h.01M7.5 5h.01M10.5 5.8h.01',
    d12: 'M8 2.5a5.5 5.5 0 0 0 0 11c1 0 1.3-.8.9-1.5-.5-.9 0-1.8 1.1-1.8H12a1.5 1.5 0 0 0 1.5-1.5C13.5 5.2 11 2.5 8 2.5Z',
  },
  type: { d: 'M3.5 4.5v-1h9v1M8 3.5v9M6.5 12.5h3' },
  settings: { d: 'M2.5 4h6M11.5 4h2M2.5 8h2M7.5 8h6M2.5 12h7.5M13 12h.5M10 2.5v3M6 6.5v3M11.5 10.5v3' },
  beacon: {
    d: 'M1.5 13.5l3.5-4.5 2.5 2 3.5-5.5 3.5 8',
    a: 'M10.5 4.2c-1.1-1.1-.6-2.4 0-3.4.6 1 1.1 2.3 0 3.4Z',
  },
  hash: { d: 'M6 2.5l-1 11M11 2.5l-1 11M3 6h10.5M2.5 10H13' },
} as const satisfies Record<string, Glyph>;
