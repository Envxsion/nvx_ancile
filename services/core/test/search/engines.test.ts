/**
 * ------------------------------------------------------------------
 *  Title    |  Every engine, on its recorded reply
 *  Ref      |  WB2 §9 (recorded replies per engine)
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  Each adapter builds the request its API documents and
 *           |  reads the reply into results; a reply in another shape
 *           |  is a ShapeError (which rests the engine), never a crash
 *           |  and never a made-up result.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { type EngineCtx, type EngineReply, ShapeError } from '../../src/search/engine';
import { ENGINES, type EngineKey } from '../../src/search/engines';
import { abstractOf, parseArxiv } from '../../src/search/engines/academic';
import { fakeNet, REPLIES } from './recorded';

const ctx = (id: EngineKey): EngineCtx => ({
  query: 'everest height',
  kind: ENGINES[id].kinds[0] ?? 'general',
  max: 5,
  key: ENGINES[id].key === 'none' ? undefined : 'k3y-for-test-only',
  contact: null,
  baseUrl: id === 'searxng' ? 'http://searx.example:8080' : undefined,
});

async function run(id: EngineKey, override?: unknown) {
  const net = fakeNet(
    override === undefined
      ? undefined
      : () => new Response(JSON.stringify(override), { headers: { 'content-type': 'application/json' } }),
  );
  const send = async (req: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<EngineReply> => {
    const res = await net.connect(
      req.url,
      { method: req.method ?? 'GET', headers: req.headers ?? {}, ...(req.body && { body: req.body }) },
      { address: '93.184.216.34', family: 4 },
    );
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  const parsed = await ENGINES[id].search(ctx(id), send);
  return { parsed, sent: net.sent };
}

describe('recorded replies per engine', () => {
  // Free web search is asked of the Knowledge service, not over the web: its own tests are in rotation.test.ts.
  for (const id of (Object.keys(ENGINES) as EngineKey[]).filter((k) => k !== 'ddgs')) {
    it(`${id}: builds its request and reads its recorded reply`, async () => {
      const { parsed, sent } = await run(id);
      expect(sent.length).toBe(id === 'pubmed' ? 2 : 1);
      expect(parsed.results.length).toBeGreaterThan(0);
      for (const r of parsed.results) {
        expect(r.url).toMatch(/^https?:\/\//);
        expect(r.title.length).toBeGreaterThan(0);
      }
      // The query is the only thing of the person's in the request.
      const all = sent
        .map((s) => `${decodeURIComponent(s.url.replace(/\+/g, ' '))} ${s.body ?? ''}`)
        .join(' ');
      expect(all).toContain('everest height');
    });
  }

  it('reads the details each adapter promises', async () => {
    expect((await run('wikipedia')).parsed.results[0]).toMatchObject({
      url: 'https://en.wikipedia.org/wiki/Mount_Everest',
      snippet: "Earth's highest mountain above sea level",
      published: '2026-10-30',
    });
    const wd = (await run('wikidata')).parsed;
    expect(wd.answers?.[0]).toMatchObject({
      kind: 'infobox',
      title: 'Mount Everest',
      text: "Earth's highest mountain",
    });
    expect((await run('crossref')).parsed.results[0]).toMatchObject({
      url: 'https://doi.org/10.1038/nature14539',
      published: '2015-05-27',
      authors: ['Yann LeCun'],
      type: 'paper',
    });
    expect((await run('openalex')).parsed.results[0]?.snippet).toBe('The dominant sequence models');
    expect((await run('arxiv')).parsed.results[0]).toMatchObject({
      url: 'https://arxiv.org/abs/1706.03762v7',
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani', 'Noam Shazeer'],
    });
    expect((await run('pubmed')).parsed.results[0]).toMatchObject({
      url: 'https://pubmed.ncbi.nlm.nih.gov/31452104/',
      published: '2019-08-27',
    });
    expect((await run('nominatim')).parsed.results[0]).toMatchObject({
      url: 'https://www.openstreetmap.org/node/3245',
      type: 'place',
    });
    expect((await run('kagi')).parsed.results).toHaveLength(1);
    expect((await run('searxng')).parsed.answers?.[0]?.text).toBe('8,849 m');
  });

  it('puts a key where the API documents it, and the contact only when asked', async () => {
    const { sent } = await run('brave');
    expect(sent[0]?.headers['x-subscription-token']).toBe('k3y-for-test-only');
    const gh = await run('github');
    expect(gh.sent[0]?.headers.authorization).toBe('Bearer k3y-for-test-only');
    const exa = await run('exa');
    expect(exa.sent[0]?.headers['x-api-key']).toBe('k3y-for-test-only');
    expect(JSON.parse(exa.sent[0]?.body ?? '{}')).toMatchObject({ query: 'everest height' });
    // No contact was given: Crossref's request carries no mailto.
    expect((await run('crossref')).sent[0]?.url).not.toContain('mailto');
  });

  it('a reply in another shape is a ShapeError, for every JSON engine', async () => {
    for (const id of Object.keys(ENGINES) as EngineKey[]) {
      if (id === 'arxiv' || id === 'semantic_scholar' || id === 'brave' || id === 'mojeek') continue;
      if (id === 'ddgs') continue; // it reads the Knowledge service's reply, checked by the contract
      await expect(run(id, { unexpected: true }), id).rejects.toBeInstanceOf(ShapeError);
    }
    expect(() => parseArxiv('<html>blocked</html>')).toThrow(ShapeError);
  });

  it('Stack Exchange’s backoff is read so it can be obeyed', async () => {
    const { parsed } = await run('stackexchange', { items: [], backoff: 10 });
    expect(parsed.backoffS).toBe(10);
  });

  it('OpenAlex abstracts come back in order from the inverted index', () => {
    expect(abstractOf({ world: [1], hello: [0] })).toBe('hello world');
  });

  it('every engine names its terms, a link and a polite rate', () => {
    for (const e of Object.values(ENGINES)) {
      expect(e.termsUrl).toMatch(/^https:\/\//);
      expect(e.terms.length).toBeGreaterThan(10);
      expect(e.rate.minIntervalMs).toBeGreaterThan(0);
      if (e.nonCommercial) expect(e.key).toBe('required');
    }
    expect(Object.keys(REPLIES).sort()).toEqual(Object.keys(ENGINES).sort());
  });
});
