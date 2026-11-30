/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: Cheaper routes (Plan, Build, Review and Budget)
 *  Ref      |  UR3 · RF1b §6 · efficiency/Presets.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the presets panel declares, written before the
 *           |  component: its states (nothing to choose from, a
 *           |  builder that cannot call tools, Budget on) and what
 *           |  gives way.
 *  How      |  The story `efficiency.presets` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  It changes saved choices through Core; it emits no
 *           |  signal of its own.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const presetsSettings = defineContract({
  id: 'efficiency.presets',
  name: 'Cheaper routes',
  help: 'Plan, Build, Review gives each phase its own model. Budget points background work at cheap models, with Undo.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A panel in Settings › Models › Spend and limits.',
  },
  sizes: {
    fine: { min: [320, 360], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 420], ideal: 'the full width' },
  },
  givesWay: {
    order: ['the three pills stack', 'long model names wrap', 'the Budget list wraps'],
    never: ['the phase names', 'the switch and its words', 'the model chip'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'a-lot-of-data', 'hard-text'],
    own: ['builder-cannot-build', 'plan-build-review-on', 'budget-on', 'incomplete'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond'],
  actions: 'None',
  settings: [{ row: 'models.presets', views: ['page'] }],
  privacy: {
    private:
      'A private notebook never sends a summary or a lesson out; a pill that names a model on another network is the person’s own choice and the usual routing rules still apply.',
    proAdds: 'None. TODO(phase-6): Pro adds per-notebook presets and custom stages.',
  },
  devices: {
    tablet: 'The same panel.',
    touch: 'Each control is at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Three pills separated by a hairline and a surface tint; the switch is Aperture’s.',
    motion: 'Controls respond to the pointer as Aperture draws them.',
    performance: 'The same.',
  },
  gallery: {
    story: 'efficiency.presets',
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
          'Its controls are Aperture’s Select, Switch and Button, whose hover is drawn by aperture.materials.',
      },
      {
        item: 'press',
        reason:
          'Its controls are Aperture’s Select, Switch and Button, whose press is drawn by aperture.materials.',
      },
      {
        item: 'focus',
        reason:
          'Its controls are Aperture’s Select, Switch and Button, whose focus is drawn by aperture.materials.',
      },
      {
        item: 'disabled',
        reason: 'The controls disable themselves while a change is being saved; Aperture draws that.',
      },
    ],
  },
  showcase: {
    name: 'Cheaper routes',
    what: 'Plan, Build, Review and Budget, one choice each.',
    how: 'Each pill shows its model and how it is billed; Budget has Undo.',
  },
});
