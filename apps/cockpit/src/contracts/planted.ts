/**
 * ------------------------------------------------------------------
 *  Title    |  A planted contract
 *  Ref      |  UR3 · "a test of the test"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A contract that declares one state its story does not
 *           |  draw, so the check can be shown to fail: by the test
 *           |  (test/designContracts.test.ts) and by the gallery's own
 *           |  picture of it (contracts.card, "The test").
 *  How      |  `plantedContract` declares `rest` and `ansi-art`;
 *           |  `plantedStory` draws only `rest`; `drawnStory` draws
 *           |  both. Never listed in CONTRACTS.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const plantedContract = defineContract({
  id: 'planted.tile',
  name: 'Planted tile',
  help: 'A contract that declares a state nobody drew, to prove the check can fail.',
  intent: { intent: 'read', layer: 2, note: 'A test fixture.' },
  sizes: {
    fine: { min: [240, 120], ideal: 'the full width × 200' },
    touch: { min: [320, 160], ideal: 'the full width × 200' },
  },
  givesWay: { order: ['the title'], never: 'None' },
  states: { shared: ['rest'], own: ['ansi-art'] },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None' },
  motion: 'None',
  actions: 'None',
  settings: 'None',
  privacy: { private: 'None', proAdds: 'None' },
  devices: { tablet: 'None', touch: 'None', pen: 'None' },
  material: { rest: 'A flat slab.', motion: 'None', performance: 'The same.' },
  gallery: { story: 'planted.tile', widths: [360], worlds: ['day'], inputs: ['fine'] },
  showcase: { name: 'Planted', what: 'A fixture for the check.', how: 'It is never shown.' },
});

const draw = { render: () => null };
export const plantedStory = { states: { rest: draw } };
export const drawnStory = { states: { rest: draw, ansiArt: draw } };
