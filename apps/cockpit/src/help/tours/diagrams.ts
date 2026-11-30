/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Diagrams in answers
 *  Ref      |  H5a (spec H5a) · DI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Diagrams drawn in an answer from a checked description.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const diagrams: Tour = {
  id: 'diagrams',
  title: 'Diagrams in answers',
  minutes: 1,
  start: { route: '/t/$threadId', needs: 'thread' },
  steps: [
    {
      target: 'diagram',
      absent:
        'Ask for one in a thread, for example “draw how a request moves through the app”. It is drawn inside the answer.',
      title: 'A diagram, drawn in the answer',
      body: 'A diagram is checked before it is drawn, so one that does not pass says what is wrong in words instead of showing a broken picture. The arrow keys move between its parts.',
      placement: 'top',
    },
    {
      target: 'diagram-controls',
      absent: 'These controls sit above a diagram. Ask for one in a thread to see them.',
      title: 'Zoom, fit and fold',
      body: 'Zoom in and out, fit it to the window, and fold groups into single boxes. Where you nudge a box, it stays.',
      placement: 'bottom',
    },
    {
      target: 'diagram-controls',
      absent: 'These controls sit above a diagram. Ask for one in a thread to see them.',
      title: 'Save it',
      body: 'The download button saves the diagram as an SVG or a PNG, or as one page you can open on its own.',
      placement: 'bottom',
    },
  ],
};
