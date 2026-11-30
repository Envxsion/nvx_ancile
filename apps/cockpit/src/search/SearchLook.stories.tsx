/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the search look
 *  Ref      |  UR3 · WB2a · contracts/searchLook.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the two contracts declare: searching,
 *           |  results, an answer card, a rested source, the query
 *           |  shown first, none answered, Core away, a private
 *           |  notebook, a lot of results and hard text; and Settings'
 *           |  sources, a resting source, a key needed and SearXNG set
 *           |  by the environment.
 *  How      |  Fixtures only: SearchSettingsView and SearchResults are
 *           |  drawn from plain data, so no story calls Core.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { searchLook } from '../contracts/searchLook';
import { SearchBeacon, SearchResults, type SearchView } from './SearchLook';

// The tile scrolls on purpose: a long list or panel is read by scrolling, as it is in the app.
const wrap = (node: ReactNode) => (
  <div style={{ padding: 12, minWidth: 0, height: '100%', boxSizing: 'border-box', overflow: 'auto' }}>
    {node}
  </div>
);

const results = (c: StoryCtx, n: number): SearchView['results'] =>
  c.list(n, (i) => ({
    title: c.hard
      ? `${c.str.german} ${c.str.unbroken}`
      : (['Mount Everest', 'Everest is 8,849 metres', 'K2'][i % 3] ?? 'Result'),
    url: c.hard
      ? `https://${c.str.unbroken.toLowerCase().slice(0, 40)}.example/${c.str.slug}`
      : `https://example.org/everest/${i}`,
    site: c.hard
      ? `${c.str.unbroken.toLowerCase().slice(0, 30)}.example`
      : (['en.wikipedia.org', 'news.example', 'openstreetmap.org'][i % 3] ?? 'example.org'),
    from: ['Wikipedia, Your SearXNG', 'Crossref', 'OpenStreetMap Nominatim'][i % 3] ?? 'Wikipedia',
    published: i % 2 ? '2020-12-08' : null,
    snippet: c.hard
      ? c.str.paragraph
      : "Earth's highest mountain above sea level, on the border of Nepal and China.",
  }));

const view = (c: StoryCtx, over: Partial<SearchView> = {}): SearchView => ({
  query: c.hard ? c.str.sentence : 'height of mount everest',
  state: 'ok',
  note: null,
  results: results(c, 3),
  answers: [],
  ...over,
});

const lookStories = defineStories({
  id: 'search.look',
  title: 'Web search in a thread',
  minTile: [280, 320],
  maturity: 'draft',
  meta: { layer: 2, intent: 'monitor', attention: 'low' },
  contract: searchLook,
  states: {
    loading: (c) => wrap(<SearchBeacon query={view(c).query} />),
    empty: (c) =>
      wrap(
        <SearchResults
          view={view(c, { state: 'empty', results: [], note: 'No web source had anything on this.' })}
        />,
      ),
    error: (c) =>
      wrap(
        <SearchResults
          view={view(c, {
            state: 'none',
            results: [],
            note: 'No web sources answered in 6 seconds. Try again, or ask without the web.',
          })}
          onRetry={() => undefined}
          onWithout={() => undefined}
        />,
      ),
    partial: (c) =>
      wrap(
        <SearchResults
          view={view(c, { state: 'partial', note: '3 of 5 sources answered.', quiet: ['Crossref', 'arXiv'] })}
        />,
      ),
    cancelled: na('A stopped search ends the step; the step card says it was stopped.'),
    offline: (c) => wrap(<SearchBeacon query={view(c).query} dark />),
    private: (c) =>
      wrap(
        <SearchResults
          view={view(c, {
            state: 'private',
            results: [],
            note: 'This notebook keeps everything on this computer, so the web was not searched. Only your sources were used.',
          })}
        />,
      ),
    noKey: na('Searching needs no key: the free sources answer without one.'),
    overBudget: na('A paid source past its budget is skipped; the note says which steps ran.'),
    modelUnavailable: na('A model’s search that cannot answer is skipped; free sources still answer.'),
    aLotOfData: (c) => wrap(<SearchResults view={view(c, { results: results(c, 12), note: null })} />),
    hardText: (c) => wrap(<SearchResults view={view(c, { results: results(c, 2) })} />),
    searching: (c) => wrap(<SearchBeacon query={view(c).query} />),
    results: (c) => wrap(<SearchResults view={view(c)} />),
    answerCard: (c) =>
      wrap(
        <SearchResults
          view={view(c, {
            answers: [
              {
                title: 'Mount Everest',
                text: "Earth's highest mountain",
                url: 'https://www.wikidata.org/entity/Q513',
                from: 'Wikidata',
              },
            ],
          })}
        />,
      ),
    restedEngine: (c) =>
      wrap(
        <SearchResults
          view={view(c, {
            state: 'partial',
            note: '4 of 5 sources answered.',
            quiet: ['Crossref (resting: it asked us to slow down)'],
          })}
        />,
      ),
    shownFirst: (c) =>
      wrap(
        <SearchResults
          view={view(c, {
            state: 'needs_confirm',
            results: [],
            note: 'This search is shown before it leaves. Search the web to send it.',
          })}
        />,
      ),
  },
});

export default lookStories;
