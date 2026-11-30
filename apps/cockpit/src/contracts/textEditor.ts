/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: Edit text
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What Edit text declares, so the gallery draws every state.
 *  How      |  Drawn by sources.text-editor (sources/TextEditor.stories.tsx).
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const textEditor = defineContract({
  id: 'sources.text-editor',
  name: 'Edit text',
  help: 'Edits a pasted-text source and saves it as a new version.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'Inline in the Evidence tile.',
  },
  sizes: {
    fine: { min: [200, 24], ideal: 'the Edit text link, or the text area with Save and Cancel' },
    touch: { min: [200, 44], ideal: 'the same, in a 44 px row' },
  },
  givesWay: {
    order: ['the diff text wraps first', 'the other-claims line wraps next'],
    never: ['the button', 'the refusal reason'],
  },
  states: {
    shared: ['error', 'core-away'],
    own: ['idle', 'editing', 'saving', 'still-reading', 'no-changes'],
  },
  signals: {
    emits: ['source.version.replaced'],
    uses: ['privacy', 'web.available'],
    proposed: ['web.available'],
  },
  attention: {
    class: 'other',
    claims: 'Low. It is a quiet link; a refusal is a status line, not a toast.',
  },
  motion: ['acknowledge'],
  actions: [{ id: 'edit', where: ['menu'] }],
  settings: 'None',
  privacy: {
    private: 'Uses the notebook scope; a private notebook uses a local model only.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The Versions view fills the viewer.',
    touch: 'Buttons are from Aperture, at least 44 px high on touch.',
    pen: 'None',
  },
  material: {
    rest: 'Plain text and an Aperture link button; a diff uses ink for insertions and a strike for deletions.',
    motion: 'The button shows its busy look while it works.',
    performance: 'The same, with no glow.',
  },
  gallery: {
    story: 'sources.text-editor',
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
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: a check that is still running is the "checking" state, drawn below.',
      },
      {
        item: 'empty',
        reason: 'The story marks it not applicable: a claim with no check has no verdict to draw.',
      },
    ],
  },
  showcase: {
    name: 'Edit text',
    what: 'Edits a pasted-text source and saves it as a new version.',
    how: 'Nothing is overwritten; the original stays.',
  },
});
