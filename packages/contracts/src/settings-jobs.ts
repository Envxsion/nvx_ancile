/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: background jobs
 *  Ref      |  SK1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One held row per background job (jobs.ts): which model
 *           |  or route the search bar, fact check, thread titles,
 *           |  memory learning, triage and web lookups use.
 *  How      |  Specs like any other row, spread into the Models group
 *           |  where they always stood, so their order is unchanged.
 *           |  The type is imported only for its shape, so there is no
 *           |  import cycle at run time.
 *  Note     |  Split from settings-registry.ts for the long-file ratchet.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const JOB_SPECS: readonly Spec[] = [
  // SK1: a model for every background job. One held row per job; the value is `auto`, `tier:<tier>`,
  // `model:<id>` or `route:<id>` (jobs.ts). Automatic is the default and follows the existing tier routing.
  {
    id: 'models.job.search',
    section: 'Background jobs',
    level: 'more',
    label: 'Search bar answers',
    line: 'The model that answers questions and draws cards in the search bar (Ctrl+K).',
    help: 'Automatic uses a fast, cheap model. Choose a tier or one model to use first: a larger model draws better cards and costs more. A private notebook still uses only local models.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: [
      'search bar model',
      'ctrl k model',
      'palette model',
      'command bar model',
      'keystone model',
      'smarter search answers',
      'which model answers in the search bar',
      'change the search model',
    ],
    related: ['models.routing', 'reading.surfaceCards'],
  },
  {
    id: 'models.job.factcheck',
    section: 'Background jobs',
    level: 'more',
    label: 'Fact check',
    line: 'The model that checks the claims in an answer.',
    help: 'Automatic aims at a standard model from another family than the writer. Choose a tier to aim higher or lower, or one model to use first. A model that is not ready is skipped.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: [
      'which model checks facts',
      'fact check model',
      'verifier model',
      'judge model',
      'change the fact checker',
      'cheaper fact checks',
    ],
    related: ['models.routing', 'models.claudeJudges', 'models.learned'],
  },
  {
    id: 'models.job.titles',
    section: 'Background jobs',
    level: 'more',
    label: 'Thread titles',
    line: 'The model that names a new thread. Naming itself is switched in Automations.',
    help: 'Automatic names a thread from the first words of your message and calls no model. Choose a tier or a model to have it write a short title instead.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: ['thread names', 'title model', 'who names my chats', 'rename threads', 'auto title'],
    related: ['extensions.automations'],
  },
  {
    id: 'models.job.memory',
    section: 'Background jobs',
    level: 'more',
    label: 'Memory learning',
    line: 'The model that notices what may be worth remembering.',
    help: 'It only proposes. How memory learns, and whether it asks first, is set under Knowledge and memory. Automatic uses the small tier.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: ['memory model', 'which model learns', 'learning model', 'what notices things to remember'],
    related: ['knowledge.memoryLearns', 'knowledge.passive'],
  },
  {
    id: 'models.job.triage',
    section: 'Background jobs',
    level: 'more',
    label: 'Triage and decisions',
    line: 'The decision model tried first for sorting, routing and reviewing.',
    help: 'Automatic uses free allowances first, then the cheapest suited route. Choosing a route puts it first; allowances, caps and private notebooks still apply.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: ['decision model', 'triage model', 'which model decides', 'router model', 'jev', 'clef'],
    related: ['models.helperRoutes', 'models.helperFree'],
  },
  {
    id: 'models.job.web',
    section: 'Background jobs',
    level: 'more',
    label: 'Web lookups',
    line: 'The route used first to look a claim up on the web.',
    help: 'Automatic uses your own search server when there is one, then the cheapest ready route. Your daily cap still applies.',
    held: true,
    default: 'auto',
    control: { kind: 'custom', id: 'jobModel' },
    phrases: ['web search model', 'which model searches the web', 'lookup route', 'grounded search'],
    related: ['privacy.search', 'privacy.privateWeb'],
  },
];
