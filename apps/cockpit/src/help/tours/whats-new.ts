/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: What is new in 0.1.1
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

export const whatsNew: Tour = {
  id: 'whats-new',
  title: 'What is new in 0.1.1',
  minutes: 3,
  start: { route: '/' },
  steps: [
    {
      target: 'model-chip',
      title: 'One chip says who answers',
      body: 'It shows the model, or the flow when one answers. Press M to pick a model or a flow. With a flow, the menu lists its model steps, and you can change one for this thread only.',
      placement: 'top',
    },
    {
      target: 'fit-line',
      at: { route: '/t/$threadId', needs: 'thread' },
      absent:
        'This line appears only when you pick a model whose window cannot hold the thread. It offers Switch and summarise or Pick another, and the full thread always stays.',
      title: 'Told before a switch, not after',
      body: 'If the thread will not fit the model you picked, this line says so, with the size before and after. Nothing is summarised until you choose.',
      placement: 'top',
    },
    {
      target: 'factcheck-chip',
      absent:
        'Press F on an answer to check it. The score appears here. Hover a claim to see which tier and model checked it.',
      title: 'Each claim gets the model it needs',
      body: 'Obvious claims go to a tiny model, numbers and weighty topics to a standard one. A claim your sources miss is looked up on the web by default, and one that could not be settled says Not checked, and why.',
      placement: 'top',
    },
    {
      target: 'memory-used',
      absent:
        'Open the receipt on an answer (press W). When memory shaped the answer, a Used: line says which entries.',
      title: 'What memory shaped this answer',
      body: 'The Used: line says in words which memory entries went into the answer. Each links to its file.',
      placement: 'top',
    },
    {
      target: 'decisions-free',
      at: { route: '/settings/$group', exact: '/settings/models', hash: 'helperRoutes' },
      title: 'Small models make the quick choices',
      body: 'Helper models pick routes and sort checks. Free allowances are used first, each with a meter, and the app stops before the edge so you are never billed for it.',
      placement: 'bottom',
    },
    {
      target: 'decisions-caps',
      title: 'A daily cap on every paid route',
      body: 'Paid routes stop at the cap you set, $1 a day if you leave it blank. A helper model’s call costs a few millionths of a dollar, so this is a safety net.',
      placement: 'top',
    },
    {
      target: 'private-switches',
      at: { route: '/settings/$group', exact: '/settings/privacy', hash: 'privatePolicy' },
      title: 'What a private notebook may use',
      body: 'Four switches, all off to begin with: hosted helper models, learning from passing remarks, sharing fact-check verdicts and fact-checking on the web. The ones below them are always off.',
      placement: 'bottom',
    },
    {
      target: 'usage-purpose',
      at: { route: '/settings/$group', exact: '/settings/models', hash: 'planLimits' },
      absent:
        'By purpose appears once something besides chat has spent tokens: a fact-check, memory learning or a helper model.',
      title: 'What the spend was for',
      body: 'Every model call is counted under its purpose: chat, fact-checks, memory, helper models, permission checks and more.',
      placement: 'top',
    },
    {
      target: 'fc-web',
      at: { route: '/n/$notebookId', needs: 'notebook' },
      absent:
        'Open the Sources panel (Alt 1) of a notebook that has sources. The fact-check switches sit above them.',
      title: 'Fact-check switches live with the sources',
      body: 'Use the web when sources do not cover a claim, Mission-critical checks (two standard or frontier checkers), and Share checks with other notebooks, which you can undo.',
      placement: 'left',
    },
    {
      target: 'setting:knowledge.passive',
      at: { route: '/settings/$group', exact: '/settings/knowledge', hash: 'passive' },
      title: 'It learns from what you say in passing',
      body: 'Said once, it waits in the inbox. Said again, it is kept, with Undo. Switch it off here. Private notebooks follow their own setting.',
      placement: 'bottom',
    },
    {
      target: 'memory-inbox',
      title: 'Suggestions wait for your yes',
      body: 'Standards learned from examples, such as how your manager writes updates, always wait here. Use Compare with a standard, in the menu beside Copy, to see how your work differs.',
      placement: 'bottom',
    },
  ],
};
