/**
 * ------------------------------------------------------------------
 *  Title    |  The search rotation and free web search (WB3)
 *  Ref      |  docs/search.md (Free web search, The rotation) ·
 *           |  design note: provider auth audit
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  Free web search (DDGS, through the Knowledge service)
 *           |  with a fake Knowledge: results, skipped backends named,
 *           |  rest after a throttle or a robot check; engines asked
 *           |  in turn so none is leaned on; keyed engines first;
 *           |  the switch; the private notebook; and the three
 *           |  search-engine fixes from the provider audit (SearXNG
 *           |  JSON, Kagi v1, Marginalia's new API). Recorded replies
 *           |  only: nothing reaches the network.
 * ------------------------------------------------------------------
 */

import { AncileError, type DdgsReply, type DdgsRequestInput } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { ddgsViaKnowledge } from '../../src/search/ddgs-call';
import { type EngineCtx, EngineRested } from '../../src/search/engine';
import { ENGINES } from '../../src/search/engines';
import { ddgs as ddgsEngine } from '../../src/search/engines/ddgs';
import { parseKagi, searxng } from '../../src/search/engines/web';
import { plan, SearchRotation } from '../../src/search/rotation';
import { json, type Sent } from './recorded';
import { testLayer } from './support';

const ok = (query: string, n: number, skipped: DdgsReply['skipped'] = []): DdgsReply => ({
  state: 'ok',
  results: Array.from({ length: n }, (_, i) => ({
    url: `https://ddgs.example/${encodeURIComponent(query)}/${i}`,
    title: `Result ${i} for ${query}`,
    snippet: 'A snippet.',
    published: null,
    source: null,
  })),
  skipped,
  note: null,
  ms: 80,
});
const refused = (state: DdgsReply['state'], skipped: DdgsReply['skipped']): DdgsReply => ({
  state,
  results: [],
  skipped,
  note: null,
  ms: 80,
});
const bing = {
  backend: 'bing',
  reason: 'rate_limit',
  note: 'It asked us to slow down, so it was skipped.',
} as const;
const google = {
  backend: 'google',
  reason: 'bot_check',
  note: 'It showed a robot check, so it was skipped.',
} as const;

const three = (host: string, key = 'content') =>
  Array.from({ length: 3 }, (_, i) => ({
    url: `https://${host}/${i}`,
    title: `${host} ${i}`,
    [key]: 'text',
  }));

/** A clock the test moves, so "asked longest ago" and rests are exact. */
function clock(start = Date.parse('2026-11-26T10:00:00Z')) {
  let t = start;
  const tick = (ms = 10_000) => {
    t += ms;
  };
  return { now: () => t, tick };
}

describe('free web search (DDGS through the Knowledge service)', () => {
  it('answers a general question with no key, and names a backend it skipped', async () => {
    const asked: DdgsRequestInput[] = [];
    const t = await testLayer({
      settings: { proxy_url: undefined },
      extra: {
        ddgs: async (req) => {
          asked.push(req);
          return ok(req.query, 4, [bing]);
        },
      },
    });
    const r = await t.layer.query({ query: 'best hiking boots 2026' });
    expect(r.engines.map((e) => e.engine)).toEqual(['ddgs']);
    expect(r.engines[0]?.note).toBe('Bing asked us to slow down.');
    expect(r.steps.map((s) => s.step)).toEqual(['free']);
    expect(r.results).toHaveLength(4);
    expect(r.cost_usd).toBe(0);
    // Wikipedia and the niche engines were not asked: DDGS found enough.
    expect(t.net.sent).toHaveLength(0);
    expect(asked[0]).toMatchObject({ query: 'best hiking boots 2026', kind: 'general', proxy: null });
  });

  it('a news question asks for news', async () => {
    const asked: DdgsRequestInput[] = [];
    const t = await testLayer({
      extra: {
        ddgs: async (req) => {
          asked.push(req);
          return ok(req.query, 3);
        },
      },
    });
    await t.layer.query({ query: 'breaking news today', kind: 'news', fallback: false });
    expect(asked[0]?.kind).toBe('news');
  });

  it('every backend throttled: the engine rests 15 minutes, says why, and the next engine answers', async () => {
    const c = clock();
    let calls = 0;
    const t = await testLayer({
      now: c.now,
      settings: { searxng_url: 'http://searx.example:8080' },
      handler: (s) => (s.host === 'searx.example' ? json({ results: three('searx.example') }) : null),
      extra: {
        ddgs: async () => {
          calls += 1;
          return refused('throttled', [bing]);
        },
      },
    });
    const r = await t.layer.query({ query: 'alpha question' });
    const run = r.engines.find((e) => e.engine === 'ddgs');
    expect(run?.state).toBe('failed');
    expect(run?.note).toContain('Free web search was asked to slow down');
    expect(run?.note).toContain('Bing asked us to slow down.');
    expect(r.engines.find((e) => e.engine === 'searxng')?.state).toBe('answered');
    expect(t.health.restOf('ddgs')).toMatchObject({ reason: 'rate' });
    expect((t.health.restOf('ddgs')?.until ?? 0) - c.now()).toBe(15 * 60_000);
    // While it rests it is not asked at all; after 15 minutes the next query is its probe.
    c.tick();
    const again = await t.layer.query({ query: 'bravo question' });
    expect(calls).toBe(1);
    expect(again.engines.find((e) => e.engine === 'ddgs')?.state).toBe('rested');
    c.tick(15 * 60_000);
    await t.layer.query({ query: 'charlie question' });
    expect(calls).toBe(2);
  });

  it('a robot check is never solved: the engine rests 30 minutes and the others answer', async () => {
    const c = clock();
    const t = await testLayer({
      now: c.now,
      settings: { searxng_url: 'http://searx.example:8080' },
      handler: (s) => (s.host === 'searx.example' ? json({ results: three('searx.example') }) : null),
      extra: { ddgs: async () => refused('blocked', [google]) },
    });
    const r = await t.layer.query({ query: 'alpha question' });
    expect(r.engines.find((e) => e.engine === 'ddgs')?.note).toContain('never solved or got round');
    expect(t.health.restOf('ddgs')?.reason).toBe('captcha');
    expect((t.health.restOf('ddgs')?.until ?? 0) - c.now()).toBe(30 * 60_000);
    expect(r.results.length).toBeGreaterThan(0);
  });

  it('the Free web search switch turns it off, and a private notebook never sends the query', async () => {
    let calls = 0;
    const extra = {
      ddgs: async (req: DdgsRequestInput) => {
        calls += 1;
        return ok(req.query, 3);
      },
    };
    const off = await testLayer({ settings: { free_web: false }, extra });
    const r = await off.layer.query({ query: 'anything at all', kind: 'general' });
    expect(calls).toBe(0);
    expect(r.engines.map((e) => e.engine)).not.toContain('ddgs');
    expect((await off.layer.engineList()).find((e) => e.id === 'ddgs')).toMatchObject({
      enabled: false,
      state: 'off',
    });
    const priv = await testLayer({ privacy: { private: true, allowed: false }, extra });
    expect((await priv.layer.query({ query: 'anything at all' })).state).toBe('private');
    expect(calls).toBe(0);
  });

  it('shown before it leaves: the query and DDGS are named, and nothing is sent until you say so', async () => {
    let calls = 0;
    const t = await testLayer({
      settings: { show_queries: 'always' },
      extra: {
        ddgs: async (req) => {
          calls += 1;
          return ok(req.query, 3);
        },
      },
    });
    const r = await t.layer.query({ query: 'a sensitive question' });
    expect(r.state).toBe('needs_confirm');
    expect(r.outgoing?.engines).toContain('ddgs');
    expect(calls).toBe(0);
    const yes = await t.layer.query({
      query: 'a sensitive question',
      confirm_token: r.outgoing?.token ?? '',
    });
    expect(yes.state).toBe('ok');
    expect(calls).toBe(1);
  });

  it('streams the merged list as each engine in turn answers, and stops once there is enough', async () => {
    const seen: number[] = [];
    const t = await testLayer({
      settings: { searxng_url: 'http://searx.example:8080' },
      handler: (s) => (s.host === 'searx.example' ? json({ results: three('searx.example') }) : null),
      extra: { ddgs: async (req) => ok(req.query, 1) },
    });
    const r = await t.layer.query(
      { query: 'streamed question' },
      { onResults: (x) => seen.push(x.results.length) },
    );
    expect(seen).toEqual([1, 4]);
    expect(r.engines.map((e) => e.engine)).toEqual(['ddgs', 'searxng']);
    expect(r.results).toHaveLength(4);
  });

  it('without the Knowledge service wired it is off, not an error', async () => {
    const t = await testLayer();
    const info = (await t.layer.engineList()).find((e) => e.id === 'ddgs');
    expect(info?.state).toBe('off');
  });
});

describe('the rotation', () => {
  it('free engines are taken in turn: none is asked twice while another has not been asked', async () => {
    const c = clock();
    const t = await testLayer({
      now: c.now,
      keys: { marginalia: 'marginalia-key-12345' },
      settings: { searxng_url: 'http://searx.example:8080' },
      handler: (s: Sent) =>
        s.host === 'searx.example'
          ? json({ results: three('searx.example') })
          : s.host === 'api2.marginalia-search.com'
            ? json({ results: three('marginalia.example', 'description') })
            : null,
      extra: { ddgs: async (req) => ok(req.query, 3) },
    });
    const order: string[] = [];
    for (const q of ['one', 'two', 'three', 'four', 'five', 'six']) {
      const r = await t.layer.query({ query: `${q} question` });
      expect(r.engines).toHaveLength(1);
      order.push(r.engines[0]?.engine ?? '');
      c.tick();
    }
    expect(order).toEqual(['ddgs', 'searxng', 'marginalia', 'ddgs', 'searxng', 'marginalia']);
    const view = await t.layer.rotationView();
    expect(view.last).toMatchObject({ engine: 'marginalia', kind: 'general' });
    expect(view.entries.filter((e) => e.lane === 'free').map((e) => [e.engine, e.answered])).toEqual([
      ['ddgs', 2],
      ['searxng', 2],
      ['marginalia', 2],
    ]);
  });

  it('an engine past 80% of its allowance goes after the others in its lane', () => {
    const rot = new SearchRotation({ now: () => 1_000 });
    const lanes = plan(
      'general',
      [
        { e: ENGINES.ddgs, key: undefined, used: 0.9 },
        { e: ENGINES.searxng, key: undefined, used: 0 },
      ],
      rot,
    );
    expect(lanes.free.map((c) => c.e.id)).toEqual(['searxng', 'ddgs']);
    // And one asked longer ago goes before one asked just now.
    rot.asked('searxng');
    const fresh = plan(
      'general',
      [
        { e: ENGINES.ddgs, key: undefined, used: 0 },
        { e: ENGINES.searxng, key: undefined, used: 0 },
      ],
      rot,
    );
    expect(fresh.free.map((c) => c.e.id)).toEqual(['ddgs', 'searxng']);
  });

  it('good engines first: a key you added is asked before free search, and free search is spared', async () => {
    let calls = 0;
    const t = await testLayer({
      keys: { brave: 'brave-key-1234567' },
      handler: (s) =>
        s.host === 'api.search.brave.com'
          ? json({ web: { results: three('brave.example', 'description') } })
          : null,
      extra: {
        ddgs: async (req) => {
          calls += 1;
          return ok(req.query, 3);
        },
      },
    });
    const r = await t.layer.query({ query: 'general question one' });
    expect(r.engines.map((e) => e.engine)).toEqual(['brave']);
    expect(r.steps.map((s) => s.step)).toEqual(['quality']);
    expect(calls).toBe(0);
    // "Stop after the free engines" leaves keyed engines alone.
    const free = await t.layer.query({ query: 'general question two', fallback: false });
    expect(free.engines.map((e) => e.engine)).toEqual(['ddgs']);
    expect(calls).toBe(1);
  });

  it('keyed engines with a free allowance are used in turn, and counted', async () => {
    const c = clock();
    const t = await testLayer({
      now: c.now,
      keys: { brave: 'brave-key-1234567', tavily: 'tavily-key-123456' },
      handler: (s) =>
        s.host === 'api.search.brave.com'
          ? json({ web: { results: three('brave.example', 'description') } })
          : s.host === 'api.tavily.com'
            ? json({ results: three('tavily.example') })
            : null,
    });
    const order: string[] = [];
    for (const q of ['one', 'two', 'three', 'four']) {
      order.push((await t.layer.query({ query: `${q} question` })).engines[0]?.engine ?? '');
      c.tick();
    }
    expect(order).toEqual(['brave', 'tavily', 'brave', 'tavily']);
    const info = await t.layer.engineList();
    expect(info.find((e) => e.id === 'tavily')?.quota).toMatchObject({
      period: 'month',
      used: 2,
      limit: 1000,
    });
    const view = await t.layer.rotationView();
    expect(view.add.find((a) => a.engine === 'tavily')?.done).toBe(true);
    expect(view.add.find((a) => a.engine === 'searxng')?.done).toBe(false);
  });

  it('the rotation view lists the order the next question asks, and what can be added', async () => {
    const t = await testLayer({ extra: { ddgs: async (req) => ok(req.query, 3) } });
    const view = await t.layer.rotationView();
    expect(view.free_web).toBe(true);
    expect(view.last).toBeNull();
    // Free web search first, Wikipedia kept for last; SearXNG and Marginalia wait for an address and a key.
    expect(view.entries.map((e) => [e.engine, e.lane, e.position])).toEqual([
      ['ddgs', 'free', 1],
      ['wikipedia', 'niche', 2],
      ['marginalia', 'free', null],
      ['searxng', 'free', null],
    ]);
    expect(view.add.map((a) => [a.engine, a.done])).toEqual([
      ['tavily', false],
      ['searxng', false],
    ]);
  });
});

describe('search-engine fixes from the provider audit', () => {
  const ctx = (o: Partial<EngineCtx> = {}): EngineCtx => ({
    query: 'everest',
    kind: 'general',
    max: 5,
    contact: null,
    ...o,
  });

  it('SearXNG with JSON off (403, or a web page) is a clear AncileError that rests it with the fix in words', async () => {
    const html = await searxng
      .search(ctx({ baseUrl: 'http://searx.example:8080' }), async () => ({
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        text: '<!doctype html><html><body>SearXNG</body></html>',
      }))
      .catch((e: unknown) => e);
    expect(html).toBeInstanceOf(EngineRested);
    expect(html).toBeInstanceOf(AncileError);
    expect(html).toMatchObject({ code: 'search.searxng_json_off', reason: 'parse' });
    expect((html as AncileError).hint).toContain('formats');

    const t = await testLayer({
      settings: { searxng_url: 'http://searx.example:8080' },
      handler: (s) => (s.host === 'searx.example' ? new Response('Forbidden', { status: 403 }) : null),
    });
    const r = await t.layer.query({ query: 'everest', engines: ['searxng'], fallback: false });
    const run = r.engines.find((e) => e.engine === 'searxng');
    expect(run?.state).toBe('failed');
    expect(run?.note).toContain('does not allow JSON replies');
    expect(run?.note).not.toContain('refused the key');
    expect(t.health.restOf('searxng')?.reason).toBe('parse');
  });

  it('Kagi: v1 with Bearer first, v0 with Bot only when v1 does not answer, never past a rate limit', async () => {
    const t = await testLayer({
      keys: { kagi: 'kagi-key-123456' },
      handler: (s) =>
        s.url.includes('/api/v1/')
          ? json({ data: [{ url: 'https://kagi.example/v1', title: 'V1', snippet: 'From v1.' }] })
          : null,
    });
    const r = await t.layer.query({ query: 'everest', engines: ['kagi'], fallback: false });
    const first = t.net.sent[0];
    expect(first?.url).toBe('https://kagi.com/api/v1/search');
    expect(first?.headers.authorization).toBe('Bearer kagi-key-123456');
    expect(JSON.parse(first?.body ?? '{}')).toEqual({ query: 'everest' });
    expect(r.results[0]?.url).toBe('https://kagi.example/v1');
    expect(t.net.sent).toHaveLength(1);

    const old = await testLayer({
      keys: { kagi: 'kagi-key-123456' },
      handler: (s) => (s.url.includes('/api/v1/') ? new Response('gone', { status: 404 }) : null),
    });
    const r0 = await old.layer.query({ query: 'everest', engines: ['kagi'], fallback: false });
    expect(old.net.sent.map((s) => s.url.split('?')[0])).toEqual([
      'https://kagi.com/api/v1/search',
      'https://kagi.com/api/v0/search',
    ]);
    expect(old.net.sent[1]?.headers.authorization).toBe('Bot kagi-key-123456');
    expect(r0.results).toHaveLength(1);

    const slow = await testLayer({
      keys: { kagi: 'kagi-key-123456' },
      handler: (s) =>
        s.url.includes('/api/v1/')
          ? new Response('slow', { status: 429, headers: { 'retry-after': '90' } })
          : null,
    });
    await slow.layer.query({ query: 'everest', engines: ['kagi'], fallback: false });
    expect(slow.net.sent).toHaveLength(1);
    expect(slow.health.restOf('kagi')?.reason).toBe('rate');
  });

  it('Kagi v1 is read tolerantly, and every result still needs a link', () => {
    const reply = (body: unknown) => ({ status: 200, headers: new Headers(), text: JSON.stringify(body) });
    expect(
      parseKagi(
        reply({ results: [{ url: 'https://a.example', title: 'A', content: 'c' }, { title: 'no link' }] }),
        5,
      ).results,
    ).toHaveLength(1);
    // v0's related-searches block (t: 1) is not a result.
    expect(
      parseKagi(
        reply({
          data: [
            { t: 1, list: ['x'] },
            { t: 0, url: 'https://b.example', title: 'B' },
          ],
        }),
        5,
      ).results,
    ).toHaveLength(1);
    expect(() => parseKagi(reply({ unexpected: true }), 5)).toThrow();
  });

  it('Marginalia: the new API with the key in a header, the old address only when it does not answer', async () => {
    const t = await testLayer({
      keys: { marginalia: 'my-own-marginalia-key' },
      handler: (s) =>
        s.host === 'api2.marginalia-search.com'
          ? json({ results: [{ url: 'https://smallweb.example/page', title: 'Small', description: 'd' }] })
          : null,
    });
    await t.layer.query({ query: 'small web', engines: ['marginalia'], fallback: false });
    expect(t.net.sent).toHaveLength(1);
    expect(t.net.sent[0]?.host).toBe('api2.marginalia-search.com');
    expect(t.net.sent[0]?.headers['api-key']).toBe('my-own-marginalia-key');
    expect(t.net.sent[0]?.url).not.toContain('my-own-marginalia-key');

    const old = await testLayer({
      keys: { marginalia: 'my-own-marginalia-key' },
      handler: (s) => (s.host === 'api2.marginalia-search.com' ? new Response('no', { status: 404 }) : null),
    });
    const r = await old.layer.query({ query: 'small web', engines: ['marginalia'], fallback: false });
    expect(old.net.sent.map((s) => s.host)).toEqual(['api2.marginalia-search.com', 'api.marginalia.nu']);
    expect(r.results).toHaveLength(1);
  });
});

describe('the call to Knowledge', () => {
  const body = { query: 'everest', kind: 'general', max_results: 5 } as const;

  it('posts the checked request to /websearch and checks the reply against the contract', async () => {
    const posts: { path: string; body: unknown }[] = [];
    const call = ddgsViaKnowledge({
      post: async <T>(path: string, b?: unknown) => {
        posts.push({ path, body: b });
        return ok('everest', 2) as T;
      },
    });
    const r = await call(body, new AbortController().signal);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.path).toBe('/websearch');
    expect(posts[0]?.body).toMatchObject({ query: 'everest', kind: 'general', proxy: null, timeout_s: 4 });
    expect(r.results).toHaveLength(2);
    // A reply that is not the contract's shape is refused, not trusted.
    const bad = ddgsViaKnowledge({ post: async <T>() => ({ results: 'nope' }) as T });
    await expect(bad(body, new AbortController().signal)).rejects.toThrow();
  });

  it('tries once more only when the service itself did not answer', async () => {
    let calls = 0;
    const flaky = ddgsViaKnowledge({
      post: async <T>() => {
        calls += 1;
        if (calls === 1)
          throw new AncileError({
            code: 'knowledge.unavailable',
            title: 'The knowledge service is not answering',
            hint: 'It starts with NVX Ancile.',
            status: 503,
            retryable: true,
            errorClass: 'transient',
          });
        return ok('everest', 1) as T;
      },
    });
    expect((await flaky(body, new AbortController().signal)).state).toBe('ok');
    expect(calls).toBe(2);
    let other = 0;
    const refused = ddgsViaKnowledge({
      post: async <T>(): Promise<T> => {
        other += 1;
        throw new AncileError({ code: 'request.invalid', title: 'No', hint: 'No.', status: 422 });
      },
    });
    await expect(refused(body, new AbortController().signal)).rejects.toMatchObject({
      code: 'request.invalid',
    });
    expect(other).toBe(1);
  });
});

describe('the DDGS adapter', () => {
  const ctx = (reply: DdgsReply, kind: EngineCtx['kind'] = 'general'): EngineCtx => ({
    query: 'everest',
    kind,
    max: 5,
    contact: null,
    ddgs: async () => reply,
  });
  const send = async () => {
    throw new Error('DDGS does not use the web from Core');
  };

  it('reads results, keeps the date for news, and carries the skipped backends as notes', async () => {
    const reply = {
      ...ok('everest', 1, [bing, google]),
      results: [
        { url: 'https://news.example/a', title: 'A', snippet: 'a', published: '2026-11-25', source: 'Daily' },
        { url: 'ftp://nope', title: 'B', snippet: 'b', published: null, source: null },
      ],
    };
    const parsed = await ddgsEngine.search(ctx(reply, 'news'), send);
    expect(parsed.results).toEqual([
      expect.objectContaining({ url: 'https://news.example/a', type: 'news', published: '2026-11-25' }),
    ]);
    expect(parsed.notes).toEqual([
      'Bing asked us to slow down.',
      'Google showed a robot check, which is never solved.',
    ]);
  });

  it('throttled and blocked rest the engine with a code and a hint; unavailable is a plain miss', async () => {
    await expect(ddgsEngine.search(ctx(refused('throttled', [bing])), send)).rejects.toMatchObject({
      code: 'search.ddgs_throttled',
      reason: 'rate',
      ms: 15 * 60_000,
    });
    await expect(ddgsEngine.search(ctx(refused('blocked', [google])), send)).rejects.toMatchObject({
      code: 'search.ddgs_blocked',
      reason: 'captcha',
      ms: 30 * 60_000,
    });
    await expect(ddgsEngine.search(ctx(refused('unavailable', [])), send)).rejects.not.toBeInstanceOf(
      EngineRested,
    );
    await expect(
      ddgsEngine.search({ query: 'x', kind: 'general', max: 3, contact: null }, send),
    ).rejects.toMatchObject({
      code: 'search.ddgs_unavailable',
    });
  });

  it('is free, needs no key, and holds itself to a daily courtesy allowance', () => {
    expect(ddgsEngine).toMatchObject({ tier: 'free', key: 'none', quota: { day: 500 } });
  });
});
