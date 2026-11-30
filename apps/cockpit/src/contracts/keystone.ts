/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: Keystone, the everything bar
 *  Ref      |  UR3 · K2a (spec K2a §6) · DX1 (the Keystone row)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What Keystone (Ctrl K) declares, so the gallery holds
 *           |  its story to every state it names.
 *  How      |  The story `palette.keystone` draws each state below in
 *           |  the window (Keystone is a layer, not a tile), at the
 *           |  three window widths, in both worlds, with a fine
 *           |  pointer and with touch.
 *  Note     |  `keystone-trigger-word` is the action panel's own row,
 *           |  not in the action registry, so it is proposed.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const keystone = defineContract({
  id: 'palette.keystone',
  name: 'Keystone',
  help: 'One box for everything: find any object, run any command, work out a sum, or ask about NVX Ancile.',
  intent: {
    intent: 'transient',
    layer: 4,
    note: 'Opens over everything but the gate, does one thing, and goes.',
  },
  sizes: {
    fine: {
      min: [320, 280],
      ideal: '720 wide (90% of a narrow window), a list up to 58% of the window high, an answer up to 85%',
    },
    touch: { min: [360, 320], ideal: '90% of the window wide, a list up to 58% high, an answer up to 85%' },
  },
  givesWay: {
    order: [
      "the foot's hints for keys that do not apply",
      'the chips under an empty box (to the placeholder)',
      "a row's meta",
      "a row's second line",
    ],
    never: ['the box', 'the highlighted row', 'a confirm', 'the guide’s citations'],
  },
  states: {
    shared: [
      'rest',
      'focus',
      'loading',
      'empty',
      'no-match',
      'partial',
      'core-away',
      'stale',
      'a-lot-of-data',
      'hard-text',
      'private-notebook',
      'pro',
    ],
    own: [
      'now',
      'typing',
      'prefix-commands',
      'prefix-agents',
      'prefix-tags',
      'prefix-settings',
      'prefix-ask',
      'prefix-web',
      'prefix-cost',
      'prefix-files',
      'tool-answer',
      'command-preview',
      'one-question',
      'confirm',
      'guide-answer',
      'trigger-word',
      'slow-places',
      'scope-chip',
      'filters-open',
      'tall-answer',
      'answer-streaming',
      'answer-citations',
      'answer-private-no-model',
      'chain-preview',
      'chain-paused',
      'command-held',
      'surface-from-view',
      'surface-streaming',
      'surface-with-action',
      'surface-private-no-model',
      'surface-still',
      'surface-weather',
      'surface-stocks',
      'surface-guide-explainer',
    ],
  },
  signals: {
    emits: ['terminal.command.started', 'terminal.command.ended'],
    uses: ['approval.requested', 'agents.working', 'spend', 'privacy'],
    proposed: 'None',
  },
  attention: {
    class: 'waiting',
    claims:
      'Now claims a badge for approvals waiting (waiting on you), agents working (live work), spend (value) and a failed command (other): never a bold move.',
  },
  motion: ['respond', 'arrive', 'withdraw'],
  actions: [
    { id: 'open', where: ['keystone', 'key'] },
    { id: 'open-new-window', where: ['keystone', 'key'] },
    { id: 'pin', where: ['keystone'] },
    { id: 'keystone-trigger-word', where: ['keystone'], proposed: true },
    { id: 'keystone-friction', where: ['keystone'], proposed: true },
  ],
  settings: [
    { row: 'accessibility.keystoneTriggers', views: ['page', 'keystone'] },
    { row: 'accessibility.keystoneFriction', views: ['page', 'keystone'] },
  ],
  privacy: {
    private:
      'Nothing typed leaves this computer: passages are searched by their words in that notebook, the web is never asked, and guide answers need no model. An answer in the bar comes from a model on this computer, or says it needs one.',
    proAdds: 'A gilt hairline along its top edge.',
  },
  devices: {
    tablet: 'The same layer at the window’s width less a gutter; the chips wrap.',
    touch: 'Rows 44 px high, chips 36 px.',
    pen: 'As touch.',
  },
  material: {
    rest: 'Deep glass, the one surface that refracts; in Pro a thin gold line along the top edge.',
    motion: 'A fade in and out; rows that land later go below, so the one in hand never moves.',
    performance: 'Solid, no blur, the same rows.',
  },
  gallery: {
    story: 'palette.keystone',
    widths: [400, 900, 1400],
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
        item: 'error',
        reason:
          'The story marks it not applicable: a source that fails is left out quietly; the others still show (see partial).',
      },
    ],
  },
  showcase: {
    name: 'Keystone',
    what: 'One box for every thread, file, setting and command.',
    how: 'Plain words show a preview first; sums, costs and the guide answer in place.',
  },
});
