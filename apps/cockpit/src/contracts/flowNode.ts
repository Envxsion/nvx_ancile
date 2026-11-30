/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: a flow node on the canvas
 *  Ref      |  UR3 · ROADMAP.md FW3 · spec FW34
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a node card declares, so the gallery draws every
 *           |  state it can be in while a flow is drawn and run: at
 *           |  rest, running, waiting on you, failed and skipped.
 *  How      |  Drawn by flows.node (flows/NodeCard.stories.tsx) with
 *           |  the real card inside a small canvas. Waiting is amber
 *           |  and still; running is the one violet ring.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const flowNode = defineContract({
  id: 'flows.node',
  name: 'Flow node',
  help: 'One step of a flow on the canvas: what it is set to do in a line, and how its last run went.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A card on layer 2 of the flow canvas. Detail opens in the side panel, not on the card.',
  },
  sizes: {
    fine: { min: [200, 72], ideal: 'a 260 px card: glyph, kind, name, one summary line and its state line' },
    touch: { min: [220, 88], ideal: 'the same card with 44 px ports' },
  },
  givesWay: {
    order: ['the badges (hide first)', 'the summary line (truncates)', 'the model chip'],
    never: ['the glyph and kind', 'the state line of a run', 'the ports'],
  },
  states: {
    shared: ['error', 'core-away', 'private-notebook', 'disabled'],
    own: ['idle', 'running', 'waiting-on-you', 'failed', 'skipped'],
  },
  signals: { emits: 'None', uses: ['privacy'], proposed: 'None' },
  attention: {
    class: 'live',
    claims:
      'A running card has a violet ring. A card waiting on you is amber and still; it is also in the approvals list.',
  },
  motion: ['respond', 'think'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'A step that sends anything off the computer does not run; its card says so in words.',
    proAdds: 'Flow lab testing of a flow beside the live one (a hook today).',
  },
  devices: {
    tablet: 'Cards keep their size; the side panel becomes a sheet.',
    touch: 'Ports and the bypass switch are at least 44 px with large targets on.',
    pen: 'None',
  },
  material: {
    rest: 'A raised card separated by a hairline and a surface tint, with a coloured edge for its kind.',
    motion: 'The running ring breathes a pixel; finishing settles it.',
    performance: 'The same card with a still ring.',
  },
  gallery: {
    story: 'flows.node',
    widths: [240, 360, 560],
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
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'press',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'focus',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: a node is drawn from its flow, which is loaded before the canvas opens.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: a card always has a kind and a name; an empty canvas is the flow editor’s state.',
      },
    ],
  },
  showcase: {
    name: 'Steps you can see run',
    what: 'Every step of a flow shows what it is set to do, and how its last run went.',
    how: 'A step that waits for you says so, and a step that fails says what to do.',
  },
});
