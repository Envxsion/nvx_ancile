/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the tile family
 *  Ref      |  UR3 · UO1c (§6) ·
 *           |  packages/aperture/src/tile.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Aperture Tile declares: the working surface
 *           |  every framed pane in the workspace is drawn on, with
 *           |  its head, dock marks, press dip and focus line.
 *  How      |  The story aperture.tiles draws every state listed; the
 *           |  gallery fails for any it omits. Layer 2 (DX1 §04), 3
 *           |  while held.
 *  Note     |  Looks are described by material and light only.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const tiles = defineContract({
  id: 'aperture.tiles',
  name: 'Tiles',
  help: 'The working surface every pane is drawn on: a head with its tabs and actions, and the content under it.',
  intent: {
    intent: 'read',
    layer: 2,
    note: 'Each tile carries its surface’s own intent (read, write, watch, inspect, transient); the tiler weighs it.',
  },
  sizes: {
    fine: { min: [240, 160], ideal: 'the surface’s ideal (surfaces.ts); the head 32 high' },
    touch: { min: [280, 200], ideal: 'the head 44 high (48 with large targets)' },
  },
  givesWay: {
    order: ['the other tabs keep only their icon', 'every tab keeps only its icon', 'the grip narrows'],
    never: ['the live tab', 'the pane menu', 'the corner', 'the focus line'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'dragging', 'hard-text', 'private-notebook', 'pro'],
    own: ['live'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'None',
    claims:
      'None: the focus line marks the tile in use; a live tile’s light is its surface’s state, never a claim.',
  },
  motion: ['respond', 'lift'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'A private notebook’s tiles wear the private edge: a crenellated top edge and double rails.',
    proAdds: 'The gilt top edge (the edition edge); the Pro look itself is PR5.',
  },
  devices: {
    tablet: 'The same; the head grows to the touch size.',
    touch: 'The head is 44 high and every action in it 40 by 40 or more.',
    pen: 'Hover answers as it does for a pointer; dock marks show.',
  },
  material: {
    rest: 'A solid slab cut at two corners, its thickness on the shadow side; by Day a contact shadow, by Night a lit rim.',
    motion:
      'The contact shadow tightens under the pointer and the tile dips when pressed; a live tile casts again.',
    performance: 'A flat face and a hairline; nothing moves.',
  },
  gallery: {
    story: 'aperture.tiles',
    widths: [240, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      { item: 'disabled', reason: 'A tile is never disabled: a control in its head can be, and says why.' },
      { item: 'loading', reason: 'A tile draws at once; the surface inside shows its own loading.' },
      { item: 'error', reason: 'A tile cannot fail on its own: the surface inside says what went wrong.' },
      { item: 'empty', reason: 'A tile always holds a surface; an empty one is the surface’s own state.' },
    ],
  },
  showcase: {
    name: 'Tiles you can feel',
    what: 'Every pane is one slab: cut corners, a lit edge, and a violet line along the top of the one in use.',
    how: 'Hover the head for dock marks; press it and the tile dips into its shadow.',
  },
});
