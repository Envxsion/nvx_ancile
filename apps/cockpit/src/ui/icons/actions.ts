/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: Actions
 *  Ref      |  D13 · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for what you do to something.
 *  How      |  Drawn on the 16 grid with one pen (round caps, round
 *           |  joins, no fill). `d` is the pen; `a` and `g` are the
 *           |  accent and the glint, drawn in the same ink and in
 *           |  gold and saffron on Pro (types.ts). `d12` is the cut
 *           |  for 12 px where the full drawing would clog.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const ACTIONS_GLYPHS = {
  check: { d: 'M3.5 8.5l3 3 6-7' },
  close: { d: 'M4 4l8 8M12 4l-8 8' },
  plus: { d: 'M8 3v10M3 8h10' },
  minus: { d: 'M3.5 8h9' },
  edit: { d: 'M3 13l1-3.5 7-7 2.5 2.5-7 7L3 13ZM9.5 4l2.5 2.5' },
  copy: { d: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7' },
  copyDebug: { d: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7M8 8h2.5M8 10h1.5', d12: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7' },
  regenerate: { d: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3', d12: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3' },
  undo: { d: 'M5 5.5H10a3 3 0 0 1 0 6H6M5 5.5 7.5 3M5 5.5 7.5 8', flip: true },
  merge: { d: 'M4 2.5v3c0 2 4 3 4 5v3M12 2.5v3c0 2-4 3-4 5' },
  send: { d: 'M8 13V3M4 7l4-4 4 4' },
  stop: { d: 'M4.5 4.5h7v7h-7z' },
  play: { d: 'M5 3.5v9l7-4.5-7-4.5Z', flip: true },
  download: { d: 'M8 2.5v8M5 7.5l3 3 3-3M3 13.5h10' },
  upload: { d: 'M8 10.5V2.5M5 5.5l3-3 3 3M3 10v3h10v-3' },
  trash: { d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4' },
  archive: { d: 'M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9h3' },
  pin: { d: 'M9.5 2.5l4 4M11.5 4.5l-3 3-3-.5-1.5 1.5 4 4 1.5-1.5-.5-3 3-3M5.5 10.5l-3 3' },
  attach: { d: 'M10.5 5 6 9.5a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5 5a4.2 4.2 0 0 0 6 6l4-4' },
  filter: { d: 'M2.5 3.5h11l-4 5v4l-3 1.5v-5.5l-4-5Z', d12: 'M2.5 3.5h11l-4 5v4l-3 1.5v-5.5l-4-5Z' },
  expand: { d: 'M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5L7 9' },
  ext: { d: 'M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5' },
  link: { d: 'M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1' },
} as const satisfies Record<string, Glyph>;
