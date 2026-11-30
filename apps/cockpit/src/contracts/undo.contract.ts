/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: Undo, what it covers, the choice, Redo
 *  Ref      |  UR3 · LT2 · spec LB5 (UI)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Undo surfaces declare: the run's line ("3
 *           |  files put back. Not undone: ..."), Undo this run, Undo
 *           |  this step, Redo, and the choice dialog for files changed
 *           |  since and the project's git.
 *  How      |  The story `undo.run-line` draws every state listed here;
 *           |  the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ARIA =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export default defineContract({
  id: 'undo.run-line',
  name: 'Undo: what it covers',
  help: 'Under an answer that used tools: what Undo puts back and what it cannot, with Undo this run and Redo; and the small choice before a file you changed since is overwritten.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A quiet line under the answer; the choice is a dialog that opens only when a file changed since, or the project’s git, needs a word from you.',
  },
  sizes: {
    fine: { min: [260, 40], ideal: 'the thread column, one or two lines of words and the links beside them' },
    touch: { min: [320, 56], ideal: 'the full column, with 44 px targets' },
  },
  givesWay: {
    order: [
      'the links wrap under the words',
      'the words wrap, never cut',
      'in the dialog, a long path is cut in the middle and the choice wraps under it',
    ],
    never: ['the list of what is not undone', 'Undo this run', 'Keep mine and Take the undo for each file'],
  },
  states: {
    shared: ['empty', 'partial'],
    own: [
      'covered',
      'not-stored',
      'undone',
      'no-git',
      'disk-full',
      'changed-since',
      'changed-since-many',
      'git-moves',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'None: a quiet line under an answer claims nothing. The toast after an undo is the notification centre’s own.',
  },
  motion: ['arrive', 'withdraw'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'It names files by their path on this computer and nothing leaves it; a private notebook reads the same.',
    proAdds: 'None. Undo is never paywalled.',
  },
  devices: {
    tablet: 'The same line.',
    touch: 'Undo this run, Redo and each choice at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Meta text on the answer’s surface; no shadow. The dialog is a raised layer.',
    motion:
      'The dialog arrives and withdraws with the dialog family; the line appears once Core has answered.',
    performance: 'The same, without the arrival.',
  },
  gallery: {
    story: 'undo.run-line',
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
      { item: 'hover', reason: ARIA },
      { item: 'press', reason: ARIA },
      { item: 'focus', reason: ARIA },
      {
        item: 'disabled',
        reason:
          'TODO(phase-6): the story does not draw a busy or disabled look yet; draw it, then declare it.',
      },
      {
        item: 'loading',
        reason: 'The line is drawn only once Core has answered; before that nothing shows.',
      },
      {
        item: 'error',
        reason: 'A failed undo is a notice from the notification centre, not drawn in the line.',
      },
    ],
  },
  showcase: {
    name: 'Undo that works every time',
    what: 'Any step or run an agent made can be put back, whatever made the change, and brought back again.',
    how: 'Every change is checkpointed in a git store outside your folder; the line says what it cannot put back.',
  },
});
