/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Free models
 *  Ref      |  H5a (spec H5a) · FR1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The free catalogue in Settings.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const freeModels: Tour = {
  id: 'free-models',
  title: 'Free models',
  minutes: 1,
  start: { route: '/settings/$group', exact: '/settings/models', hash: 'free' },
  steps: [
    {
      target: 'setting:models.free',
      title: 'What is free right now',
      body: 'Every free offer in one list, read once a day: what it allows, how its provider treats what you send, and whether it may be used now.',
      placement: 'bottom',
    },
    {
      target: 'setting:models.free',
      title: 'Used only when it is safe',
      body: 'An offer is used only when its provider’s own answer or two sources agree. One whose terms got worse waits for your yes. A private notebook never gets a cloud offer, free or not.',
      placement: 'bottom',
    },
    {
      target: 'decisions-free',
      at: { route: '/settings/$group', exact: '/settings/models', hash: 'helperRoutes' },
      title: 'Helper models use free allowances first',
      body: 'Each allowance has a meter, and the app stops before the edge so you are never billed for it.',
      placement: 'bottom',
    },
  ],
};
