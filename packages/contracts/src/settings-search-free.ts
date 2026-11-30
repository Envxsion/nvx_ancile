/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: free web search and the search rotation
 *  Ref      |  ROADMAP WB3 · docs/search.md (Free web search, The
 *           |  rotation) · search-free.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Two rows in Settings › Privacy and permissions › Search
 *           |  the web: the one switch for free web search (no key),
 *           |  and where the rotation is shown (the order a general
 *           |  question asks, which source answered last, and how to
 *           |  add Tavily or your own SearXNG).
 *  How      |  Specs like any other row, spread into the Search the web
 *           |  section. Both open the panel (`privacy.search`), where
 *           |  the switch and the rotation are drawn. The type is
 *           |  imported only for its shape, so there is no import cycle
 *           |  at run time.
 *  Note     |  Split from settings-registry.ts for the long-file ratchet.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const SEARCH_FREE_SPECS: readonly Spec[] = [
  {
    id: 'privacy.searchFree',
    section: 'Search the web',
    level: 'more',
    label: 'Free web search',
    line: 'On: DuckDuckGo and others answer general questions, with no key.',
    help: 'Needs no key. Only the words of the search leave this computer. A source that slows us down or shows a robot check is skipped and left alone; nothing is solved. Off, only your own sources are used.',
    risk: 'privacy',
    host: 'privacy.search',
    control: { kind: 'jump' },
    phrases: [
      'free web search',
      'duckduckgo',
      'search without a key',
      'ddgs',
      'turn off free search',
      'search with no api key',
    ],
    privateNote: 'Private notebooks never search the web from chat or flows.',
    related: ['privacy.search', 'privacy.searchShow'],
  },
  {
    id: 'privacy.searchRotation',
    section: 'Search the web',
    level: 'more',
    label: 'Search rotation',
    line: 'Which source is asked first, which answered last, and how to add Tavily or your own SearXNG.',
    help: 'Sources on your keys go first, a free allowance before a paid one. Free sources are taken in turn, so none is leaned on, and one that is resting is left alone.',
    risk: 'privacy',
    host: 'privacy.search',
    control: { kind: 'jump' },
    phrases: [
      'search rotation',
      'which search engine answered',
      'add tavily',
      'add searxng',
      'search engine order',
      'search engine allowance',
    ],
    related: ['privacy.searchFree', 'privacy.searchKeys', 'privacy.searchSearxng'],
  },
];
