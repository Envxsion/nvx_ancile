/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: Value by model (the value map)
 *  Ref      |  UR3 · RF1a §6 · efficiency/ValueMap.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the value map declares, written before the
 *           |  component: its states (nothing yet, too few runs, one
 *           |  model only, private notebooks only) and what gives way.
 *  How      |  The story `efficiency.value-map` draws every state
 *           |  listed here; the gallery fails for any it omits.
 *  Note     |  It reads answers already recorded; it emits nothing.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ITS_CONTROLS =
  "Its only control is Aperture's Segmented, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to it.";

export const valueMapSettings = defineContract({
  id: 'efficiency.value-map',
  name: 'Value by model',
  help: 'One dot per model and effort from your own answers: time per task across, cost per task up, a ring for how often answers were kept.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A panel in Settings › Models › Spend and limits.',
  },
  sizes: {
    fine: { min: [320, 360], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 420], ideal: 'the full width' },
  },
  givesWay: {
    order: ['the length switch wraps under the title', 'the axis labels wrap', 'the legend line wraps'],
    never: ['the dots', 'the axes’ names', '“Every dot as text”'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'private-notebook', 'a-lot-of-data', 'hard-text'],
    own: ['too-few-runs', 'one-model-only'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond'],
  actions: 'None',
  settings: [{ row: 'models.valueMap', views: ['page'] }],
  privacy: {
    private:
      'Private notebooks are counted on this computer; when every dot comes from one, the map says so.',
    proAdds: 'None. TODO(phase-6): Pro team maps and switch suggestions join this panel.',
  },
  devices: {
    tablet: 'The same chart.',
    touch: '“Every dot as text” holds each dot’s figures; the length switch at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Ink dots inside a hairline frame on the settings surface; a thin ring of ink for kept answers.',
    motion: 'A dot responds to the pointer by growing a little.',
    performance: 'The same, without the growth.',
  },
  gallery: {
    story: 'efficiency.value-map',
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
      { item: 'hover', reason: ITS_CONTROLS },
      { item: 'press', reason: ITS_CONTROLS },
      { item: 'focus', reason: ITS_CONTROLS },
      {
        item: 'disabled',
        reason:
          'A read-only map has nothing to switch off: when there is nothing to draw it shows its empty state.',
      },
    ],
  },
  showcase: {
    name: 'What each model costs you',
    what: 'Time and cost per task for every model and effort, from your own runs.',
    how: 'Billed prices with cache hits included; the ring shows how often answers were kept.',
  },
});
