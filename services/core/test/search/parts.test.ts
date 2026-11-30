/**
 * ------------------------------------------------------------------
 *  Title    |  The layer's parts: rates, cache, scores, kinds,
 *           |  settings and routes
 *  Ref      |  WB2 §3, §5 · docs/search.md
 *  ID       |  core tests
 * ------------------------------------------------------------------
 */

import { AncileError, WebRotationView, WebSearchFrame, WebSearchReply } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { SearchCache } from '../../src/search/cache';
import { EngineHealth, HEALTH_SETTING } from '../../src/search/health';
import { kindOf } from '../../src/search/kind';
import { type Clock, RateGates } from '../../src/search/rate';
import { betaSample, wilsonLower } from '../../src/search/reliability';
import { searchRoutes } from '../../src/search/routes';
import { SearchSettingsStore } from '../../src/search/settings';
import { MemorySettings } from '../../src/settings';
import { testLayer } from './support';

const fakeClock = () => {
  let t = 1_000_000;
  const clock: Clock & { advance(ms: number): void } = {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    advance: (ms) => {
      t += ms;
    },
  };
  return clock;
};

describe('polite rates', () => {
  it('spaces requests by the engine’s interval and says no when the wait would pass the deadline', async () => {
    const c = fakeClock();
    const g = new RateGates(c);
    const rate = { minIntervalMs: 3_000, concurrency: 1 };
    const a = await g.acquire('arxiv', rate, c.now() + 6_000);
    expect(a).not.toBeNull();
    a?.();
    const t1 = c.now();
    const b = await g.acquire('arxiv', rate, c.now() + 6_000);
    expect(c.now() - t1).toBe(3_000);
    b?.();
    // The next slot is 3 s away, but this caller can only wait 1 s: throttled, not queued.
    expect(await g.acquire('arxiv', rate, c.now() + 1_000)).toBeNull();
    g.holdUntil('stackexchange', c.now() + 10_000);
    expect(
      await g.acquire('stackexchange', { minIntervalMs: 1, concurrency: 1 }, c.now() + 5_000),
    ).toBeNull();
  });
});

describe('one cache', () => {
  it('expires by lifetime, keeps a page with an ETag to revalidate, and evicts the least recently used', () => {
    let now = 0;
    const cache = new SearchCache({ now: () => now, maxEntries: 2 });
    cache.set('a', { v: 1 }, 1_000);
    cache.set('b', { v: 2 }, 1_000, '"e1"');
    now = 1_500;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toMatchObject({ stale: true, etag: '"e1"' });
    cache.refresh('b', 1_000);
    expect(cache.get('b')?.stale).toBe(false);
    cache.set('c', 1, 1_000);
    cache.get('b');
    cache.set('d', 1, 1_000);
    expect(cache.get('c')).toBeUndefined();
    expect(cache.get('b')).toBeDefined();
    cache.set('never', 1, 0);
    expect(cache.get('never')).toBeUndefined();
  });

  it('holds to its byte cap', () => {
    const cache = new SearchCache({ maxBytes: 4_000 });
    for (let i = 0; i < 20; i++) cache.set(`k${i}`, 'x'.repeat(500), 60_000);
    expect(cache.stats().bytes).toBeLessThanOrEqual(4_000);
  });
});

describe('scores', () => {
  it('Wilson’s lower bound rewards a long record over a lucky one', () => {
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonLower(2, 2)).toBeLessThan(wilsonLower(90, 100));
    expect(wilsonLower(90, 100)).toBeGreaterThan(0.8);
  });

  it('Beta draws stay between 0 and 1 and follow the record', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const good = Array.from({ length: 200 }, () => betaSample(40, 2, random));
    const bad = Array.from({ length: 200 }, () => betaSample(2, 40, random));
    for (const x of [...good, ...bad]) expect(x >= 0 && x <= 1).toBe(true);
    expect(good.reduce((a, b) => a + b) / 200).toBeGreaterThan(0.85);
    expect(bad.reduce((a, b) => a + b) / 200).toBeLessThan(0.15);
  });
});

describe('the kind of question', () => {
  it('is decided by free rules', () => {
    expect(kindOf('doi 10.1038/nature14539 deep learning')).toBe('academic');
    expect(kindOf('meta-analysis of vitamin D studies')).toBe('academic');
    expect(kindOf('TypeError: undefined is not a function in vitest')).toBe('code');
    expect(kindOf('latest news on the election')).toBe('news');
    expect(kindOf('who was Ada Lovelace')).toBe('reference');
    expect(kindOf('best walking boots for wet weather')).toBe('general');
  });
});

describe('health is kept across a restart', () => {
  it('a 24-hour rest saved by one run of Core is read by the next', async () => {
    const store = new MemorySettings();
    let now = 0;
    const a = new EngineHealth({ settings: store, now: () => now });
    await a.load();
    a.rest('github', 'captcha', 86_400_000);
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.get(HEALTH_SETTING)).toBeDefined();
    const b = new EngineHealth({ settings: store, now: () => now });
    await b.load();
    expect(b.restOf('github')?.reason).toBe('captcha');
    now = 86_400_001;
    expect(b.restOf('github')).toBeUndefined();
  });
});

describe('settings', () => {
  it('SEARXNG_URL keeps working, wins, and is read-only', async () => {
    const s = new SearchSettingsStore(new MemorySettings(), 'http://searx.local:8080');
    await s.load();
    expect(s.searxng()).toEqual({ url: 'http://searx.local:8080', from_environment: true });
    await expect(s.put({ searxng_url: 'http://other:8080' })).rejects.toMatchObject({
      code: 'search.searxng_from_environment',
    });
    const free = new SearchSettingsStore(new MemorySettings());
    await free.put({ searxng_url: 'http://localhost:8888', contact: 'me@example.org', off: ['nominatim'] });
    expect(free.view()).toMatchObject({
      settings: { contact: 'me@example.org', off: ['nominatim'], show_queries: 'private' },
      searxng: { from_environment: false },
    });
    await expect(free.put({ proxy_url: 'https://proxy.example:3128' })).rejects.toMatchObject({
      code: 'search.bad_address',
    });
  });

  it('has no contact address by default (product decision 1)', async () => {
    const s = new SearchSettingsStore(new MemorySettings());
    expect((await s.get()).contact).toBeNull();
  });
});

describe('the routes', () => {
  const appWith = async () => {
    const t = await testLayer();
    const app = new Hono();
    app.onError((err, c) =>
      err instanceof AncileError
        ? c.json({ code: err.code }, err.status as 403)
        : c.json({ error: String(err) }, 500),
    );
    app.route('/', searchRoutes({ layer: t.layer, settings: t.settings }) as unknown as Hono);
    return { app, t };
  };

  it('POST /search/query answers in the contract’s shape', async () => {
    const { app } = await appWith();
    const res = await app.request('/search/query', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'attention', kind: 'academic' }),
    });
    expect(res.status).toBe(200);
    expect(WebSearchReply.safeParse(await res.json()).success).toBe(true);
  });

  it('POST /search/query/stream sends results, then the end, one JSON line each', async () => {
    const { app } = await appWith();
    const res = await app.request('/search/query/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'attention', kind: 'academic' }),
    });
    const lines = (await res.text())
      .trim()
      .split('\n')
      .map((l) => WebSearchFrame.parse(JSON.parse(l)));
    expect(lines[0]?.type).toBe('results');
    expect(lines.at(-1)?.type).toBe('done');
  });

  it('GET /search/engines lists every engine with its health and the User-Agent', async () => {
    const { app } = await appWith();
    const body = (await (await app.request('/search/engines')).json()) as {
      items: { id: string; state: string }[];
      user_agent: string;
    };
    expect(body.items.length).toBe(22);
    expect(body.items.find((e) => e.id === 'brave')?.state).toBe('no_key');
    expect(body.items.find((e) => e.id === 'searxng')?.state).toBe('no_address');
    expect(body.items.find((e) => e.id === 'wikipedia')?.state).toBe('ready');
    expect(body.user_agent).toMatch(/^NVXAncile\//);
  });

  it('GET /search/rotation answers in the contract’s shape, with free web search on by default', async () => {
    const { app } = await appWith();
    const res = await app.request('/search/rotation');
    expect(res.status).toBe(200);
    const view = WebRotationView.parse(await res.json());
    expect(view.free_web).toBe(true);
    expect(view.add.map((a) => a.engine)).toEqual(['tavily', 'searxng']);
  });

  it('PUT /search/settings is the paired browser’s alone', async () => {
    const { app } = await appWith();
    const res = await app.request('/search/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contact: 'x@example.org' }),
    });
    expect(res.status).toBe(403);
  });

  it('POST /search/outcome counts and answers nothing', async () => {
    const { app, t } = await appWith();
    const res = await app.request('/search/outcome', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: 'https://en.wikipedia.org/wiki/X',
        engines: ['wikipedia'],
        kind: 'reference',
        outcome: 'kept',
      }),
    });
    expect(res.status).toBe(204);
    // Counts decay with time, so a read a few milliseconds after the write is a hair under 1.
    expect(t.reliability.counts('engine:wikipedia', 'reference').kept).toBeCloseTo(1, 6);
  });
});
