/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: this computer's guards
 *  Ref      |  UR3 · 0.2.0 row C2 · compute/ThisComputer.tsx ·
 *           |  shell/GuardSegment.tsx · spec C2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Compute screen's "This computer" section and
 *           |  the status bar's guard segment declare: the readings,
 *           |  each way the guards can be in force, readings that
 *           |  cannot be taken, and the screen with and without nodes.
 *  How      |  The story `compute.guard` draws every state listed
 *           |  here; the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const CONTROLS =
  'Its buttons and links are Aperture components, which draw their hover, press, focus and disabled looks; this adds no look of its own to them.';

export const computeGuard = defineContract({
  id: 'compute.guard',
  name: 'This computer’s guards',
  help: 'Memory, disk and processor against the lines NVX Ancile holds work back at, what is waiting, stray processes with Stop, and the one place to see nodes, costs and rules.',
  intent: {
    intent: 'watch',
    layer: 2,
    note: 'A section of the Compute screen, and a segment in the status bar that exists only while something is wrong.',
  },
  sizes: {
    fine: { min: [320, 120], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 140], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the notes under each reading wrap',
      'the readings stack in one column',
      'the status bar segment keeps its icon and drops its words',
    ],
    never: ['each reading’s value', 'the Stop button on a stray', 'the sentence saying what is held back'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'hard-text'],
    own: ['normal', 'low-memory', 'critical-memory', 'disk-low', 'strays', 'unknown-readings', 'nodes'],
  },
  signals: { emits: 'None', uses: ['guard.changed', 'compute.changed'], proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'A bar instrument while something is wrong: it never moves, glows or toasts, so it cannot outrank live work.',
  },
  motion: ['respond', 'arrive', 'withdraw'],
  actions: 'None',
  settings: [
    { row: 'computer.hostGuard', views: ['page'] },
    { row: 'computer.memoryLow', views: ['page'] },
    { row: 'computer.memoryCritical', views: ['page'] },
    { row: 'computer.diskWarn', views: ['page'] },
    { row: 'computer.diskPause', views: ['page'] },
  ],
  privacy: {
    private:
      'Nothing here is about a notebook: the guards read numbers about this computer and send nothing anywhere.',
    proAdds:
      'None. TODO(phase-6): Pro adds Groups, Schedules and Placement tabs beside Rules, reading the same rule model.',
  },
  devices: {
    tablet: 'The readings in two columns.',
    touch: 'The segment and Stop are 44 px high with large targets on.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline tiles on the settings surface; a thin bar of colour at a tile’s edge when its line is crossed.',
    motion: 'A reading eases to its new value; the segment arrives and withdraws quietly.',
    performance: 'The same, without the ease.',
  },
  gallery: {
    story: 'compute.guard',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      { item: 'rest', reason: 'It rests in the normal state it declares.' },
      { item: 'hover', reason: CONTROLS },
      { item: 'press', reason: CONTROLS },
      { item: 'focus', reason: CONTROLS },
      { item: 'disabled', reason: CONTROLS },
    ],
  },
  showcase: {
    name: 'Ancile never tips your computer over',
    what: 'When memory or disk runs short, work that can wait waits, and the bar says so.',
    how: 'A turn you are watching is never stopped; everything goes on by itself when there is room.',
  },
});
