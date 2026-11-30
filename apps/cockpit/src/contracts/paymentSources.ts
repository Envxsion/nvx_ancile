/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: payment sources and the fabric's instrument
 *  Ref      |  UR3 · rows FB1, PS1 · spec FB1a §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the payment order editor (Settings › Models ›
 *           |  Spend and limits) and the status bar's fabric
 *           |  instrument declare, written before their code so the
 *           |  build is held to it.
 *  How      |  Two contracts in one file, each drawn by its story
 *           |  (`fabric.sources`, `fabric.instrument`); the check
 *           |  fails for a declared state a story omits.
 *  Note     |  Names marked proposed are added to the registries later
 *           |  (PV2 and MO1 add the chip's source menu).
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const paymentSources = defineContract({
  id: 'fabric.sources',
  name: 'Payment sources',
  help: 'The ways you pay for each model, in the order they are used, with a limit and a meter on each.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'Edited in Settings › Models › Spend and limits; read everywhere a model is picked.',
  },
  sizes: {
    fine: { min: [320, 200], ideal: '640 × 420' },
    touch: { min: [360, 240], ideal: '640 × 480' },
  },
  givesWay: {
    order: [
      "the reading's origin (to the meter's tooltip)",
      'the meter and the limit (under the name, on a narrow pane)',
      "the source's billing word",
    ],
    never: ["the source's name", 'its meter', 'the handle that moves it', 'its on/off switch'],
  },
  states: {
    shared: [
      'rest',
      'focus',
      'dragging',
      'loading',
      'empty',
      'partial',
      'error',
      'core-away',
      'stale',
      'private-notebook',
    ],
    own: [
      'at-limit',
      'all-out',
      'signed-out',
      'ladder-stepped',
      'no-key',
      'over-budget',
      'model-unavailable',
    ],
  },
  signals: {
    emits: 'None',
    uses: ['models.changed'],
    proposed: 'None',
  },
  attention: {
    class: 'value',
    claims:
      'Nothing here claims attention: a limit crossing is told by the status bar instrument, in the value class.',
  },
  motion: ['respond', 'lift', 'acknowledge'],
  actions: [{ id: 'fabric-open-sources', where: ['menu', 'keystone'], proposed: true }],
  settings: [{ row: 'models.paymentSources', views: ['page', 'keystone'] }],
  privacy: {
    private:
      'A private notebook routes only to sources on this computer or your network; the order is unchanged and the help mark says so.',
    proAdds:
      'Cross-source routing rules, health history, per-flow and per-notebook source policies and spend forecasts.',
  },
  devices: {
    tablet: 'The same list; the meter and limit drop under the name.',
    touch: 'Long press on the handle to lift a row; handles are 44 px with large targets.',
    pen: 'As a mouse: hover shows where a reading comes from.',
  },
  material: {
    rest: 'A hairline list on the panel surface, each row a faint surface tint; meters are neutral until a limit is near.',
    motion:
      'The dragged row lifts to the raised layer with its contact shadow, then settles with no overshoot.',
    performance: 'No lift shadow; the row moves without it.',
  },
  gallery: {
    story: 'fabric.sources',
    widths: [360, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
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
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
    ],
  },
  showcase: {
    name: 'Every way you pay, in one order',
    what: 'Plans, credit and keys, with your limits on each.',
    how: 'When one runs out, the next takes over and the thread says so.',
  },
});

export const fabricInstrument = defineContract({
  id: 'fabric.instrument',
  name: 'Fabric instrument',
  help: 'The status bar shows how full your tightest allowance is: plan limits, credits, free allowances, nodes and local models.',
  intent: { intent: 'watch', layer: 3, note: 'One status bar segment; its tooltip lists every line.' },
  sizes: {
    fine: { min: [72, 24], ideal: '96 × 24' },
    touch: { min: [88, 44], ideal: '104 × 44' },
  },
  givesWay: {
    order: ['the tooltip lines', 'the share in figures'],
    never: ['the meter'],
  },
  states: {
    shared: ['rest', 'focus', 'core-away', 'stale', 'partial'],
    own: ['approaching', 'at-limit', 'no-fabric', 'no-key', 'over-budget', 'model-unavailable'],
  },
  signals: { emits: 'None', uses: ['models.changed', 'source.health'], proposed: ['source.health'] },
  attention: {
    class: 'value',
    claims:
      'A source at your limit claims the value class, which the arbiter moves to this instrument: never a toast or a glow.',
  },
  motion: ['respond'],
  actions: 'None',
  settings: [{ row: 'models.paymentSources', views: ['page'] }],
  privacy: {
    private: 'None: the instrument shows allowances, never content.',
    proAdds: 'Health history behind the tooltip.',
  },
  devices: { tablet: 'The same segment.', touch: 'Tap opens Spend and limits.', pen: 'As a mouse.' },
  material: {
    rest: 'A needle on a half dial in the bar, with a thick red zone from the limit; the needle turns warn near it and fail in it. Never violet, never gold.',
    motion: 'The needle turns by transform when a reading changes (PX1).',
    performance: 'The needle jumps without easing.',
  },
  gallery: {
    story: 'fabric.instrument',
    widths: [360, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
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
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: the segment keeps its last figure while the fabric is read again; with none yet it shows the plan segment.',
      },
      {
        item: 'error',
        reason:
          'The story marks it not applicable: a failed read keeps the last figure; with none, the plan segment shows (no-fabric), as an older Core does.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: the fabric always has a source once any model can answer; with none, the segment reads Usage (no-fabric).',
      },
    ],
  },
  showcase: {
    name: 'One glance at every allowance',
    what: 'Your tightest limit, in the status bar.',
    how: 'Plans, credits, free allowances, nodes and local models in one instrument.',
  },
});
