/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: caps and free allowances
 *  Ref      |  UR3 · row BG1 §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Spend and limits panel declares, written
 *           |  before its code so the build is held to it.
 *  How      |  The story `fabric.budget` draws every state listed
 *           |  here; the check fails for a declared state a story
 *           |  omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const budgetSettings = defineContract({
  id: 'fabric.budget',
  name: 'Caps and free allowances',
  help: 'Every free allowance and spend cap against its use. At a cap the next route answers, you are asked first, or the call stops.',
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
      'the reset rule and the room-left note (to the meter’s tooltip)',
      'a row’s controls wrap under its meter',
      'long keys and model names wrap',
    ],
    never: ['the name of an allowance or cap', 'its meter and words', 'the three buttons on an ask'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'a-lot-of-data', 'hard-text'],
    own: [
      'allowance-near',
      'allowance-at-margin',
      'allowance-used-up',
      'cap-near',
      'cap-reached',
      'ask-waiting',
      'allowed-past-cap',
      'moved-for-money',
      'adding-a-cap',
      'refused',
    ],
  },
  signals: {
    emits: 'None',
    uses: ['models.changed'],
    proposed: 'None',
  },
  attention: {
    class: 'waiting',
    claims:
      'An ask waiting on you is one card in this panel and one notification. The status bar’s note about a switch is a value-class line in its tooltip, never a toast.',
  },
  motion: ['respond', 'acknowledge'],
  actions: [{ id: 'budget-open', where: ['menu', 'keystone'], proposed: true }],
  settings: [{ row: 'models.budget', views: ['page', 'keystone'] }],
  privacy: {
    private:
      'A cap only decides among routes already allowed: a private notebook keeps to models on this computer or your network, so no cap sends it out and no ask is raised for it.',
    proAdds:
      'None. TODO(phase-6): Pro adds per-notebook budgets and the cheapest-route ranking from the live price table.',
  },
  devices: {
    tablet: 'The same panel.',
    touch: 'Each control is at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Rows separated by a hairline and a surface tint; a reached cap is edged in the fail colour, a near one in warn.',
    motion: 'Controls respond to the pointer as Aperture draws them; a meter fills on a short ease.',
    performance: 'The same, without the ease.',
  },
  gallery: {
    story: 'fabric.budget',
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
          'Its controls are Aperture’s Select, Input and Button, whose hover is drawn by aperture.materials.',
      },
      {
        item: 'press',
        reason:
          'Its controls are Aperture’s Select, Input and Button, whose press is drawn by aperture.materials.',
      },
      {
        item: 'focus',
        reason:
          'Its controls are Aperture’s Select, Input and Button, whose focus is drawn by aperture.materials.',
      },
      {
        item: 'disabled',
        reason: 'The controls disable themselves while a change is being saved; Aperture draws that.',
      },
    ],
  },
  showcase: {
    name: 'Caps and free allowances',
    what: 'Spend caps and free allowances, each against its use.',
    how: 'At a cap the next route answers, you are asked, or the call stops; free allowances are left a little before their edge.',
  },
});
