/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: what was recovered, and the backup test
 *  Ref      |  UR3 · DR1 §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the recovered strip and the Settings backup row
 *           |  declare: their states (answers, drafts and runs kept,
 *           |  the offer of safe mode, a full disk; a test never run,
 *           |  passed, failed, running, paused) and what gives way
 *           |  first.
 *  How      |  The stories `recovered.strip` and `backups.status`
 *           |  draw every state listed here; the gallery fails for
 *           |  any they omit.
 *  Note     |  `recovery.found` is proposed: nothing listens to a
 *           |  crash yet. TODO(phase-5): publish it when a listener
 *           |  (a notification, the learning layer) needs it.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const CONTROLS_EXEMPT = [
  {
    item: 'rest' as const,
    reason: 'It rests in one of the states it declares; it has no separate neutral state.',
  },
  {
    item: 'hover' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'press' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'focus' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'disabled' as const,
    reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
  },
];

export const recoveredStrip = defineContract({
  id: 'recovered.strip',
  name: 'What was recovered',
  help: 'After NVX Ancile stopped unexpectedly: the answers that were cut off, the drafts that were kept and the runs that wait for you, and the offer of safe mode after two crashes.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A quiet row under the title bar, in the shell’s one notice row. It never blocks anything.',
  },
  sizes: {
    fine: { min: [280, 48], ideal: 'the full width of the window, one line of words and two buttons' },
    touch: { min: [320, 64], ideal: 'the full width, with 44 px targets' },
  },
  givesWay: {
    order: [
      'the lists, behind Review',
      'an answer’s first words wrap, then are cut to one line',
      'the buttons wrap under the words',
    ],
    never: [
      'the sentence that says what happened',
      'Review',
      'Dismiss',
      'the time an answer was interrupted',
    ],
  },
  states: {
    shared: ['private-notebook', 'a-lot-of-data'],
    own: ['answers', 'drafts', 'runs', 'everything', 'safe-offer', 'disk-full'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'waiting',
    claims: 'A badge through useClaim: something was recovered and waits for a look. It takes no bold move.',
  },
  motion: ['arrive', 'withdraw'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'A private notebook’s answers and drafts are listed here on this computer by their thread title; nothing is sent anywhere, and nothing is shown to a model.',
    proAdds: 'None. Safety is never paywalled.',
  },
  devices: {
    tablet: 'The same row.',
    touch: 'Review, Dismiss, Open, Resume and the safe mode buttons at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline row on a slightly lifted surface; no shadow.',
    motion: 'It arrives once under the title bar and withdraws when dismissed.',
    performance: 'The same, without the arrival.',
  },
  gallery: {
    story: 'recovered.strip',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      ...CONTROLS_EXEMPT,
      {
        item: 'empty',
        reason: 'With nothing recovered the row draws nothing at all, so there is no empty look.',
      },
      { item: 'loading', reason: 'The row is drawn only once Core has answered; before that nothing shows.' },
      { item: 'error', reason: 'If Core cannot say, the row is absent: nothing is claimed about a crash.' },
    ],
  },
  showcase: {
    name: 'What was recovered',
    what: 'After a crash or a power cut, what was cut off is kept and listed once.',
    how: 'Answers keep what arrived, drafts are kept, runs wait for you; nothing leaves.',
  },
});

export const backupsStatus = defineContract({
  id: 'backups.status',
  name: 'Tested backups',
  help: 'Whether the latest backup was restored as a test, when, and whether it passed; Back up now and Test now.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A row in Settings › Storage and history › Backups.',
  },
  sizes: {
    fine: { min: [320, 96], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 120], ideal: 'the full width' },
  },
  givesWay: {
    order: ['What was checked', 'the buttons wrap under the words', 'the folder path wraps'],
    never: ['the sentence about the last test', 'Back up now'],
  },
  states: {
    shared: ['empty'],
    own: ['never-tested', 'passed', 'failed', 'running', 'paused'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings row claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'Backups hold everything, private notebooks included, and stay on this computer.',
    proAdds: 'None. Safety is never paywalled.',
  },
  devices: {
    tablet: 'The same row.',
    touch: 'Back up now and Test now at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline row on the settings surface; no shadow.',
    motion: 'A press responds; a finished test replaces its sentence.',
    performance: 'The same.',
  },
  gallery: {
    story: 'backups.status',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      ...CONTROLS_EXEMPT,
      { item: 'loading', reason: 'The Settings block shows the shared skeleton until Core answers.' },
      { item: 'error', reason: 'The Settings block shows the shared could-not-load row with Try again.' },
    ],
  },
  showcase: {
    name: 'Backups proved by restoring',
    what: 'Each week the latest backup is restored into a scratch copy and checked.',
    how: 'It never touches your data, and it waits while memory or disk is low.',
  },
});
