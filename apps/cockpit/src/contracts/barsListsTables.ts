/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: bars, lists and tables
 *  Ref      |  UR3 · UO1d (§6) ·
 *           |  packages/aperture/src/{bar,list,table}.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What each Aperture family that lays out a screen
 *           |  declares: bars, lists and tables. Every screen draws its
 *           |  toolbar, its rows and its tables from these, so their
 *           |  states are held here once.
 *  How      |  The stories aperture.bars, .lists and .tables draw every
 *           |  state listed; the gallery fails for any they omit.
 * ------------------------------------------------------------------
 */

import type { DesignContractInput } from '@nvx/contracts/design-contract';
import { defineContract } from './define';

const GALLERY: { widths: number[]; worlds: ('day' | 'night')[]; inputs: ('fine' | 'touch')[] } = {
  widths: [240, 560],
  worlds: ['day', 'night'],
  inputs: ['fine', 'touch'],
};

const shared = {
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  actions: 'None',
  settings: 'None',
  attention: {
    class: 'None',
    claims: 'None of its own: what a segment or a row claims stays with the screen that draws it.',
  },
  privacy: {
    private: 'No change: it looks and answers the same in a private notebook.',
    proAdds: 'None',
  },
} satisfies Partial<DesignContractInput>;

export const bars = defineContract({
  ...shared,
  id: 'aperture.bars',
  name: 'Bars',
  help: 'The title bar, the status bar and a screen toolbar: a row of parts that give way into a More menu when the window is narrow.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'Along the top and foot of the window, or the head of a screen.',
  },
  sizes: {
    fine: { min: [160, 24], ideal: 'the window wide; parts 24 high, the status bar 30' },
    touch: { min: [200, 40], ideal: 'parts 40 high (44 at large targets)' },
  },
  givesWay: {
    order: ['a part cuts its words with an ellipsis', 'the last parts move into the More menu'],
    never: ['live state (Stop everything, approvals, health)', 'the focus line', 'the More menu'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'selected', 'disabled', 'hard-text'],
    own: ['attention', 'overflow'],
  },
  motion: ['respond'],
  devices: {
    tablet: 'The same.',
    touch: 'Every part is at least 40 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A flat row on the chrome, parts separated by hairlines; the live part is a raised plate.',
    motion: 'A part under the pointer takes a faint wash; pressing deepens it.',
    performance: 'The same; no transition.',
  },
  gallery: { story: 'aperture.bars', ...GALLERY },
  checklist: {
    exempt: [
      { item: 'loading', reason: 'A bar is drawn at once: a part that waits shows its own wait.' },
      { item: 'error', reason: 'A bar cannot fail: a part that can says so in its own words.' },
      { item: 'empty', reason: 'A bar with nothing in it is not drawn.' },
    ],
  },
  showcase: {
    name: 'Bars that give way',
    what: 'When a bar runs out of room its last parts fold into a More menu instead of being cut off.',
    how: 'The same parts, hover wash and focus line on every bar in the app.',
  },
});

export const lists = defineContract({
  ...shared,
  id: 'aperture.lists',
  name: 'Lists',
  help: 'Rows with a mark, a title, a few words of detail and quiet actions on the right.',
  intent: { intent: 'read', layer: 2, note: 'Inside a tile, the sidebar or a panel.' },
  sizes: {
    fine: { min: [200, 40], ideal: 'the container wide; rows 40 high' },
    touch: { min: [200, 44], ideal: 'rows 44 high' },
  },
  givesWay: {
    order: [
      'the title cuts with an ellipsis',
      'the detail wraps',
      'the actions stay (they are never removed)',
    ],
    never: ['the title', 'the focus line', 'the row you are in'],
  },
  states: {
    shared: [
      'rest',
      'hover',
      'press',
      'focus',
      'selected',
      'disabled',
      'loading',
      'empty',
      'error',
      'hard-text',
    ],
    own: ['active', 'actions', 'arrive', 'dense'],
  },
  motion: ['respond', 'arrive'],
  devices: {
    tablet: 'The same.',
    touch: 'Rows are 44 high and the actions are always drawn.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'Rows separated by a hairline; the row you are in has a line of signal along its edge.',
    motion: 'The first four rows arrive one beat apart, the rest together; Reduced motion is one fade.',
    performance: 'The same rows; no arrival.',
  },
  gallery: { story: 'aperture.lists', ...GALLERY },
  checklist: { exempt: [] },
  showcase: {
    name: 'Rows that stay quiet',
    what: 'A row shows its actions when you point at it or tab into it, and always on touch.',
    how: 'Arrows, Home, End and a typed letter move through a list.',
  },
});

export const tables = defineContract({
  ...shared,
  id: 'aperture.tables',
  name: 'Tables',
  help: 'Rows you compare across columns, with a header that stays put and numbers lined up on the right.',
  intent: { intent: 'read', layer: 2, note: 'Inside a tile, a dialog or a panel.' },
  sizes: {
    fine: { min: [240, 80], ideal: 'the container wide; rows as tall as their words' },
    touch: { min: [240, 88], ideal: 'a choosable row and a sort button 44 high' },
  },
  givesWay: {
    order: ['a cell wraps', 'the table scrolls sideways inside its own box'],
    never: ['the header', 'the page (it never scrolls sideways)', 'the sort buttons'],
  },
  states: {
    shared: [
      'rest',
      'hover',
      'press',
      'focus',
      'selected',
      'disabled',
      'loading',
      'empty',
      'error',
      'hard-text',
    ],
    own: ['sorted', 'overflow'],
  },
  motion: ['respond'],
  devices: {
    tablet: 'The same.',
    touch: 'A choosable row and a sort button are 44 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A header on a surface tint with a hairline under it; rows divided by hairlines, no shadow.',
    motion: 'A choosable row takes a faint wash under the pointer.',
    performance: 'The same; no transition.',
  },
  gallery: { story: 'aperture.tables', ...GALLERY },
  checklist: { exempt: [] },
  showcase: {
    name: 'Tables that hold their header',
    what: 'The header stays in view, numbers line up, and a wide table scrolls inside its own box.',
    how: 'Enter sorts a column and Space chooses a row, from the keyboard.',
  },
});
