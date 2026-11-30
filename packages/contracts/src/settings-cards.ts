/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: cards in answers
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The rows that say which cards a model may draw:
 *           |  pre-made kinds only, a card it lays out itself (compose)
 *           |  only, or both with a pre-made kind first; and whether it
 *           |  may also draw a live canvas, a page that moves or turns
 *           |  (CMP1b), which is on by default and never offered under
 *           |  "Pre-made only".
 *  How      |  A Spec like any other row; the registry's own row()
 *           |  turns it into an entry, at the end of the list. The type
 *           |  is imported only for its shape, so there is no import
 *           |  cycle at run time. Core reads the value where it
 *           |  describes `surface_emit` (wiring/cmp1.ts).
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const CARDS_SPECS: readonly Spec[] = [
  {
    id: 'reading.surfaceCards',
    section: 'Answers',
    level: 'more',
    label: 'Cards in answers',
    line: 'Which cards a model may draw: pre-made, custom, or both.',
    help: 'Both: a pre-made card when one fits, else one the model lays out itself. Pre-made only saves tokens.',
    pref: 'reading.surfaceCards',
    control: {
      kind: 'choice',
      options: [
        { value: 'both', label: 'Both, pre-made first' },
        { value: 'premade', label: 'Pre-made only' },
        { value: 'custom', label: 'Custom only' },
      ],
    },
    phrases: [
      'custom cards',
      'generated cards',
      'surfaces',
      'compose',
      'cards in answers',
      'pre-made cards',
      'let the model design cards',
    ],
    related: ['reading.citations', 'reading.liveCanvas'],
  },
  {
    id: 'reading.liveCanvas',
    section: 'Answers',
    level: 'more',
    label: 'Live canvas in answers',
    line: 'Let a model draw a picture that moves or turns, such as a 3D part you can rotate.',
    help: 'A model writes a small page that runs on the card, with no network and no access to your files. Off: it draws a still card or writes in words. Not used when Cards in answers is Pre-made only.',
    pref: 'reading.liveCanvas',
    phrases: [
      'live canvas',
      'interactive cards',
      'moving cards',
      '3d',
      'rotate',
      'animation',
      'html in answers',
      'canvas',
    ],
    related: ['reading.surfaceCards'],
  },
];
