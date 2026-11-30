/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram kinds: a glyph and a line weight
 *  Ref      |  roadmap DI1 · packages/contracts/src/diagram.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a node or a link is shows by its glyph and the
 *           |  weight of its line, never by a hue, so a diagram reads
 *           |  the same in Day, Night, high contrast and for someone
 *           |  who does not see colour. Violet is left for focus.
 *  How      |  One table per kind: the glyph's strokes (a 16 grid, one
 *           |  round pen, no fill, like the icon set), the weight of the
 *           |  node's outline or the link's line, a dash for the one
 *           |  link kind that is "if the first fails" (fallback), and
 *           |  the words used in the detail card and the screen
 *           |  reader's label.
 *  Note     |  The glyph paths are plain data drawn by DiagramView and
 *           |  by export.ts alike, so a saved SVG matches the screen.
 * ------------------------------------------------------------------
 */

import type { DiagramLinkKind, DiagramNodeKind } from '@nvx/contracts';

export interface NodeKindStyle {
  /** Words for people: the detail card and the screen reader. */
  word: string;
  /** The outline's weight, in diagram pixels. */
  weight: number;
  /** Path data on a 16 grid, drawn with one round pen. */
  glyph: readonly string[];
}

export const NODE_KINDS: Readonly<Record<DiagramNodeKind, NodeKindStyle>> = {
  service: {
    word: 'Service',
    weight: 2.25,
    glyph: ['M2.5 3.5h11v9h-11z', 'M8 6.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z'],
  },
  component: { word: 'Component', weight: 1.5, glyph: ['M2.5 4h11v8h-11z', 'M5.5 4V2.5M10.5 4V2.5'] },
  store: {
    word: 'Data store',
    weight: 1.5,
    glyph: [
      'M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2z',
      'M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4',
      'M3 8c0 1.1 2.2 2 5 2s5-.9 5-2',
    ],
  },
  queue: { word: 'Queue', weight: 1.5, glyph: ['M2 4h12M2 8h12M2 12h7', 'M11.5 10.5L14 12l-2.5 1.5'] },
  external: {
    word: 'Outside system',
    weight: 1,
    glyph: ['M9 2.5h4.5V7', 'M13.5 2.5L7.5 8.5', 'M12 10.5v3H2.5V4.5H6'],
  },
  actor: {
    word: 'Person',
    weight: 1,
    glyph: ['M8 2.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z', 'M3 14c0-3 2.2-4.5 5-4.5s5 1.5 5 4.5'],
  },
  step: { word: 'Step', weight: 1.5, glyph: ['M2.5 8h9', 'M8.5 4.5L12 8l-3.5 3.5'] },
  decision: { word: 'Decision', weight: 2, glyph: ['M8 2l6 6-6 6-6-6z'] },
  note: { word: 'Note', weight: 1, glyph: ['M3.5 2h6l3 3v9h-9z', 'M9.5 2v3h3'] },
};

export interface LinkKindStyle {
  word: string;
  weight: number;
  /** A dash pattern, for a link that is only taken if another fails. */
  dash?: string;
}

export const LINK_KINDS: Readonly<Record<DiagramLinkKind, LinkKindStyle>> = {
  flow: { word: 'then', weight: 1.5 },
  calls: { word: 'calls', weight: 2 },
  reads: { word: 'reads', weight: 1.25 },
  writes: { word: 'writes', weight: 2.75 },
  depends: { word: 'depends on', weight: 1 },
  fallback: { word: 'falls back to', weight: 1.25, dash: '6 4' },
};

/** The widest kind word, for the legend. */
export const KIND_ORDER: readonly DiagramNodeKind[] = [
  'service',
  'component',
  'store',
  'queue',
  'external',
  'actor',
  'step',
  'decision',
  'note',
];
