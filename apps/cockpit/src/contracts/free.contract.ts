/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: Free models
 *  Ref      |  UR3 · LT2 · row FR1 · spec FR1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Free models list declares, written before its
 *           |  code so the build is held to it: one quiet row per
 *           |  offer, the terms badge, a status (usable, paused,
 *           |  quarantined) with its reason on hover, and details on
 *           |  request.
 *  How      |  The story `free.models` draws every state listed here;
 *           |  the gallery fails for any it omits. It sits in
 *           |  Settings › Models › Spend and limits, as the row
 *           |  "Free models".
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const CONTROLS =
  'Its controls are Aperture’s Switch, Button and Tip, whose hover, press and focus are drawn by aperture.materials.';

export default defineContract({
  id: 'free.models',
  name: 'Free models',
  help: 'Every free offer in one list: what it allows, how its provider treats what you send, since when, and whether it may be used. A paused offer waits for you.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A panel in Settings › Models › Spend and limits, the row Free models.',
  },
  sizes: {
    fine: { min: [320, 360], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 420], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the figures line wraps under the name',
      'the badges wrap under the provider',
      'the details stay closed until asked',
      'long model ids wrap',
    ],
    never: ['the name of an offer', 'its terms badge', 'the reason a paused offer is paused', 'Use it again'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'partial', 'a-lot-of-data', 'hard-text'],
    own: [
      'paused',
      'quarantined',
      'marked',
      'why-line',
      'stealth',
      'ends-soon',
      'waiting-others',
      'details-open',
      'check-off',
      'refused',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'waiting',
    claims:
      'A paused offer is one row in this list with one button. It raises no toast and no notification: it is only never used until you look.',
  },
  motion: ['respond'],
  actions: 'None',
  settings: [{ row: 'models.free', views: ['page'] }],
  privacy: {
    private:
      'A private notebook uses only models on this computer: no offer here, free or not, reaches it, and a model with no named owner never does either. The list says so in one line.',
    proAdds: 'None.',
  },
  devices: {
    tablet: 'The same list.',
    touch: 'Details, Check now, the switch and Use it again are at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Rows separated by a hairline and a surface tint; a paused row is edged in warn, a quarantined one in fail. Badges are outlined, never violet.',
    motion: 'Controls respond to the pointer as Aperture draws them.',
    performance: 'The same.',
  },
  gallery: {
    story: 'free.models',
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
      { item: 'hover', reason: CONTROLS },
      { item: 'press', reason: CONTROLS },
      { item: 'focus', reason: CONTROLS },
      {
        item: 'disabled',
        reason: 'The controls disable themselves while a change is being saved; Aperture draws that.',
      },
    ],
  },
  showcase: {
    name: 'The free catalogue',
    what: 'Every free model and plan in one list, with its limits, its end and what its provider does with your data.',
    how: 'Checked once a day against OpenRouter, models.dev and each provider’s own pages; an offer whose terms get worse is paused until you look.',
  },
});
