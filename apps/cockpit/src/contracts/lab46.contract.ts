/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: the lab composer's strip
 *  Ref      |  UR3 · LB46 · lab/LabStrip.tsx · contracts/lab.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a coding thread's composer adds, written before
 *           |  the component: the Plan and Build switch, the question
 *           |  a `!` command asks, the output waiting to go with the
 *           |  next message, the command files `/` finds, and the
 *           |  two dialogs for a command file (its prompt, and
 *           |  trusting a repository's files).
 *  How      |  The story `composer.lab-strip` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  Quiet: nothing is drawn on a thread that is not a
 *           |  coding thread, and a row only while it has something
 *           |  to say. The `@` file rows are the composer's own menu
 *           |  (composer.main), not drawn here.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const aperture =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export default defineContract({
  id: 'composer.lab-strip',
  name: 'Lab composer strip',
  help: 'On a coding thread the composer can switch between Plan and Build, ask before it runs a command you typed after !, carry that command’s output into your next message, and offer command files with /.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A strip on the top edge of the composer, shown only on a coding thread.',
  },
  sizes: {
    fine: { min: [320, 40], ideal: 'the composer’s width, one row' },
    touch: { min: [360, 48], ideal: 'the composer’s width, two rows' },
  },
  givesWay: {
    order: [
      'the note that a switch applies from the next step folds into the switch’s tooltip',
      'the command’s own words wrap onto a second line',
      'the switch moves under the rows',
    ],
    never: ['the Plan and Build switch', 'Run once and Cancel', 'the command that will run'],
  },
  states: {
    shared: ['rest', 'error', 'hard-text'],
    own: [
      'plan',
      'build',
      'running',
      'asks',
      'output-waiting',
      'command-chips',
      'command-preview',
      'command-preview-repo',
      'command-trust',
      'command-trust-changed',
      'command-trust-waiting',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a question in the composer is answered where it is asked.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'A private notebook’s repository and command files stay on this computer; a command’s output goes only with a message you send, to the model you chose.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The same strip.',
    touch: 'The switch, Run once, Cancel and the command chips at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline well on the composer’s surface; no shadow. The dialogs are raised layers.',
    motion: 'The switch’s plate slides to the choice; a chip settles in when output arrives.',
    performance: 'The same, without the slide and the settle.',
  },
  gallery: {
    story: 'composer.lab-strip',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'empty',
        reason: 'With nothing to say the strip is not drawn at all, so there is no empty strip.',
      },
      { item: 'hover', reason: aperture },
      { item: 'press', reason: aperture },
      { item: 'focus', reason: aperture },
      { item: 'disabled', reason: aperture },
      {
        item: 'loading',
        reason:
          'The switch is not drawn until Core has said whether this is a coding thread, so nothing waits on screen.',
      },
    ],
  },
  showcase: {
    name: 'Plan first, then build',
    what: 'A Plan and Build switch, @ for files, ! for commands and / for your own command files.',
    how: 'In Plan every edit and command asks; a command you type after ! asks before it runs.',
  },
});
