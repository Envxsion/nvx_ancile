/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer: WB2 §9's acceptance
 *  Ref      |  WB2 §9 · docs/search.md
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  The deadline with one engine silent, 429 and CAPTCHA
 *           |  resting, de-duplication across engines, reliability
 *           |  moving with planted outcomes, the private notebook,
 *           |  the free-first rotation and the bus topics. Recorded
 *           |  replies only.
 * ------------------------------------------------------------------
 */

import { searchUserAgent } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { REST_MS } from '../../src/search/health';
import { PRIVATE_NOTE } from '../../src/search/layer';
import { normaliseUrl, resultId } from '../../src/search/merge';
import { json } from './recorded';
import { testLayer, VERSION } from './support';

const never = () => new Promise<Response>(() => undefined);

describe('fan-out under deadlines', () => {
  it('one engine never answers, and the query still returns within 6 seconds with the rest', async () => {
    const { layer } = await testLayer({ handler: (s) => (s.host === 'api.crossref.org' ? never() : null) });
    const t0 = Date.now();
    const r = await layer.query({ query: 'transformer attention paper', kind: 'academic' });
    const took = Date.now() - t0;
    expect(took).toBeLessThan(6_300);
    expect(r.state).toBe('partial');
    expect(r.note).toBe('4 of 5 sources answered.');
    const crossref = r.engines.find((e) => e.engine === 'crossref');
    expect(crossref?.state === 'late' || crossref?.state === 'failed').toBe(true);
    expect(r.results.length).toBeGreaterThan(0);
  }, 10_000);

  it('the whole query stops at its deadline even when an engine’s own timeout is later', async () => {
    const { layer } = await testLayer({ handler: (s) => (s.host === 'api.openalex.org' ? never() : null) });
    const t0 = Date.now();
    const r = await layer.query({ query: 'attention', kind: 'academic', deadline_ms: 800 });
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(r.engines.find((e) => e.engine === 'openalex')?.state).toBe('late');
  });

  it('every engine down: says so plainly and cites nothing', async () => {
    const { layer } = await testLayer({ handler: () => new Response('down', { status: 503 }) });
    const r = await layer.query({ query: 'who was ada lovelace', kind: 'reference', fallback: false });
    expect(r.state).toBe('none');
    expect(r.results).toEqual([]);
    expect(r.note).toBe('No web sources answered in 6 seconds. Try again, or ask without the web.');
  });

  it('streams the merged list as each engine answers', async () => {
    const { layer } = await testLayer();
    const seen: number[] = [];
    await layer.query(
      { query: 'attention', kind: 'academic' },
      { onResults: (r) => seen.push(r.results.length) },
    );
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.at(-1)).toBeGreaterThan(seen[0] ?? 0);
  });

  it('a stop ends the fan-out', async () => {
    const { layer } = await testLayer({ handler: () => never() });
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error('stopped')), 100);
    await expect(
      layer.query({ query: 'attention', kind: 'academic' }, { signal: ac.signal }),
    ).rejects.toThrow();
  });
});

describe('health and resting', () => {
  it('a 429 rests the engine for exactly Retry-After, then a probe brings it back', async () => {
    let now = Date.parse('2026-11-07T10:00:00Z');
    let limited = true;
    const t = await testLayer({
      now: () => now,
      handler: (s) =>
        s.host === 'api.crossref.org' && limited
          ? new Response('slow down', { status: 429, headers: { 'retry-after': '120' } })
          : null,
    });
    await t.layer.query({ query: 'attention paper', kind: 'academic' });
    const rest = t.health.restOf('crossref');
    expect(rest?.reason).toBe('rate');
    expect((rest?.until ?? 0) - now).toBe(120_000);
    expect(t.published.find((p) => p.topic === 'search.engine.rested')?.payload).toMatchObject({
      engine: 'crossref',
      reason: 'rate',
    });
    // While rested, it is not asked at all.
    const before = t.net.sent.filter((s) => s.host === 'api.crossref.org').length;
    const r2 = await t.layer.query({ query: 'another paper', kind: 'academic' });
    expect(t.net.sent.filter((s) => s.host === 'api.crossref.org').length).toBe(before);
    expect(r2.engines.find((e) => e.engine === 'crossref')?.state).toBe('rested');
    // After exactly that long, the next query is the probe; a good answer says it is back.
    now += 120_000;
    limited = false;
    await t.layer.query({ query: 'third paper', kind: 'academic' });
    expect(t.health.restOf('crossref')).toBeUndefined();
    expect(t.published.some((p) => p.topic === 'search.engine.back')).toBe(true);
  });

  it('a CAPTCHA page rests the engine for 24 hours and it is never retried early', async () => {
    let now = Date.parse('2026-11-07T10:00:00Z');
    const captcha =
      '<html><title>Attention Required</title><div class="g-recaptcha">Please verify you are human (captcha)</div></html>';
    const t = await testLayer({
      now: () => now,
      handler: (s) =>
        s.host === 'hn.algolia.com'
          ? new Response(captcha, { status: 403, headers: { 'content-type': 'text/html' } })
          : null,
    });
    await t.layer.query({ query: 'rust compiler error', kind: 'code' });
    const rest = t.health.restOf('hackernews');
    expect(rest?.reason).toBe('captcha');
    expect((rest?.until ?? 0) - now).toBe(REST_MS.captcha);
    const asked = () => t.net.sent.filter((s) => s.host === 'hn.algolia.com').length;
    expect(asked()).toBe(1);
    for (const hours of [1, 12, 23.9]) {
      now = Date.parse('2026-11-07T10:00:00Z') + hours * 3_600_000;
      await t.layer.query({ query: `rust error ${hours}`, kind: 'code' });
    }
    expect(asked()).toBe(1);
  });

  it('three straight misses rest an engine; a reply in a new shape rests it with a Health note', async () => {
    const t = await testLayer({
      handler: (s) =>
        s.host === 'openlibrary.org'
          ? new Response('oops', { status: 500 })
          : s.host === 'www.wikidata.org'
            ? json({ changed: 'shape' })
            : null,
    });
    for (const q of ['define one', 'define two', 'define three'])
      await t.layer.query({ query: q, kind: 'reference', fallback: false });
    expect(t.health.restOf('openlibrary')?.reason).toBe('misses');
    expect(t.health.restOf('wikidata')?.reason).toBe('parse');
    const list = await t.layer.engineList();
    expect(list.find((e) => e.id === 'wikidata')?.note).toBe('Wikidata’s replies changed shape.');
  });

  it('a quota near its end rests the engine until the reset', async () => {
    const now = Date.parse('2026-11-07T10:00:00Z');
    const t = await testLayer({ now: () => now });
    for (let i = 0; i < 270; i++) await t.quotas.count('stackexchange', ['day']);
    const r = await t.layer.query({ query: 'typescript error', kind: 'code' });
    expect(r.engines.find((e) => e.engine === 'stackexchange')?.state).toBe('rested');
    expect(t.health.restOf('stackexchange')?.until).toBe(Date.parse('2026-11-08T00:00:00Z'));
  });
});

describe('merge, de-duplicate and rank', () => {
  it('the same page from two engines is one result that names both', async () => {
    const { layer } = await testLayer({ settings: { searxng_url: 'http://searx.example:8080' } });
    const r = await layer.query({ query: 'everest', kind: 'reference', engines: ['wikipedia', 'searxng'] });
    const everest = r.results.filter((x) => normaliseUrl(x.url) === 'en.wikipedia.org/wiki/Mount_Everest');
    expect(everest).toHaveLength(1);
    expect(everest[0]?.sources.map((s) => s.engine).sort()).toEqual(['searxng', 'wikipedia']);
    // The longer text won, and both lists' positions counted.
    expect(everest[0]?.snippet).toContain('highest mountain on Earth');
    expect(r.results[0]?.id).toBe(resultId('https://en.wikipedia.org/wiki/Mount_Everest'));
  });

  it('normalises tracking parameters, www, case and slashes', () => {
    expect(normaliseUrl('https://WWW.Example.com/a/?utm_source=x&b=2&a=1#top')).toBe('example.com/a?a=1&b=2');
    expect(normaliseUrl('http://example.com/a')).toBe(normaliseUrl('https://www.example.com/a/'));
  });
});

describe('reliability, learned from outcomes', () => {
  it('the scores move with planted outcomes, and the ranking follows', async () => {
    const t = await testLayer();
    const order = async () =>
      (
        await t.layer.query({
          query: 'attention',
          kind: 'academic',
          engines: ['openalex', 'semantic_scholar'],
        })
      ).results.map((r) => r.sources[0]?.engine);
    // Both rank their one result first; OpenAlex's weight puts it ahead to start with.
    expect((await order())[0]).toBe('openalex');
    for (let i = 0; i < 8; i++) {
      await t.layer.outcome({
        url: 'https://www.semanticscholar.org/paper/abc',
        engines: ['semantic_scholar'],
        kind: 'academic',
        outcome: 'kept',
        trial: false,
      });
      await t.layer.outcome({
        url: 'https://doi.org/10.48550/arxiv.1706.03762',
        engines: ['openalex'],
        kind: 'academic',
        outcome: 'contradicted',
        trial: false,
      });
    }
    const s2 = t.reliability.engineScore('semantic_scholar', 'academic') ?? 0;
    const oa = t.reliability.engineScore('openalex', 'academic') ?? 0;
    expect(s2).toBeGreaterThan(0.6);
    expect(oa).toBe(0);
    t.layer.cache.clear();
    expect((await order())[0]).toBe('semantic_scholar');
    const pub = t.published.filter((p) => p.topic === 'search.reliability.changed');
    expect(pub.at(-1)?.payload).toMatchObject({ engine: 'openalex', kind: 'academic' });
  });

  it('a trial counts a tenth, and a dead link counts against the site only', async () => {
    const t = await testLayer();
    await t.layer.outcome({
      url: 'https://a.example/x',
      engines: ['wikipedia'],
      kind: 'reference',
      outcome: 'kept',
      trial: true,
    });
    expect(t.reliability.counts('engine:wikipedia', 'reference').kept).toBeCloseTo(0.1);
    await t.layer.outcome({
      url: 'https://dead.example/x',
      engines: ['wikipedia'],
      kind: 'reference',
      outcome: 'dead',
      trial: false,
    });
    expect(t.reliability.counts('site:dead.example', 'reference').contradicted).toBeCloseTo(0.5);
    expect(t.reliability.counts('engine:wikipedia', 'reference').contradicted).toBe(0);
  });
});

describe('privacy', () => {
  it('a private notebook that may not search sends nothing and says so', async () => {
    const t = await testLayer({ privacy: { private: true, allowed: false } });
    const r = await t.layer.query({ query: 'everest', notebook_id: 'nbk_private' });
    expect(r.state).toBe('private');
    expect(r.note).toBe(PRIVATE_NOTE);
    expect(t.net.sent).toHaveLength(0);
    const page = await t.layer.read({ url: 'https://example.org/', notebook_id: 'nbk_private' });
    expect(page.state).toBe('private');
    expect(t.net.sent).toHaveLength(0);
  });

  it('where the web is allowed, the query is shown before it leaves, and only the query leaves', async () => {
    const notebookText = 'Quarterly revenue for Project Bluebird fell by nine percent';
    const t = await testLayer({ privacy: { private: true, allowed: true } });
    const first = await t.layer.query({
      query: 'height of mount everest',
      kind: 'reference',
      notebook_id: 'nbk_private',
    });
    expect(first.state).toBe('needs_confirm');
    expect(first.outgoing?.query).toBe('height of mount everest');
    expect(first.outgoing?.engines.length).toBeGreaterThan(0);
    expect(t.net.sent).toHaveLength(0);
    // The token covers exactly what was shown: another query with it is shown again.
    const other = await t.layer.query({
      query: 'something else',
      notebook_id: 'nbk_private',
      confirm_token: first.outgoing?.token ?? '',
    });
    expect(other.state).toBe('needs_confirm');
    const yes = await t.layer.query({
      query: 'height of mount everest',
      kind: 'reference',
      notebook_id: 'nbk_private',
      confirm_token: first.outgoing?.token ?? '',
    });
    expect(yes.state === 'ok' || yes.state === 'partial').toBe(true);
    expect(t.net.sent.length).toBeGreaterThan(0);
    for (const s of t.net.sent) {
      const text = `${decodeURIComponent(s.url.replace(/\+/g, ' '))} ${s.body ?? ''} ${JSON.stringify(s.headers)}`;
      for (const w of notebookText.split(' ').filter((x) => x.length > 4)) expect(text).not.toContain(w);
    }
  });

  it('Show each search before it leaves applies everywhere when chosen', async () => {
    const t = await testLayer({ settings: { show_queries: 'always' } });
    const r = await t.layer.query({ query: 'everest' });
    expect(r.state).toBe('needs_confirm');
    const ok = await t.layer.query({ query: 'everest' }, { confirm: async () => true });
    expect(ok.state).not.toBe('needs_confirm');
  });
});

describe('identity', () => {
  it('every request carries the honest User-Agent, and a contact only for engines that ask, only when entered', async () => {
    const t = await testLayer();
    await t.layer.query({ query: 'attention', kind: 'academic' });
    expect(t.net.sent.length).toBeGreaterThan(4);
    for (const s of t.net.sent) expect(s.headers['user-agent']).toBe(searchUserAgent(VERSION));
    expect(searchUserAgent(VERSION)).toBe(`NVXAncile/${VERSION} (+https://ancile.nvx.sh; self-hosted; bot)`);

    const c = await testLayer({ settings: { contact: 'me@example.org' } });
    await c.layer.query({ query: 'attention', kind: 'academic' });
    const crossref = c.net.sent.find((s) => s.host === 'api.crossref.org');
    const arxiv = c.net.sent.find((s) => s.host === 'export.arxiv.org');
    expect(crossref?.headers['user-agent']).toContain('me@example.org');
    expect(crossref?.url).toContain('mailto=me%40example.org');
    // arXiv does not ask for a contact, so it never gets one.
    expect(arxiv?.headers['user-agent']).toBe(searchUserAgent(VERSION));
  });
});

describe('the free-first rotation', () => {
  it('a general question asks the engines on your keys first (a free allowance before a paid one), then free ones, then a model, each costed', async () => {
    const spent: [string, number][] = [];
    const t = await testLayer({
      keys: { exa: 'exa-key-123456', kagi: 'kagi-key-123456', mojeek: 'mojeek-key-12345' },
      // The reference sources find nothing for this general question.
      handler: (s) => (s.host === 'en.wikipedia.org' ? json({ query: { search: [] } }) : null),
      extra: {
        modelSearch: async () => ({ results: [], costUsd: 0.012, label: 'Searched with Gemini' }),
        spent: (e, usd) => spent.push([e, usd]),
      },
    });
    const r = await t.layer.query({ query: 'best hiking boots 2026' });
    expect(r.steps.map((s) => s.step)).toEqual(['quality', 'free', 'model']);
    // Exa's free allowance goes first, then Kagi (paid, with a known price); two keyed turns at most, so Mojeek is not asked.
    expect(r.engines.map((e) => e.engine).slice(0, 2)).toEqual(['exa', 'kagi']);
    expect(r.engines.map((e) => e.engine)).not.toContain('mojeek');
    expect(r.cost_usd).toBeCloseTo(0.012 + 0.012);
    expect(spent).toEqual([['kagi', 0.012]]);
  });

  it('nothing paid runs without a key the person added, or when they turned paid engines off', async () => {
    const none = await testLayer({
      handler: (s) => (s.host === 'en.wikipedia.org' ? json({ query: { search: [] } }) : null),
    });
    const r = await none.layer.query({ query: 'best hiking boots 2026' });
    expect(r.steps.map((s) => s.step)).toEqual(['free']);
    expect(r.cost_usd).toBe(0);
    const off = await testLayer({
      keys: { kagi: 'kagi-key-123456' },
      settings: { paid: false },
      handler: (s) => (s.host === 'en.wikipedia.org' ? json({ query: { search: [] } }) : null),
    });
    expect((await off.layer.query({ query: 'best hiking boots 2026' })).steps.map((s) => s.step)).toEqual([
      'free',
    ]);
  });

  it('a non-commercial source only ever uses the person’s own key', async () => {
    const t = await testLayer({
      handler: (s) => (s.host === 'en.wikipedia.org' ? json({ query: { search: [] } }) : null),
    });
    await t.layer.query({ query: 'small web pages' });
    expect(t.net.sent.some((s) => s.host === 'api.marginalia.nu')).toBe(false);
    const k = await testLayer({ keys: { marginalia: 'my-own-marginalia-key' } });
    await k.layer.query({ query: 'small web pages' });
    // The new API takes the key in a header (the audit's finding 6); the old address is only the fallback.
    const asked = k.net.sent.find((s) => s.host === 'api2.marginalia-search.com');
    expect(asked?.headers['api-key']).toBe('my-own-marginalia-key');
    expect(asked?.url).not.toContain('my-own-marginalia-key');
  });
});

describe('one cache', () => {
  it('a second identical query is answered from the cache, and Brave is never cached', async () => {
    const t = await testLayer({ keys: { brave: 'brave-key-1234567' } });
    await t.layer.query({ query: 'attention', kind: 'academic' });
    const n = t.net.sent.length;
    const again = await t.layer.query({ query: 'Attention ', kind: 'academic' });
    expect(t.net.sent.length).toBe(n);
    expect(again.engines.every((e) => e.state === 'cached')).toBe(true);
    await t.layer.query({ query: 'news', kind: 'general', engines: ['brave'] });
    await t.layer.query({ query: 'news', kind: 'general', engines: ['brave'] });
    expect(t.net.sent.filter((s) => s.host === 'api.search.brave.com')).toHaveLength(2);
  });
});
