/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Getting started
 *  Ref      |  H4 (spec W1-H4) section 1 (the balance)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The first run teaches three things and no more:
 *           |  asking, choosing a model, and that nothing leaves
 *           |  without your yes. It does it in the work, on the real
 *           |  composer, chip and status bar, not in a slideshow.
 *  How      |  Three steps, plus one that only appears while there is
 *           |  no model yet (the tour then starts with adding one).
 *           |  Everything else is offered later, when it becomes
 *           |  relevant (help/offers.ts). A test counts the steps.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const firstRun: Tour = {
  id: 'first-run',
  title: 'Getting started',
  minutes: 1,
  start: { route: '/' },
  steps: [
    {
      target: 'model-chip',
      when: ['no-model'],
      until: 'has-model',
      title: 'Add a model first',
      body: 'NVX Ancile needs a model to answer. Open the model picker and add one. Then this tour carries on.',
      doIt: { action: 'model-and-effort' },
      gone: 'skip',
      placement: 'top',
    },
    {
      target: 'composer',
      title: 'Ask anything',
      body: 'Type a question and press Enter. Shift Enter starts a new line. Try it now.',
      waitFor: 'sent',
      clip: { caption: 'Type a question, then press Enter.' },
      placement: 'top',
    },
    {
      target: 'model-chip',
      when: ['beginner'],
      title: 'Choose who answers',
      body: 'This chip is the model for this thread. Open it, or press M, to change it. Every answer says which model wrote it.',
      until: 'model-picker-open',
      doIt: { action: 'model-and-effort' },
      clip: { caption: 'Open the chip, then pick a model.' },
      gone: 'skip',
      placement: 'top',
    },
    {
      target: 'model-chip',
      when: ['experienced'],
      title: 'Choose who answers',
      body: 'M changes the model for this thread.',
      until: 'model-picker-open',
      gone: 'skip',
      placement: 'top',
    },
    {
      target: 'approvals',
      title: 'Nothing leaves without your yes',
      body: 'Sending text out, changing a file or spending money waits for you. What is waiting shows here.',
      gone: 'skip',
      placement: 'top',
    },
  ],
};
