/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Prompts and personas
 *  Ref      |  H5a (spec H5a) · W3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Saved prompts with blanks, and personas of prompt, model and tools.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const promptsPersonas: Tour = {
  id: 'prompts-personas',
  title: 'Prompts and personas',
  minutes: 2,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'composer',
      title: 'Type / for your prompts',
      body: 'Saved prompts are offered after the commands. A prompt can have {{blanks}}: a small form asks for them and puts the text in the box. It never sends it.',
      placement: 'top',
    },
    {
      target: 'composer',
      title: '/persona sets the whole way of working',
      body: 'A persona is a prompt, a model and a set of tools. Choosing one sets them for this thread, says anything it could not apply, and has Undo. A model that is gone is named, never swapped silently.',
      placement: 'top',
    },
    {
      target: 'composer',
      title: '/prompts opens the library',
      body: 'Save a prompt for the whole workspace or for one notebook. A transformation is a saved prompt that runs on a source and leaves a searchable summary on it.',
      placement: 'top',
    },
  ],
};
