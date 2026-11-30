/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: Navigation
 *  Ref      |  D13 · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for where you go and how the window is laid out.
 *  How      |  Drawn on the 16 grid with one pen (round caps, round
 *           |  joins, no fill). `d` is the pen; `a` and `g` are the
 *           |  accent and the glint, drawn in the same ink and in
 *           |  gold and saffron on Pro (types.ts). `d12` is the cut
 *           |  for 12 px where the full drawing would clog.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const NAVIGATION_GLYPHS = {
  chevronLeft: { d: 'M10 3.5 5.5 8l4.5 4.5', flip: true },
  chevronRight: { d: 'M6 3.5 10.5 8 6 12.5', flip: true },
  chevronDown: { d: 'M3.5 6 8 10.5 12.5 6' },
  arrowUp: { d: 'M8 13V3M4 7l4-4 4 4' },
  arrowDown: { d: 'M8 3v10M4 9l4 4 4-4' },
  arrowRight: { d: 'M3 8h10M9 4l4 4-4 4', flip: true },
  search: { d: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM10.6 10.6 14 14' },
  more: {
    d: 'M3 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0ZM7 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0ZM11 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z',
  },
  grip: { d: 'M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01' },
  panelLeft: { d: 'M2.5 3h11v10h-11zM6 3v10', flip: true },
  panelRight: { d: 'M2.5 3h11v10h-11zM10 3v10', flip: true },
  panelBottom: { d: 'M2.5 3h11v10h-11zM2.5 9.5h11' },
  /** A window kept at its place and size after being maximised: two frames, one over the other. */
  restoreWindow: { d: 'M5.5 5.5v-2h7v7h-2M3.5 5.5h7v7h-7z' },
  /** A window floating over the work. */
  floatWindow: { d: 'M2.5 4h8v8h-8zM6 2.5h7.5v7.5' },
  /** A window as a tab among the main area's own. */
  tabWindow: { d: 'M2.5 5.5h11v8h-11zM2.5 5.5v-2h4l1 2' },
  layout: { d: 'M2.5 3.5h11v9h-11zM6 3.5v9M6 7.5h7.5' },
  grid: { d: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z' },
  command: {
    d: 'M5.5 5.5h5v5h-5zM5.5 5.5H4a1.5 1.5 0 1 1 1.5-1.5zM10.5 5.5V4A1.5 1.5 0 1 1 12 5.5zM10.5 10.5H12a1.5 1.5 0 1 1-1.5 1.5zM5.5 10.5V12A1.5 1.5 0 1 1 4 10.5z',
    d12: 'M5.5 5.5h5v5h-5z',
  },
  keyboard: {
    d: 'M2 4.5h12v7H2zM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6',
    d12: 'M2 4.5h12v7H2zM5 9.5h6',
  },
} as const satisfies Record<string, Glyph>;
