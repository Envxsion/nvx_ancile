/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: What I'd change (the weekly card)
 *  Ref      |  UR3 · RF1c §6 · efficiency/Retro.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the weekly card declares, written before the
 *           |  component: its states (a suggestion waiting, one that
 *           |  needs your yes, an applied one with Undo, one rolled
 *           |  back, advice only) and what gives way.
 *  How      |  The story `efficiency.retro` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  It changes settings through Core; it emits no signal
 *           |  of its own.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const retroSettings = defineContract({
  id: 'efficiency.retro',
  name: 'What I’d change',
  help: 'Once a week, a few suggestions from your own answers, each with the numbers behind it. Nothing changes until you accept it, and every change has Undo.',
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
    order: [
      'the buttons wrap under the evidence',
      'long model names wrap',
      'the list scrolls inside the panel',
    ],
    never: ['the suggestion’s title', 'its evidence line', 'Accept', 'Undo'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'a-lot-of-data', 'hard-text'],
    own: ['proposed', 'needs-your-yes', 'applied', 'rolled-back', 'advice-only'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond'],
  actions: 'None',
  settings: [{ row: 'models.retro', views: ['page'] }],
  privacy: {
    private:
      'No suggestion names a private notebook, and its answers are left out of the evidence; the pass runs on this computer and asks no model.',
    proAdds:
      'None. TODO(phase-6): Pro adds shadow tests before a suggestion, wider auto-apply and team retrospectives.',
  },
  devices: {
    tablet: 'The same panel.',
    touch: 'Each control is at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Each suggestion is separated by a hairline and a surface tint; the buttons are Aperture’s.',
    motion: 'Controls respond to the pointer as Aperture draws them.',
    performance: 'The same.',
  },
  gallery: {
    story: 'efficiency.retro',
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
        reason: 'Its controls are Aperture’s Button, whose hover is drawn by aperture.materials.',
      },
      {
        item: 'press',
        reason: 'Its controls are Aperture’s Button, whose press is drawn by aperture.materials.',
      },
      {
        item: 'focus',
        reason: 'Its controls are Aperture’s Button, whose focus is drawn by aperture.materials.',
      },
      {
        item: 'disabled',
        reason: 'The buttons disable themselves while a change is being saved; Aperture draws that.',
      },
    ],
  },
  showcase: {
    name: 'What I’d change',
    what: 'A few suggestions each week, with the numbers behind each.',
    how: 'Accept applies one; Undo takes it back.',
  },
});
