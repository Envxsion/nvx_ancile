/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: work moving
 *  Ref      |  D13 · DX1 section 15 (the icon family) · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for work that passes, joins, waits and
 *           |  repeats: a gate to answer, tiles that join, a
 *           |  hand-off, an arrival, several at once, steps in a
 *           |  run, the lattice of an empty canvas, a flow, a
 *           |  routine and the cog of a running tool.
 *  How      |  16 grid, one pen (types.ts). `a` and `g` are the
 *           |  accent and the glint of the Pro duotone style.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const FLOW_GLYPHS = {
  // A doorway with a leaf turned half open: what waits for your answer.
  gate: {
    d: 'M2.5 14V7a5.5 5.5 0 0 1 11 0v7',
    a: 'M8 14v-3a2 2 0 0 1 2-2h1.5',
    g: 'M11.5 9h.01',
    d12: 'M2.5 14V7a5.5 5.5 0 0 1 11 0v7',
  },
  // Where tiles dock and connect: a span over a base line.
  join: {
    d: 'M2 11h3.5a2.5 2.5 0 0 1 5 0H14M2 13.5h12',
    g: 'M8 8.6h.01',
  },
  // Work passing between two high points, with a path through the air.
  handoff: {
    d: 'M1.5 13.5l3-4.5 2 2 2.5-4 5 6.5',
    a: 'M5 6q3-4 6-2',
    g: 'M5 5h.01M11 2.8h.01',
  },
  // Something lowered into place: a stem, a seat and what lands under it.
  arrival: {
    d: 'M8 1.5V4M8 4l3.5 2.2v3.6L8 12 4.5 9.8V6.2z',
    a: 'M6.2 13v1.5M8 13.5V15M9.8 13v1.5',
    d12: 'M8 1.5V4M8 4l3.5 2.2v3.6L8 12 4.5 9.8V6.2z',
  },
  // Several at once: three lit wicks on one base.
  parallel: {
    d: 'M4 13.5V7M8 13.5V4M12 13.5V7M2.5 13.5h11',
    g: 'M4 5h.01M8 2.5h.01M12 5h.01',
  },
  // Steps along a run: markers on a shallow bowl.
  sequence: {
    d: 'M2 4.5Q8 14 14 4.5',
    a: 'M4.2 7.4v1M8 9.3v1M11.8 7.4v1',
    g: 'M4.2 6.2h.01M8 8h.01M11.8 6.2h.01',
  },
  // An empty canvas: dots that wait for a line, with a diamond between them.
  lattice: {
    d: 'M8 3l5 5-5 5-5-5z',
    g: 'M3 3h.01M13 3h.01M3 13h.01M13 13h.01M8 8h.01',
  },
  // Nodes that join into one.
  flow: {
    d: 'M4.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM14.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM9.5 12.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
    a: 'M4 5.3L7 10.9M12 5.3L9 10.9',
  },
  // Something that repeats on its own: two arcs chasing, a dot at rest.
  routine: {
    d: 'M13 8a5 5 0 0 1-9 3M3 8a5 5 0 0 1 9-3',
    a: 'M12 2.6v2.7H9.3M4 13.4v-2.7h2.7',
    g: 'M8 8h.01',
  },
  // A tool at work: a ring of teeth. It turns a tooth at a time (icons.css).
  cog: {
    d: 'M8 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    a: 'M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4',
    g: 'M8 8h.01',
    d12: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  },
} as const satisfies Record<string, Glyph>;
