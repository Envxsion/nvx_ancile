/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: keeping house
 *  Ref      |  D13 · CX1 (the action registry) · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs the object menus needed so that no two
 *           |  different actions on one surface wear the same one:
 *           |  quick settings, versions, a duplicate, copy as,
 *           |  fetch again, a pack of context, a folder left out,
 *           |  and clearing out what a notebook holds.
 *  How      |  16 grid, one pen (types.ts). `a` and `g` are the
 *           |  accent and the glint of the Pro duotone style.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const HOUSEKEEPING_GLYPHS = {
  // Quick settings: two switches, one each way.
  toggles: {
    d: 'M5 3h6a2 2 0 0 1 0 4H5a2 2 0 0 1 0-4ZM5 9h6a2 2 0 0 1 0 4H5a2 2 0 0 1 0-4Z',
    g: 'M11 5h.01M5 11h.01',
  },
  // Versions: the page in front and the one behind it.
  versions: {
    d: 'M6.5 2.5h7v9M4.5 4.5h7v9h-7z',
    a: 'M6.5 7.5h3M6.5 10h2',
    d12: 'M6.5 2.5h7v9M4.5 4.5h7v9h-7z',
  },
  // A duplicate: a second square, with a plus in the new one.
  duplicate: {
    d: 'M6 2.5h7.5V11H10M2.5 5.5H10v8H2.5z',
    a: 'M6.2 7.5v4M4.2 9.5h4',
  },
  // Copy as another form: a copy with an arrow head inside.
  copyAs: {
    d: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
    a: 'M7.6 8l1.6 1.5-1.6 1.5',
  },
  // Fetch from the web again: a cloud with an arrow going down in it.
  refetch: {
    d: 'M5 12.5h6.5a2.5 2.5 0 0 0 .3-5A3.6 3.6 0 0 0 4.9 8.2 2.2 2.2 0 0 0 5 12.5Z',
    a: 'M8 8.8v3M6.8 10.6L8 11.8l1.2-1.2',
  },
  // A pack of context: a box with its lid and a label.
  pack: {
    d: 'M3 5.5h10v8H3zM3 5.5l1.5-3h7L13 5.5',
    a: 'M6.5 8.5h3',
    d12: 'M3 5.5h10v8H3zM3 5.5l1.5-3h7L13 5.5',
  },
  // A folder left out.
  folderOff: {
    d: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z',
    a: 'M2.5 13.5l11-11',
  },
  // Clear out what is inside: a bin with a cross on it.
  clear: {
    d: 'M4 5h8l-.6 8.5H4.6zM3 5h10M6.5 5V3h3v2',
    a: 'M6.6 7.6l2.8 3.4M9.4 7.6l-2.8 3.4',
    d12: 'M4 5h8l-.6 8.5H4.6zM3 5h10M6.5 5V3h3v2',
  },
} as const satisfies Record<string, Glyph>;
