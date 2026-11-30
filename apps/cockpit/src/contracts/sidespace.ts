/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the side space
 *  Ref      |  UR3 · UX1a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the side space beside the thread declares, written
 *           |  before it was built, so the gallery holds it to every
 *           |  state it names.
 *  How      |  Its own file. The story `workspace.sidespace` draws
 *           |  each state; the check fails for any it omits. The
 *           |  actions are the registry's (workspace-actions.ts).
 *  Note     |  Named layouts per notebook and layouts synced across
 *           |  devices are Pro and SY1; not declared here.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const sidespace = defineContract({
  id: 'workspace.sidespace',
  name: 'Side space',
  help: 'Open the sources of an answer, why, its steps or a second thread beside the thread. Nothing opens until you ask.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'Panes that follow the answer you are reading; they place what each surface declares and add no surface of their own to the thread.',
  },
  sizes: {
    fine: { min: [480, 480], ideal: 'the window' },
    touch: { min: [520, 520], ideal: 'the window' },
  },
  givesWay: {
    order: [
      'a second thread folds into the bar',
      'the steps of the run fold into the bar',
      'why folds into the bar',
      'the cited sources fold into the bar',
      'inactive tab labels (to icons with titles)',
    ],
    never: [
      'the thread you are reading',
      'the composer',
      'a line shorter than 60 characters while room allows',
    ],
  },
  states: {
    shared: ['rest', 'touch', 'reduced-motion', 'size-class'],
    own: [
      'side-space-empty',
      'one-pane',
      'two-panes',
      'folded-with-note',
      'laptop',
      'desktop',
      'wide',
      'ultrawide',
      'compact-density',
      'zoom-200',
      'zoom200',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'The tiler’s one quiet line after a fold ("Folded Steps into the bar: not enough room. Choose it in the bar to show it."), a badge of class other, gathered with the bar.',
  },
  motion: ['arrive', 'withdraw', 'transform'],
  actions: [
    { id: 'open-cited-pane', where: ['menu', 'keystone'] },
    { id: 'open-why-pane', where: ['menu', 'keystone'] },
    { id: 'open-steps-pane', where: ['menu', 'keystone'] },
    { id: 'open-second-thread', where: ['menu', 'keystone'] },
    { id: 'close-side-space', where: ['menu', 'keystone'] },
  ],
  settings: [{ row: 'look.density', views: ['page', 'keystone'] }],
  privacy: {
    private:
      'A private notebook’s record of what it docked stays on this computer; it is never sent to Core.',
    proAdds: 'Named layouts per notebook, and layouts synced across computers.',
  },
  devices: {
    tablet: 'One pane; the side space is not drawn. Other panes open from the Panes sheet.',
    touch: 'Panes have 44 px heads and gutters; nothing is on hover only.',
    pen: 'As touch.',
  },
  material: {
    rest: 'Each pane is a sheet set into the ground with a hairline; the thread keeps the widest, calmest sheet.',
    motion: 'A pane arrives from its edge and withdraws toward the bar it folds into.',
    performance: 'No travel: panes appear and fold at once.',
  },
  gallery: {
    story: 'workspace.sidespace',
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
          'The story marks it not applicable: each pane shows its own loading; the side space only places them.',
      },
      {
        item: 'error',
        reason:
          'The story marks it not applicable: a pane that cannot load shows the tiler’s error line; WS4a draws that state.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: the side space empty is its own state, side-space-empty, drawn below.',
      },
    ],
  },
  showcase: {
    name: 'Room for what you open',
    what: 'On a wide screen, sources, why and steps sit beside the thread, only when you ask.',
    how: 'Lines stay readable; panes fold away in a fixed order as the window narrows.',
  },
});
