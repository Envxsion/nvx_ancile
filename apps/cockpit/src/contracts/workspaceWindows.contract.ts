/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: floating windows
 *  Ref      |  UR3 · WS5a  · DESIGN §13.11, §13.18
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What floating windows inside Ancile declare, so the
 *           |  gallery holds them to every state they name.
 *  How      |  Its own file. The story `workspace.windows` draws each
 *           |  state; the check fails for any it omits. The actions
 *           |  are the registry's (workspace-actions.ts).
 *  Note     |  Windows across monitors with the desktop app (DK2),
 *           |  extension apps in windows (EA1), layouts set up by
 *           |  asking, and Pro window rules are not built here, so
 *           |  not declared.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export default defineContract({
  id: 'workspace.windows',
  name: 'Windows',
  help: 'Float a pane into a window: move it by its head, size it from an edge, drag it to an edge to snap it. Nothing floats until you float it.',
  intent: {
    intent: 'inspect',
    layer: 3,
    note: 'A window is a raised layer over the tiles: it places the surface it holds and adds no surface of its own.',
  },
  sizes: {
    fine: { min: [480, 480], ideal: 'the window' },
    touch: { min: [520, 520], ideal: 'the window' },
  },
  givesWay: {
    order: [
      'a window is clamped into the room (never under its surface’s minimum)',
      'a window wholly covered by another is not drawn',
      'a minimised window sits in the bar',
      'under 1100 px windows are tabs in the Panes sheet',
    ],
    never: ['the screen you opened', 'a window’s head out of the room'],
  },
  states: {
    shared: ['rest', 'dragging', 'touch', 'reduced-motion', 'size-class'],
    own: [
      'two-windows',
      'snap-preview',
      'minimised-in-bar',
      'maximised',
      'gone-thread',
      'small-screen',
      'hidden-with-show',
      'tabs-overflow',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'The live region says what moved, minimised or came back; a minimised window is a card in the bar, gathered with the folded panes. Nothing bold.',
  },
  motion: ['lift', 'arrive', 'transform', 'withdraw'],
  actions: [
    { id: 'float-pane', where: ['menu', 'key', 'keystone'] },
    { id: 'next-window', where: ['key', 'keystone'] },
    { id: 'previous-window', where: ['key', 'keystone'] },
    { id: 'restore-window', where: ['key', 'keystone'] },
    { id: 'snap-window-left', where: ['key', 'keystone'] },
    { id: 'snap-window-right', where: ['key', 'keystone'] },
    { id: 'snap-window-up', where: ['key', 'keystone'] },
    { id: 'snap-window-down', where: ['key', 'keystone'] },
  ],
  settings: 'None',
  privacy: {
    private:
      'A private notebook’s windows stay on this computer with its layout; they are never sent to Core.',
    proAdds: 'Window rules and layouts synced across computers.',
  },
  devices: {
    tablet: 'Windows do not float below 1100 px: they are tabs in the Panes sheet.',
    touch: 'Heads, their buttons and edges have 44 px hit areas; a window moves by its head.',
    pen: 'As touch.',
  },
  material: {
    rest: 'A window is a raised sheet over the tiles with a shadow; the tiles beneath keep their hairlines.',
    motion: 'A window settles into the place it lands on a spring; the place is outlined while it is held.',
    performance:
      'No travel: a window changes place at once; the landing outline and guides stay, they carry meaning.',
  },
  gallery: {
    story: 'workspace.windows',
    widths: [900, 1280],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'hover',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'press',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'focus',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: each window shows its own surface’s loading; the frame only places it.',
      },
      {
        item: 'error',
        reason:
          'The story marks it not applicable: a surface that cannot load shows its own error inside the window, as in a pane.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: with no window floated nothing is drawn (QU1), which is the tiler’s own rest.',
      },
    ],
  },
  showcase: {
    name: 'Windows over your tiles',
    what: 'Float a thread, a flow or the memory inbox, move it aside, and bring it back from the bar.',
    how: 'Windows snap to halves, thirds, quarters and each other; the tiles stay as they were.',
  },
});
