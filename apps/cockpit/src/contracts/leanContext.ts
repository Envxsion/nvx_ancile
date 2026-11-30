/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: a notebook's tools nobody uses
 *  Ref      |  UR3 · RF1a · efficiency/LeanContext.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the lean context field in a notebook's scope
 *           |  declares: nothing to say yet, proposed, waiting for the
 *           |  notebook to rest, left out (with Undo), a private
 *           |  notebook, and a failed read.
 *  How      |  The story `efficiency.lean-context` draws every state
 *           |  listed here; the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ITS_BUTTONS =
  'Its buttons are the Aperture Button (aperture.controls), which draws their hover, press and focus; this field adds no look of its own to them.';

export const leanContextField = defineContract({
  id: 'efficiency.lean-context',
  name: 'Tools nobody uses',
  help: 'Which tools a notebook leaves out of new threads, which wait for it to rest, which are proposed; with Leave out, Keep, Give back and Undo.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A group in the notebook’s scope editor, under its Tier.',
  },
  sizes: {
    fine: { min: [320, 160], ideal: 'the scope editor’s column' },
    touch: { min: [360, 200], ideal: 'the scope editor’s column' },
  },
  givesWay: {
    order: ['the buttons wrap under their line', 'tool names wrap'],
    never: ['the legend', 'what will happen', 'Give back and Undo'],
  },
  states: {
    shared: ['empty', 'error', 'private-notebook', 'hard-text'],
    own: ['proposed', 'waiting', 'left-out'],
  },
  signals: { emits: ['efficiency.lean.changed'], uses: 'None', proposed: ['efficiency.lean.changed'] },
  attention: { class: 'None', claims: 'None: a group in a dialog claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [{ row: 'privacy.notebookTier', views: ['page'] }],
  privacy: {
    private: 'Says that a private notebook changes nothing without your answer, in every tier.',
    proAdds: 'None. TODO(phase-6): Pro shadow-tests a change before it is proposed.',
  },
  devices: {
    tablet: 'The same group.',
    touch: 'Each button at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Lines of ink in the scope editor’s group, a hairline between parts.',
    motion: 'A button responds; the toast acknowledges what changed.',
    performance: 'The same.',
  },
  gallery: {
    story: 'efficiency.lean-context',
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
      { item: 'hover', reason: ITS_BUTTONS },
      { item: 'press', reason: ITS_BUTTONS },
      { item: 'focus', reason: ITS_BUTTONS },
      {
        item: 'disabled',
        reason:
          'While an answer is saving the group is disabled by its fieldset, drawn by the Aperture Button.',
      },
      {
        item: 'loading',
        reason: 'Nothing is drawn until the read answers: the group is small and appears whole.',
      },
    ],
  },
  showcase: {
    name: 'Leaner threads, nothing lost',
    what: 'Tools a notebook never uses are left out of its new threads, after it rests an hour.',
    how: 'find_tools still finds them; using one brings it back; Auto asks nothing, others propose.',
  },
});
