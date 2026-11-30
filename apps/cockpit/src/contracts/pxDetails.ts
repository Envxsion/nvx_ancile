/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: details that show the material (PX1)
 *  Ref      |  UR3 · spec PX1 §6 · DESIGN §13.14
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the tile's back, the lamps beside the clock and
 *           |  the start as light declare, written before the stories
 *           |  so the gallery holds each to every state it names.
 *  How      |  Three contracts in one file (one per component). Their
 *           |  stories are workspace/TileBack.stories.tsx,
 *           |  shell/Lamps.stories.tsx and app/StartingLights.stories
 *           |  .tsx. Resize and fold are behaviours of the tiler, so
 *           |  they are states of workspace.tiler's family (the back's
 *           |  story draws the held corner); the needle is a state of
 *           |  fabric.instrument.
 *  Note     |  Looks are described by material and light only.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const tileBack = defineContract({
  id: 'workspace.back',
  checklist: {
    exempt: [
      { item: 'hover', reason: 'TODO(phase-5): draw and declare the hover state (found when DX5 met PX1).' },
      { item: 'press', reason: 'TODO(phase-5): draw and declare the press state (found when DX5 met PX1).' },
      {
        item: 'disabled',
        reason: 'TODO(phase-5): draw and declare the disabled state (found when DX5 met PX1).',
      },
      {
        item: 'loading',
        reason: 'TODO(phase-5): draw and declare the loading state (found when DX5 met PX1).',
      },
      { item: 'error', reason: 'TODO(phase-5): draw and declare the error state (found when DX5 met PX1).' },
      { item: 'empty', reason: 'TODO(phase-5): draw and declare the empty state (found when DX5 met PX1).' },
    ],
  },
  name: 'The tile’s back',
  help: 'Drag a pane’s corner, hold it on touch, or press Ctrl+Alt+, to turn the pane over to its own settings.',
  intent: {
    intent: 'transient',
    layer: 3,
    note: 'A sheet under the pane’s front, shown through a circle that grows from the corner; a popover on a pane too small for it.',
  },
  sizes: {
    fine: { min: [320, 260], ideal: 'the pane' },
    touch: { min: [320, 260], ideal: 'the pane' },
  },
  givesWay: {
    order: [
      'the history section scrolls',
      'the layout section scrolls',
      'a pane under 320 by 260 opens it as a popover',
    ],
    never: ['the Turn back button', 'the privacy and model rows'],
  },
  states: {
    shared: [
      'rest',
      'focus',
      'dragging',
      'core-away',
      'private-notebook',
      'performance',
      'reduced-motion',
      'touch',
      'size-class',
    ],
    own: ['open', 'small-tile'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'None: it opens because the person asked, and claims no bold move.',
  },
  motion: ['lift', 'withdraw'],
  actions: [{ id: 'turn-pane-over', where: ['menu', 'key', 'keystone'] }],
  settings: [
    { row: 'privacy.privateNotebook', views: ['tile-back'] },
    { row: 'privacy.privateWeb', views: ['tile-back'] },
    { row: 'privacy.privateHelper', views: ['tile-back'] },
    { row: 'privacy.presentation', views: ['tile-back'] },
    { row: 'models.threadModel', views: ['tile-back'] },
    { row: 'models.defaultModel', views: ['tile-back'] },
    { row: 'models.effortDefault', views: ['tile-back'] },
    { row: 'reading.width', views: ['tile-back'] },
    { row: 'look.density', views: ['tile-back'] },
  ],
  privacy: {
    private:
      'A private notebook’s thread says so on its back, and its privacy rows lead; nothing is sent anywhere.',
    proAdds: 'None.',
  },
  devices: {
    tablet: 'The corner is 44 px; hold it for 450 ms to turn the pane over.',
    touch: 'Hold the corner; a lift of the corner also works.',
    pen: 'As touch: hold the corner, or drag it.',
  },
  material: {
    rest: 'A small folded corner at the pane’s top right, drawn in hairline only while the pointer is over the pane or the corner has focus.',
    motion:
      'The front peels away from the corner along a circle edge marked by a hairline ring; the sheet under it is the back. Let go before a third of the way and it settles back.',
    performance: 'The back appears at once, with no ring; the corner and its labels are unchanged.',
  },
  gallery: {
    story: 'workspace.back',
    widths: [560, 900, 1280],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  showcase: {
    name: 'A tile with a back',
    what: 'Turn any pane over to see and change its own settings.',
    how: 'The back shows the same rows as Settings, so a setting has one home.',
  },
});

export const lamps = defineContract({
  id: 'shell.lamps',
  checklist: {
    exempt: [
      { item: 'hover', reason: 'TODO(phase-5): draw and declare the hover state (found when DX5 met PX1).' },
      { item: 'press', reason: 'TODO(phase-5): draw and declare the press state (found when DX5 met PX1).' },
      {
        item: 'disabled',
        reason: 'TODO(phase-5): draw and declare the disabled state (found when DX5 met PX1).',
      },
      {
        item: 'loading',
        reason: 'TODO(phase-5): draw and declare the loading state (found when DX5 met PX1).',
      },
      { item: 'error', reason: 'TODO(phase-5): draw and declare the error state (found when DX5 met PX1).' },
      {
        item: 'drawn:private',
        reason:
          'The story draws this variant under its story key; it is the declared private-notebook state.',
      },
    ],
  },
  name: 'Lamps beside the clock',
  help: 'A small lamp lights while an agent is running, a cloud model or the network is in use, the microphone or camera is on, or a private notebook is open.',
  intent: {
    intent: 'watch',
    layer: 3,
    note: 'Status in the bar; a lamp is drawn only while its thing is happening.',
  },
  sizes: {
    fine: { min: [24, 24], ideal: '24 × 24 each' },
    touch: { min: [44, 44], ideal: '44 × 44 each' },
  },
  givesWay: {
    order: ['the word beside each glyph in a narrow bar', 'the tooltip words'],
    never: ['the microphone lamp', 'the camera lamp', 'the private notebook lamp'],
  },
  states: {
    shared: ['rest', 'focus', 'empty', 'core-away', 'performance', 'reduced-motion', 'touch', 'size-class'],
    own: ['agent', 'cloud-model', 'network', 'microphone', 'camera', 'private-held', 'several'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'None: a lamp is state, not a bold move, and it takes nothing from the arbiter.',
  },
  motion: ['respond'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'The private notebook lamp says one is open; the other lamps say nothing about its content.',
    proAdds: 'None.',
  },
  devices: {
    tablet: 'The same lamps at 44 px.',
    touch: 'Focus a lamp to read it; there is no hover.',
    pen: 'As a mouse.',
  },
  material: {
    rest: 'A small glyph with a lit point at its corner and, in the status bar, its one word beside it. Each lamp has its own shape, so colour is never the only sign.',
    motion: 'A lamp swells into place once when it lights.',
    performance: 'The lit point appears without its swell.',
  },
  gallery: {
    story: 'shell.lamps',
    widths: [360, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  showcase: {
    name: 'Lamps for what is happening',
    what: 'See at a glance that an agent is running or the microphone is on.',
    how: 'Dark unless its thing is happening; nothing is drawn for a quiet lamp.',
  },
});

export const starting = defineContract({
  id: 'app.starting',
  checklist: {
    exempt: [
      { item: 'hover', reason: 'TODO(phase-5): draw and declare the hover state (found when DX5 met PX1).' },
      { item: 'press', reason: 'TODO(phase-5): draw and declare the press state (found when DX5 met PX1).' },
      { item: 'focus', reason: 'TODO(phase-5): draw and declare the focus state (found when DX5 met PX1).' },
      {
        item: 'disabled',
        reason: 'TODO(phase-5): draw and declare the disabled state (found when DX5 met PX1).',
      },
      {
        item: 'loading',
        reason: 'TODO(phase-5): draw and declare the loading state (found when DX5 met PX1).',
      },
      { item: 'empty', reason: 'TODO(phase-5): draw and declare the empty state (found when DX5 met PX1).' },
    ],
  },
  name: 'Starting as light',
  help: 'NVX Ancile lights each part as it comes online. One that does not start stays dark and says why.',
  intent: { intent: 'watch', layer: 4, note: 'A full-window layer shown only while a part is starting.' },
  sizes: {
    fine: { min: [320, 360], ideal: '560 × 480' },
    touch: { min: [320, 360], ideal: '560 × 480' },
  },
  givesWay: {
    order: ['each part’s role line', 'the lede'],
    never: ['the part’s name and state', 'the reason a part is dark', 'Open NVX Ancile'],
  },
  states: {
    shared: ['rest', 'error', 'performance', 'reduced-motion', 'touch', 'size-class'],
    own: ['coming', 'all-lit', 'one-dark'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'live',
    claims: 'It is the whole view while it is up; it leaves by itself once every part is lit.',
  },
  motion: ['arrive', 'think'],
  actions: 'None',
  settings: 'None',
  privacy: { private: 'None: it shows parts of the program, never content.', proAdds: 'None.' },
  devices: {
    tablet: 'The same card, centred.',
    touch: 'Open NVX Ancile is a full-size button.',
    pen: 'As a mouse.',
  },
  material: {
    rest: 'A card on the ground; each part is a round lamp, hollow while it starts, filled and glowing softly when lit, hollow with a cross when dark.',
    motion: 'A lamp swells as it lights; a part still starting breathes slowly.',
    performance: 'Lamps are flat: filled or hollow, with no glow and no breathing.',
  },
  gallery: {
    story: 'app.starting',
    widths: [360, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  showcase: {
    name: 'Starting as light',
    what: 'Watch each part come online instead of waiting on a bar.',
    how: 'A part that fails stays dark and tells you why and what to do.',
  },
});
