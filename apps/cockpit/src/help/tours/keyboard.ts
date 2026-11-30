/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Keyboard in 60 seconds
 *  Ref      |  H4 (spec W1-H4) section 2: tours are data
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One guided walk, as data: its steps, where they happen
 *           |  and what each one waits for.
 *  How      |  help/tours.ts collects every file in this folder; the
 *           |  engine (TourOverlay) runs it. test/tours.test.ts and
 *           |  test/tourData.test.ts check every anchor and condition.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const keyboard: Tour = {
  id: 'keyboard',
  title: 'Keyboard in 60 seconds',
  minutes: 1,
  start: null,
  steps: [
    {
      target: 'palette',
      title: 'Ctrl K',
      body: 'Keystone shows the key for every command, so it teaches you as you go. Open it.',
      waitFor: 'palette-opened',
      placement: 'bottom',
    },
    {
      target: 'rail',
      reveal: 'rail',
      title: 'G, then a letter',
      body: 'G T jumps to threads, G N to notebooks, G F filters the sidebar, G S opens settings. J and K move, Enter opens.',
      placement: 'right',
    },
    {
      // No button to light: the ? key is the way in.
      title: 'Every key, any time',
      body: 'Press ? to see them all. Any of them can be changed in Settings → Accessibility and keyboard.',
      waitFor: 'shortcuts-opened',
      placement: 'bottom',
    },
  ],
};
