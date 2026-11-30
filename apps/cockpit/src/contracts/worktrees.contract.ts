/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: a run's own folder, the card
 *  Ref      |  UR3 · LT2 · RP2a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the finished-run card declares: where a run
 *           |  worked, what it changed, review the changes, merge,
 *           |  keep or discard, the questions before an overwrite or
 *           |  a discard of work that is in no other branch, and the
 *           |  plain line that a worktree is not a sandbox.
 *  How      |  The story `worktrees.card` draws every state listed
 *           |  here; the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ARIA =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export default defineContract({
  id: 'worktrees.card',
  name: 'A run in its own folder',
  help: 'When two runs would share a folder, each gets its own: a branch and a separate copy of the files. When a run ends you review its changes, merge them, keep the branch or discard it.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A quiet card under the answer, drawn only for a run that did not share its folder; the questions are inline, never a pop-up.',
  },
  sizes: {
    fine: {
      min: [260, 80],
      ideal: 'the thread column: two or three lines of words and the buttons wrapping under them',
    },
    touch: { min: [320, 120], ideal: 'the full column, with 44 px targets' },
  },
  givesWay: {
    order: [
      'the buttons wrap under the words',
      'the branch name wraps, never cut',
      'a long file path is cut in the middle in the review list',
    ],
    never: ['Merge', 'Discard', 'the line that it is not a sandbox', 'the question before an overwrite'],
  },
  states: {
    shared: ['empty', 'partial'],
    own: [
      'running',
      'finished',
      'merged',
      'kept',
      'copy',
      'review-open',
      'overlap-ask',
      'unmerged-ask',
      'conflicts-ask',
      'stopped-on-conflicts',
      'setup-waiting',
      'setup-failed',
      'stacked',
      'overlapping',
      'queue-waiting',
      'queue-joins',
      'queue-conflict',
      'queue-checks-failed',
      // RP2c
      'merge-target',
      'merge-blocked',
      'continued-in-copy',
      'shared-folder-offer',
      'proposed-list',
      'finishing-later',
      // AB1: the merge queue asks which branch when the folder has moved
      'queue-target',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'None: a quiet card under an answer claims nothing; a merge says so in a toast.',
  },
  motion: ['arrive', 'withdraw'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'It names folders and branches on this computer and nothing leaves it; a private notebook reads the same.',
    proAdds: 'None. Worktrees are never paywalled.',
  },
  devices: {
    tablet: 'The same card.',
    touch: 'Each button at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline and a surface tint; no shadow. The questions are inline.',
    motion: 'The card appears once Core has answered; a question arrives in place.',
    performance: 'The same, without the arrival.',
  },
  gallery: {
    story: 'worktrees.card',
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
        reason: 'The card is drawn only once Core has answered; before that nothing shows.',
      },
      {
        item: 'error',
        reason: 'A failed action is a notice from the notification centre, not drawn in the card.',
      },
    ],
  },
  showcase: {
    name: 'Parallel runs that do not collide',
    what: 'Two runs at once each work in their own folder on their own branch, and you decide what to merge.',
    how: 'A git worktree for each run, made from your current commit; a folder without git gets a copy.',
  },
});
