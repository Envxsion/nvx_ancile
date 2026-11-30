/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: Objects
 *  Ref      |  D13 · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for the things the product holds.
 *  How      |  Drawn on the 16 grid with one pen (round caps, round
 *           |  joins, no fill). `d` is the pen; `a` and `g` are the
 *           |  accent and the glint, drawn in the same ink and in
 *           |  gold and saffron on Pro (types.ts). `d12` is the cut
 *           |  for 12 px where the full drawing would clog.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const OBJECTS_GLYPHS = {
  notebook: {
    d: 'M4 2.5h7.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4zM4 2.5v11M6.5 5.5h4',
    d12: 'M4 2.5h7.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4zM4 2.5v11',
  },
  thread: {
    d: 'M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5A1.5 1.5 0 0 1 12 10.5H7l-3 3v-3a1.5 1.5 0 0 1-1.5-1.5Z',
  },
  note: { d: 'M3.5 2.5h9v11h-9zM6 5.5h4M6 8h4M6 10.5h2' },
  file: { d: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3' },
  sources: { d: 'M3.5 2.5h6l3 3v8h-9zM9.5 2.5v3h3', d12: 'M3.5 2.5h6l3 3v8h-9z' },
  book: {
    d: 'M3 3.5h3.5A1.5 1.5 0 0 1 8 5v8.5A1.5 1.5 0 0 0 6.5 12H3zM13 3.5H9.5A1.5 1.5 0 0 0 8 5v8.5A1.5 1.5 0 0 1 9.5 12H13z',
  },
  memory: { d: 'M3.5 3h9v10h-9zM6 6h4M6 8.5h4M6 11h2', d12: 'M3.5 3h9v10h-9zM6 6.5h4' },
  folder: { d: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z' },
  image: {
    d: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6h.01',
    d12: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3',
  },
  quote: { d: 'M3.5 11.5V9a3 3 0 0 1 3-3M9.5 11.5V9a3 3 0 0 1 3-3M3.5 9h2.5v2.5H3.5M9.5 9H12v2.5H9.5' },
  text: { d: 'M3 4h10M3 7h10M3 10h7M3 13h5' },
  cite: { d: 'M4 4.5h8M4 8h8M4 11.5h5' },
  logs: { d: 'M3 3.5h10M3 6.5h10M3 9.5h7M3 12.5h5' },
  inbox: { d: 'M2.5 9l1.5-5.5h8L13.5 9v4h-11zM2.5 9h3l1 1.5h3l1-1.5h3' },
  tag: { d: 'M2.5 8.2V2.5h5.7l5.3 5.3-5.7 5.7zM5.6 5.6h.01' },
  bookmark: { d: 'M4.5 2.5h7v11L8 10.6l-3.5 2.9z' },
  globe: {
    d: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2.5 8h11M8 2.5c1.6 1.7 2.3 3.5 2.3 5.5S9.6 11.8 8 13.5M8 2.5C6.4 4.2 5.7 6 5.7 8s.7 3.8 2.3 5.5',
    d12: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2.5 8h11',
  },
  user: { d: 'M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3 13.5c.6-2.4 2.6-3.5 5-3.5s4.4 1.1 5 3.5' },
  key: {
    d: 'M10 9.5a3.5 3.5 0 1 0-3.4-2.7L2.5 11v2.5H5V12h1.5v-1.5H8l.7-.7c.4.1.9.2 1.3.2Z',
    g: 'M11 5h.01',
  },
  lock: { d: 'M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2' },
  tree: {
    d: 'M4 3v10M4 5.5h4.5M4 10.5h4.5M10.5 5.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0ZM10.5 10.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z',
    d12: 'M4 3v10M4 5.5h4.5M4 10.5h4.5',
  },
  branch: {
    d: 'M5 2.5v7M5 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM11 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM11 6.5c0 3-6 1.5-6 5',
  },
  node: {
    d: 'M2.5 3.5h11v4h-11zM2.5 8.5h11v4h-11zM5 5.5h.01M5 10.5h.01',
    d12: 'M2.5 3.5h11v4h-11zM2.5 8.5h11v4h-11z',
  },
  model: {
    d: 'M8 2.5l5 2.75v5.5L8 13.5l-5-2.75v-5.5L8 2.5ZM3 5.25l5 2.75 5-2.75M8 8v5.5',
    d12: 'M8 2.5l5 2.75v5.5L8 13.5l-5-2.75v-5.5L8 2.5Z',
  },
} as const satisfies Record<string, Glyph>;
