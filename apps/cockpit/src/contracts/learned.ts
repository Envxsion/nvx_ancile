/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: What NVX Ancile has learned
 *  Ref      |  UR3 · IL1a §6 · learned/Learned.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the signal layer's Settings panel declares,
 *           |  written before the component: its states (nothing yet,
 *           |  learning, enough evidence, reset, a private notebook)
 *           |  and what gives way first.
 *  How      |  The story `learned.settings` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  `signals.changed` is proposed: today the panel reads on
 *           |  open. TODO(phase-5): subscribe when the bus carries it.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const learnedSettings = defineContract({
  id: 'learned.settings',
  name: 'What NVX Ancile has learned',
  help: 'How each model and helper model has done for you, where each number came from, and Reset.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A panel in Settings › Models › Defaults and routing.',
  },
  sizes: {
    fine: { min: [320, 480], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 520], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the counts behind a record fold into “Where this comes from”',
      'the task words wrap under the name',
    ],
    never: ['the model’s name', 'its state line', 'Reset'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'private-notebook', 'a-lot-of-data', 'hard-text'],
    own: ['learning', 'enough-evidence', 'reset'],
  },
  signals: { emits: 'None', uses: ['signals.changed'], proposed: ['signals.changed'] },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [
    { row: 'models.learned', views: ['page'] },
    { row: 'privacy.privateSignals', views: ['page'] },
  ],
  privacy: {
    private: 'Says that a private notebook’s records stay in it unless Private notebooks shares them.',
    proAdds: 'None. TODO(phase-6): Pro’s team records and evidence reports join this panel.',
  },
  devices: {
    tablet: 'The same rows.',
    touch: 'Reset and each disclosure at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline rows on the settings surface; a thin ink meter under a record with evidence.',
    motion: 'Reset responds, then the row settles into its new state.',
    performance: 'The same, without the settle.',
  },
  gallery: {
    story: 'learned.settings',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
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
    ],
  },
  showcase: {
    name: 'It learns what works for you',
    what: 'Checks, corrections and picks become a record per model, used within each tier.',
    how: 'Counts only, never your words; every model can be reset.',
  },
});
