/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the composer
 *  Ref      |  UR3 · UR2 (its running edge claims live work)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the box you write in declares.
 *  How      |  Drawn by thread.composer (thread/Composer.stories
 *           |  .tsx). The running edge claims live work from the
 *           |  arbiter, so it gives way to a safety claim.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const composer = defineContract({
  id: 'thread.composer',
  name: 'Composer',
  help: 'Where you write: text, files, @ mentions and slash commands, sent to the model you chose.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'Sits under the thread.',
  },
  sizes: {
    fine: { min: [240, 120], ideal: 'the thread width, one to twelve lines tall' },
    touch: { min: [320, 160], ideal: 'the thread width, with Send at 44 px' },
  },
  givesWay: {
    order: ['the chip labels (to icons with a tooltip)', 'the key hint'],
    never: ['the text box', 'Send, or Stop while an answer is written'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'partial', 'core-away'],
    own: ['draft', 'slash-menu', 'mention-menu', 'no-key'],
  },
  signals: {
    emits: 'None',
    uses: ['agents.working', 'run.updated', 'approval.requested', 'privacy'],
    proposed: 'None',
  },
  attention: {
    class: 'live',
    claims: 'Its running edge, while an answer is written; it gives way to a safety claim.',
  },
  motion: ['respond', 'arrive', 'stream'],
  actions: [{ id: 'stop-run', where: ['quick-row', 'key'] }],
  settings: [
    { row: 'reading.sendWith', views: ['page', 'chip'] },
    { row: 'reading.spellcheck', views: ['page'] },
  ],
  privacy: {
    private: 'A private notebook limits which models can answer; the composer is drawn the same.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'Stays under the thread.',
    touch: 'Send and the chips are at least 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A thick glass slab with a hairline; solid in Performance.',
    motion: 'A thin signal line runs round the edge while an answer is written.',
    performance: 'A solid slab; the edge is a steady line, not a glow.',
  },
  gallery: {
    story: 'thread.composer',
    widths: [240, 360, 560, 900],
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
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
    ],
  },
  showcase: {
    name: 'One box for every model',
    what: 'Type, attach, @ mention, slash: the same box for every model and engine.',
    how: 'Its running edge steps aside the moment something needs you.',
  },
});
