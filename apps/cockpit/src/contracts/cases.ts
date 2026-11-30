/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: "This was wrong" (the dialog and the cases)
 *  Ref      |  UR3 · SC11 · cases/Cases.tsx · spec DX6-SC11 §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the dialog and the case list declare: their
 *           |  states (the dialog ready, saving and failed; a failing
 *           |  case, a fixed one, one that stays on this computer)
 *           |  and what gives way.
 *  How      |  The story `cases.intake` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  It changes no permission. It emits no signal of its
 *           |  own: a case is a file on this computer.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const casesIntake = defineContract({
  id: 'cases.intake',
  name: 'This was wrong',
  help: 'When a decision in the log was wrong, save it as a case. It is kept with the call hidden of any key, and listed as failing until its fix lands. Nothing about your permissions changes.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A dialog from a row of the decision log (Settings › Health), and a Cases fold under that log.',
  },
  sizes: {
    fine: { min: [320, 320], ideal: 'the dialog at 420 wide; the list at the settings column' },
    touch: { min: [360, 360], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the row’s meta wraps under its title',
      'the row’s buttons wrap',
      'the list scrolls inside its fold',
    ],
    never: ['the two choices in the dialog', 'Save case', 'Failing or Fixed on a row'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'a-lot-of-data', 'hard-text'],
    own: ['dialog', 'saving', 'save-failed', 'failing-case', 'fixed-case', 'stays-here'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a dialog you opened and a list you opened claim nothing.' },
  motion: ['respond'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'A case from a private notebook is marked and stays on this computer: it is left out of the shared export and never sent anywhere.',
    proAdds: 'None. Safety is never paywalled.',
  },
  devices: {
    tablet: 'The same dialog and list.',
    touch: 'Each control is at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'The dialog is Aperture’s Dialog; rows are separated by a hairline and a surface tint.',
    motion: 'Controls respond to the pointer as Aperture draws them.',
    performance: 'The same.',
  },
  gallery: {
    story: 'cases.intake',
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
        reason: 'Its controls are Aperture’s Button and ListRow, drawn by aperture.materials.',
      },
      {
        item: 'press',
        reason: 'Its controls are Aperture’s Button and ListRow, drawn by aperture.materials.',
      },
      {
        item: 'focus',
        reason: 'Its controls are Aperture’s Button and ListRow, drawn by aperture.materials.',
      },
      { item: 'disabled', reason: 'Save case is busy while saving; Aperture draws that.' },
    ],
  },
  showcase: {
    name: 'This was wrong',
    what: 'Turn a wrong decision into a case that fails until it is fixed.',
    how: 'Choose This was wrong on a row of the decision log.',
  },
});
