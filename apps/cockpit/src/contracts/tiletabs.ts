/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the tile tab strip
 *  Ref      |  UR3 · UO1e (§6) ·
 *           |  packages/aperture/src/tiletabs.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Aperture tab strip a tile carries in its head
 *           |  declares: the tabs of a pane and of the terminal.
 *  How      |  The story aperture.tiletabs draws every state listed;
 *           |  the gallery fails for any it omits.
 *  Note     |  Looks are described by material and light only.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const tileTabs = defineContract({
  id: 'aperture.tiletabs',
  name: 'Tile tabs',
  help: 'The tabs in a pane’s head: the one open hangs from a line along its top; more than fit open in a menu.',
  intent: {
    intent: 'read',
    layer: 2,
    note: 'A control strip inside a tile; it carries the tile’s layer and asks for no attention of its own.',
  },
  sizes: {
    fine: { min: [160, 28], ideal: 'as wide as the head leaves it; 32 high' },
    touch: { min: [160, 44], ideal: 'the head’s touch height; every close button 40 by 40 or more' },
  },
  givesWay: {
    order: ['the other tabs keep only their icon', 'the strip scrolls and its menu appears'],
    never: ['the open tab', 'the close button of the open tab', 'the menu of every tab'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'hard-text'],
    own: ['active', 'dirty', 'closing', 'overflow'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'None',
    claims: 'None: the line and notch mark the open tab; they turn violet only while the tile is in use.',
  },
  motion: ['respond'],
  actions: 'None',
  settings: 'None',
  privacy: { private: 'Draws the same in a private notebook.', proAdds: 'Nothing.' },
  devices: {
    tablet: 'The same; tabs grow to the touch height.',
    touch: 'Tabs are 44 high; the close button and the menu are 40 by 40 or more.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'Plain words on the head; the open tab has a hairline along its top and a swallowtail notch at its foot.',
    motion: 'Colour eases in over a few milliseconds on hover; nothing else moves.',
    performance: 'The same, with no transitions.',
  },
  gallery: {
    story: 'aperture.tiletabs',
    widths: [240, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      { item: 'disabled', reason: 'A tab is never disabled; one on its way out is the closing state.' },
      { item: 'loading', reason: 'Tabs draw at once; the surface under them shows its own loading.' },
      { item: 'error', reason: 'A strip cannot fail on its own; the surface says what went wrong.' },
      { item: 'empty', reason: 'A strip with no tabs is not drawn.' },
    ],
  },
  showcase: {
    name: 'Tabs that hang',
    what: 'The open tab hangs from a line along its top, with a notch at its foot.',
    how: 'Use the arrow keys, Home and End to move, and Delete to close a tab.',
  },
});
