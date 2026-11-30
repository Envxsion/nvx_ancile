/**
 * ------------------------------------------------------------------
 *  Title    |  Recorded engine replies
 *  Ref      |  WB2 §9 (recorded replies per engine)
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  One reply per engine, in the shape each API documents,
 *           |  so every adapter is tested without a real engine: no
 *           |  test reaches the network.
 *  How      |  REPLIES maps an engine to the reply its first request
 *           |  gets (PubMed: two). fakeConnect() answers by host, and
 *           |  records every request it was given (URL, headers, body
 *           |  and the address it was pinned to).
 *  Note     |  Shapes from each provider's documentation (research
 *           |  note, 26 Oct 2026); trimmed to the fields we read.
 * ------------------------------------------------------------------
 */

import type { Pinned } from '../../src/net/pinned';

export const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>ArXiv Query: all:transformers</title>
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <published>2017-06-12T17:57:34Z</published>
    <title>Attention Is All You
      Need</title>
    <summary>The dominant sequence transduction models are based on complex recurrent networks.</summary>
    <author><name>Ashish Vaswani</name></author>
    <author><name>Noam Shazeer</name></author>
  </entry>
</feed>`;

export const REPLIES: Record<string, unknown[]> = {
  wikipedia: [
    {
      batchcomplete: '',
      query: {
        searchinfo: { totalhits: 2 },
        search: [
          {
            ns: 0,
            title: 'Mount Everest',
            pageid: 42179,
            snippet: 'Earth&#039;s highest <span class="searchmatch">mountain</span> above sea level',
            timestamp: '2026-10-30T10:00:00Z',
          },
          {
            ns: 0,
            title: 'K2',
            pageid: 17359,
            snippet: 'second-highest mountain',
            timestamp: '2026-10-01T10:00:00Z',
          },
        ],
      },
    },
  ],
  wikidata: [
    {
      search: [
        {
          id: 'Q513',
          concepturi: 'http://www.wikidata.org/entity/Q513',
          label: 'Mount Everest',
          description: "Earth's highest mountain",
        },
        {
          id: 'Q43512',
          concepturi: 'http://www.wikidata.org/entity/Q43512',
          label: 'K2',
          description: 'mountain',
        },
      ],
    },
  ],
  openlibrary: [
    {
      numFound: 1,
      docs: [
        {
          key: '/works/OL45804W',
          title: 'Into Thin Air',
          author_name: ['Jon Krakauer'],
          first_publish_year: 1997,
        },
      ],
    },
  ],
  nominatim: [
    [
      {
        place_id: 1,
        osm_type: 'node',
        osm_id: 3245,
        lat: '27.98',
        lon: '86.92',
        display_name: 'Mount Everest, Khumbu, Nepal',
        category: 'natural',
        type: 'peak',
      },
    ],
  ],
  openalex: [
    {
      meta: { count: 1 },
      results: [
        {
          id: 'https://openalex.org/W2963403868',
          doi: 'https://doi.org/10.48550/arxiv.1706.03762',
          display_name: 'Attention Is All You Need',
          publication_date: '2017-06-12',
          authorships: [{ author: { display_name: 'Ashish Vaswani' } }],
          primary_location: { landing_page_url: 'https://arxiv.org/abs/1706.03762' },
          abstract_inverted_index: { The: [0], dominant: [1], sequence: [2], models: [3] },
        },
      ],
    },
  ],
  crossref: [
    {
      status: 'ok',
      message: {
        items: [
          {
            DOI: '10.1038/nature14539',
            title: ['Deep learning'],
            author: [{ given: 'Yann', family: 'LeCun' }],
            issued: { 'date-parts': [[2015, 5, 27]] },
            'container-title': ['Nature'],
          },
        ],
      },
    },
  ],
  arxiv: [ATOM],
  semantic_scholar: [
    {
      total: 1,
      data: [
        {
          paperId: 'abc',
          title: 'Attention Is All You Need',
          url: 'https://www.semanticscholar.org/paper/abc',
          abstract: 'The dominant sequence transduction models.',
          year: 2017,
          publicationDate: '2017-06-12',
          authors: [{ name: 'Ashish Vaswani' }],
        },
      ],
    },
  ],
  pubmed: [
    { esearchresult: { count: '1', idlist: ['31452104'] } },
    {
      result: {
        uids: ['31452104'],
        '31452104': {
          title: 'Altitude sickness on Everest.',
          sortpubdate: '2019/08/27 00:00',
          fulljournalname: 'High Altitude Medicine',
          authors: [{ name: 'Smith J' }],
        },
      },
    },
  ],
  github: [
    {
      total_count: 1,
      items: [
        {
          full_name: 'vitest-dev/vitest',
          html_url: 'https://github.com/vitest-dev/vitest',
          description: 'Next generation testing framework',
          stargazers_count: 14000,
          updated_at: '2026-11-01T00:00:00Z',
          owner: { login: 'vitest-dev' },
        },
      ],
    },
  ],
  stackexchange: [
    {
      items: [
        {
          title: 'How to mock fetch in vitest?',
          link: 'https://stackoverflow.com/questions/1/how-to-mock-fetch',
          is_answered: true,
          score: 42,
          creation_date: 1700000000,
          owner: { display_name: 'ada' },
        },
      ],
      has_more: false,
      quota_remaining: 299,
    },
  ],
  hackernews: [
    {
      hits: [
        {
          objectID: '123',
          title: 'Show HN: a search layer',
          url: 'https://example.org/post',
          author: 'pg',
          points: 99,
          created_at: '2026-10-01T00:00:00Z',
        },
      ],
    },
  ],
  marginalia: [
    {
      license: 'CC-BY-NC-SA 4.0',
      query: 'small web',
      results: [
        { url: 'https://smallweb.example/page', title: 'A small page', description: 'Hand-written HTML.' },
      ],
    },
  ],
  // Free web search: what the Knowledge service answers (its own replies, not a host on the web).
  ddgs: [
    {
      state: 'ok',
      results: [
        {
          url: 'https://ddgs.example/everest',
          title: 'Everest height',
          snippet: 'Everest is 8,849 m tall.',
          published: null,
          source: null,
        },
      ],
      skipped: [
        {
          backend: 'bing',
          reason: 'rate_limit',
          note: 'It asked us to slow down, so it was skipped.',
        },
      ],
      note: null,
      ms: 120,
    },
  ],
  searxng: [
    {
      query: 'everest',
      results: [
        {
          url: 'https://www.example.com/everest?utm_source=x',
          title: 'Everest facts',
          content: 'Everest is 8,849 m tall.',
          engine: 'bing',
          publishedDate: null,
        },
        {
          url: 'https://en.wikipedia.org/wiki/Mount_Everest',
          title: 'Mount Everest - Wikipedia',
          content: 'Mount Everest is the highest mountain on Earth above sea level, in the Himalayas.',
          engine: 'wikipedia',
        },
      ],
      answers: ['8,849 m'],
      infoboxes: [],
    },
  ],
  brave: [
    {
      web: {
        results: [
          {
            title: 'Everest',
            url: 'https://brave.example/everest',
            description: 'Brave result.',
            page_age: '2026-01-01T00:00:00',
          },
        ],
      },
    },
  ],
  mojeek: [
    {
      response: {
        status: 'OK',
        results: [{ url: 'https://mojeek.example/everest', title: 'Everest', desc: 'Mojeek result.' }],
      },
    },
  ],
  kagi: [
    {
      meta: { id: 'x' },
      data: [
        {
          t: 0,
          url: 'https://kagi.example/everest',
          title: 'Everest',
          snippet: 'Kagi result.',
          published: '2026-01-01',
        },
        { t: 1, list: ['related'] },
      ],
    },
  ],
  guardian: [
    {
      response: {
        status: 'ok',
        results: [
          {
            webTitle: 'Everest climbers',
            webUrl: 'https://www.theguardian.com/world/everest',
            webPublicationDate: '2026-05-01T00:00:00Z',
            fields: { trailText: 'A record season.', byline: 'A Reporter' },
          },
        ],
      },
    },
  ],
  exa: [
    {
      results: [
        {
          title: 'Everest',
          url: 'https://exa.example/everest',
          publishedDate: '2026-01-01',
          author: 'X',
          text: 'Exa text.',
        },
      ],
    },
  ],
  tavily: [
    {
      query: 'everest',
      results: [
        { title: 'Everest', url: 'https://tavily.example/everest', content: 'Tavily text.', score: 0.9 },
      ],
    },
  ],
  parallel: [
    {
      search_id: 's1',
      results: [
        {
          url: 'https://parallel.example/everest',
          title: 'Everest',
          publish_date: null,
          excerpts: ['Parallel text.'],
        },
      ],
    },
  ],
};

export const HOSTS: Record<string, string> = {
  'en.wikipedia.org': 'wikipedia',
  'www.wikidata.org': 'wikidata',
  'openlibrary.org': 'openlibrary',
  'nominatim.openstreetmap.org': 'nominatim',
  'api.openalex.org': 'openalex',
  'api.crossref.org': 'crossref',
  'export.arxiv.org': 'arxiv',
  'api.semanticscholar.org': 'semantic_scholar',
  'eutils.ncbi.nlm.nih.gov': 'pubmed',
  'api.github.com': 'github',
  'api.stackexchange.com': 'stackexchange',
  'hn.algolia.com': 'hackernews',
  'api.marginalia.nu': 'marginalia',
  'api2.marginalia-search.com': 'marginalia',
  'searx.example': 'searxng',
  'api.search.brave.com': 'brave',
  'api.mojeek.com': 'mojeek',
  'kagi.com': 'kagi',
  'content.guardianapis.com': 'guardian',
  'api.exa.ai': 'exa',
  'api.tavily.com': 'tavily',
  'api.parallel.ai': 'parallel',
};

export interface Sent {
  url: string;
  host: string;
  headers: Record<string, string>;
  body: string | undefined;
  pinned: Pinned;
}

export type Handler = (sent: Sent) => Response | Promise<Response> | null | undefined;

const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof v === 'string' ? v : JSON.stringify(v), {
    status,
    headers: {
      'content-type':
        typeof v === 'string' && v.startsWith('<') ? 'application/atom+xml' : 'application/json',
      ...headers,
    },
  });

/**
 * A connect that answers like the engines do, from REPLIES, unless `handler` answers first. Every request is
 * recorded. Its `resolve` gives every name a public address (documentation range is not public, so a real one).
 */
export function fakeNet(handler?: Handler) {
  const sent: Sent[] = [];
  const turn = new Map<string, number>();
  const connect = async (url: string, init: RequestInit, pinned: Pinned): Promise<Response> => {
    const h: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((v, k) => {
      h[k] = v;
    });
    const u = new URL(url);
    const s: Sent = {
      url,
      host: u.hostname,
      headers: h,
      body: typeof init.body === 'string' ? init.body : undefined,
      pinned,
    };
    sent.push(s);
    const own = await handler?.(s);
    if (own) return own;
    const engine = HOSTS[u.hostname];
    if (!engine) return new Response('not found', { status: 404 });
    const n = turn.get(engine) ?? 0;
    turn.set(engine, n + 1);
    const replies = REPLIES[engine] ?? [];
    return json(replies[Math.min(n, replies.length - 1)] ?? {});
  };
  const resolve = async (_host: string) => ['93.184.216.34'];
  return { sent, connect, resolve, json };
}

export { json };
