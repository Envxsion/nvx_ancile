/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: web search in answers
 *  Ref      |  NW1 (design note: native web search)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One row that says who searches the web for a thread:
 *           |  the model itself (its own provider's search, on your own
 *           |  key, the default where the model can), NVX Ancile's
 *           |  search (the sources and keys under Search the web), or
 *           |  nobody.
 *  How      |  A Spec like any other row; the registry's own row()
 *           |  turns it into an entry, at the end of the list. The type
 *           |  is imported only for its shape, so there is no import
 *           |  cycle at run time. Core reads `web.search` at each turn
 *           |  (conductor/native-web.ts) and at each question in the
 *           |  search bar (keystone/web.ts).
 *  Note     |  Split from settings-registry.ts for the long-file ratchet.
 *           |  A private notebook searches the web only when its own
 *           |  switch (privacy.privateWeb) allows it, whatever this says.
 *           |  A notebook or a thread may have a value of its own (the
 *           |  thread beats the notebook, the notebook beats everywhere:
 *           |  web-search-scope.ts); Off also refuses NVX Ancile's own
 *           |  web tools there, at the permission gate.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const WEB_SPECS: readonly Spec[] = [
  {
    id: 'privacy.webSearch',
    section: 'Search the web',
    level: 'more',
    label: 'Web search in answers',
    line: 'Who searches the web when an answer needs it: the model itself, NVX Ancile, or nobody. A thread or notebook can differ.',
    help: 'The model searches on your own key, billed per search, and every search is shown. A model that cannot uses NVX Ancile’s. Only the search words leave. Off stops both in threads.',
    risk: 'privacy',
    pref: 'web.search',
    allows: ['notebook', 'thread'],
    control: {
      kind: 'choice',
      options: [
        { value: 'native', label: 'The model searches itself' },
        { value: 'ancile', label: 'NVX Ancile’s search' },
        { value: 'off', label: 'Off' },
      ],
    },
    phrases: [
      'native web search',
      'google search grounding',
      'claude web search',
      'let the model search',
      'model searches the web',
      'turn off web search',
      'search the web in chat',
      'search bar web search',
    ],
    privateNote: 'Off in private notebooks unless web checks are allowed for them.',
    related: ['privacy.search', 'privacy.privateWeb'],
  },
];
