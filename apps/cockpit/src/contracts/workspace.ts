/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the workspace (the tiler)
 *  Ref      |  UR3 · rows WS1, WS4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the tiler declares, written before it was built
 *           |  (spec WS4a), so the gallery holds it to
 *           |  every state it names.
 *  How      |  Its own file. The story `workspace.tiler` draws each
 *           |  state; the check fails for any it omits. The actions
 *           |  are the registry's (workspace-actions.ts, actions.ts).
 *  Note     |  Floating panes (WS5), layouts per set of screens and
 *           |  the calm centre (UX1), and the tile's back (PX1) are
 *           |  not built here, so not declared.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const workspace = defineContract({
  id: 'workspace.tiler',
  name: 'Workspace',
  help: 'Panes side by side: drag a tab to an edge, or use Ctrl+Alt with the arrows.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'A behaviour around the panes, not a pane: it places what each surface declares (read, write, watch, inspect or transient).',
  },
  sizes: {
    fine: { min: [360, 480], ideal: 'the window' },
    touch: { min: [400, 520], ideal: 'the window' },
  },
  givesWay: {
    order: [
      'unpinned splits move to keep each minimum',
      'a side pane stacks as a tab of its neighbour',
      'a side pane folds into the bar',
      'inactive tab labels (to icons with titles)',
      'every pane but the screen (under 1100 px: the Panes sheet)',
    ],
    never: ['the screen you opened', 'a pane under its minimum'],
  },
  states: {
    shared: ['rest', 'focus', 'dragging', 'core-away', 'size-class', 'touch', 'reduced-motion', 'error'],
    own: [
      'one-pane',
      'two-splits',
      'three-splits',
      'tabs',
      'snap-preview',
      'too-small-stacked',
      'folded',
      'maximised',
      'deleted-content',
      'narrow-sheet',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'The one quiet line after the tiler gives way ("Stacked Sources as a tab: not enough room"), a badge of class other, gathered with the bar; never a bold move.',
  },
  motion: ['lift', 'arrive', 'transform', 'withdraw'],
  actions: [
    { id: 'split-pane-right', where: ['menu', 'key', 'keystone'] },
    { id: 'split-pane-down', where: ['menu', 'key', 'keystone'] },
    { id: 'focus-pane-left', where: ['key', 'keystone'] },
    { id: 'focus-pane-next', where: ['key', 'keystone'] },
    { id: 'move-pane-left', where: ['key', 'keystone'] },
    { id: 'stack-pane', where: ['menu', 'key', 'keystone'] },
    { id: 'maximise-pane', where: ['menu', 'key', 'keystone'] },
    { id: 'fold-pane', where: ['menu', 'key', 'keystone'] },
    { id: 'close-pane', where: ['menu', 'key', 'keystone'] },
    { id: 'save-layout', where: ['menu', 'keystone'] },
    { id: 'reset-layout', where: ['menu', 'keystone'] },
    { id: 'export-layout', where: ['menu', 'keystone'] },
    { id: 'import-layout', where: ['menu', 'keystone'] },
    { id: 'notebook-keeps-layout', where: ['menu', 'keystone'] },
  ],
  settings: 'None',
  privacy: {
    private: 'A private notebook’s own layout stays on this computer; it is never sent to Core.',
    proAdds: 'Automatic tiling rules, several saved workspaces and layouts synced across computers.',
  },
  devices: {
    tablet: 'One pane; the side panel and the terminal slide over, other panes open from the Panes sheet.',
    touch: 'Hold a head 300 ms to lift it; gutters have a 44 px hit area.',
    pen: 'As touch: hold to lift.',
  },
  material: {
    rest: 'Each pane is a sheet set into the ground with a hairline; the ground shows in the gutters between them.',
    motion:
      'A lifted pane rises above the rest; where it can land is drawn as an outline with small round joins on the shared edge.',
    performance: 'No travel: panes change place at once; outlines and joins stay, they carry meaning.',
  },
  gallery: {
    story: 'workspace.tiler',
    widths: [560, 900, 1280],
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
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: the workspace draws at once from the last good layout; each pane shows its own loading.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: the screen you opened is always a pane, so the workspace is never empty.',
      },
    ],
  },
  showcase: {
    name: 'A workspace you can tile',
    what: 'Threads, sources, notes and the terminal side by side, arranged by drag or by keys.',
    how: 'Panes never go under their minimum: the tiler stacks or folds them and says so.',
  },
});
