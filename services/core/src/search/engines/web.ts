/**
 * ------------------------------------------------------------------
 *  Title    |  General-web engines: your SearXNG, Marginalia, and the
 *           |  keys you bring (Brave, Mojeek, Kagi, the Guardian, Exa,
 *           |  Tavily, Parallel)
 *  Ref      |  WB2 §2 and §6 · docs/search.md (Engines, Free first)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The general web, which keyless APIs serve poorly: the
 *           |  person's own SearXNG first, then engines that run on a
 *           |  key the person added, free ones before paid ones.
 *  How      |  Each is one request. A key goes in the header the API
 *           |  documents (in the address only where that is the only
 *           |  way: Mojeek, the Guardian, Marginalia), and every error
 *           |  the layer raises is scrubbed of it.
 *  Note     |  Request and reply shapes and figures from each API's
 *           |  own documentation (research note, 26 Oct 2026; Parallel
 *           |  re-read 7 Nov 2026 at docs.parallel.ai: /v1/search with
 *           |  an x-api-key, no keyless use documented, so it takes a
 *           |  key here). Brave's results may not be stored without a
 *           |  storage plan, so they are never cached; Mojeek's for an
 *           |  hour. Allowances are held conservatively, and an engine
 *           |  rests at 90% of one, so a free tier is never overrun.
 *           |  Never: DuckDuckGo's pages, Google's or Bing's pages,
 *           |  scraping resellers, Reddit scraping, solving a CAPTCHA.
 * ------------------------------------------------------------------
 */

import {
  type Engine,
  type EngineReply,
  EngineRested,
  HOUR,
  httpUrl,
  isoDate,
  json,
  list,
  obj,
  oneRequest,
  type Parsed,
  plain,
  qs,
  RateLimited,
  type RawResult,
  ShapeError,
  Throttled,
} from '../engine';

/**
 * SearXNG's default settings.yml lists only `html` under `search.formats`, so `?format=json` is refused (403)
 * or answered with a web page (provider-auth audit, 25 Nov 2026, finding 5). Said plainly, with the fix.
 */
export function searxngJsonOff(): EngineRested {
  return new EngineRested('parse', 30 * 60_000, {
    code: 'search.searxng_json_off',
    title: 'Your SearXNG does not allow JSON replies',
    hint: 'In its settings.yml, add "- json" under "search:" then "formats:", and restart it. NVX Ancile asks again in 30 minutes.',
    status: 403,
  });
}

/** True when a reply is a web page, not JSON. */
const looksLikeHtml = (r: EngineReply) => /^\s*<(!doctype|html|head|body)/i.test(r.text);

/** A failure that is the engine's own refusal or breakage (not our rate, not a rate limit): worth the older API. */
const canFallBack = (err: unknown) => !(err instanceof Throttled || err instanceof RateLimited);

/** SearXNG's JSON: results with a link and text, its answers and its infoboxes. */
export function parseSearxng(body: unknown): {
  results: RawResult[];
  answers: { text: string; url: string | null }[];
} {
  const o = obj(body);
  const results = list('searxng', o.results, 'results').flatMap((x) => {
    const r = obj(x);
    const url = httpUrl(r.url);
    if (!url) return [];
    return [
      {
        url,
        title: plain(r.title, 300),
        snippet: plain(r.content),
        type: 'page' as const,
        published: isoDate(r.publishedDate),
      },
    ];
  });
  const answers = (Array.isArray(o.answers) ? o.answers : []).flatMap((a) => {
    const text = typeof a === 'string' ? plain(a) : plain(obj(a).answer);
    return text ? [{ text, url: httpUrl(obj(a).url) }] : [];
  });
  return { results, answers };
}

export const searxng: Engine = {
  id: 'searxng',
  name: 'Your SearXNG',
  kinds: ['general', 'news', 'reference', 'code', 'academic'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 300, concurrency: 2 },
  terms: 'Your own instance, under your terms. Its JSON output must be on (search: formats: - json).',
  termsUrl: 'https://docs.searxng.org/dev/search_api.html',
  cacheTtlMs: HOUR,
  weight: 1,
  onRefused: (status) => (status === 403 ? searxngJsonOff() : undefined),
  search: oneRequest(
    (c) => {
      if (!c.baseUrl) throw new ShapeError('searxng', 'no address is set');
      const url = new URL('search', c.baseUrl.endsWith('/') ? c.baseUrl : `${c.baseUrl}/`);
      url.search = qs({ q: c.query, format: 'json', safesearch: 1 });
      return { url: url.toString(), headers: { accept: 'application/json' } };
    },
    (r) => {
      if (looksLikeHtml(r)) throw searxngJsonOff();
      const { results, answers } = parseSearxng(json('searxng', r));
      return {
        results,
        answers: answers
          .slice(0, 1)
          .map((a) => ({ kind: 'answer' as const, title: 'Answer', text: a.text, url: a.url, facts: [] })),
      };
    },
  ),
};

export const marginalia: Engine = {
  id: 'marginalia',
  name: 'Marginalia',
  kinds: ['general'],
  tier: 'free',
  key: 'required',
  nonCommercial: true,
  rate: { minIntervalMs: 2_000, concurrency: 1 },
  terms: 'A free key by email; results under CC-BY-NC-SA 4.0, so only ever your own key.',
  termsUrl: 'https://about.marginalia-search.com/article/api/',
  cacheTtlMs: HOUR,
  weight: 0.8,
  // The new API (api2.marginalia-search.com, the key in an `API-Key` header: provider-auth audit, 25 Nov 2026,
  // finding 6). The old one (the key in the address) keeps working, so it answers when the new one does not.
  // TODO(phase-5): drop the old address once a live key has confirmed the new path and Marginalia retires it.
  async search(c, send) {
    const parse = (r: EngineReply): Parsed => ({
      results: list('marginalia', obj(json('marginalia', r)).results, 'results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        return url
          ? [{ url, title: plain(o.title, 300), snippet: plain(o.description), type: 'page' as const }]
          : [];
      }),
    });
    try {
      return parse(
        await send({
          url: `https://api2.marginalia-search.com/search?${qs({ query: c.query, count: Math.min(c.max, 10) })}`,
          headers: { accept: 'application/json', 'api-key': c.key ?? '' },
        }),
      );
    } catch (err) {
      if (!canFallBack(err)) throw err;
      return parse(
        await send({
          url: `https://api.marginalia.nu/${encodeURIComponent(c.key ?? '')}/search/${encodeURIComponent(c.query)}?${qs({ count: Math.min(c.max, 10) })}`,
        }),
      );
    }
  },
};

export const brave: Engine = {
  id: 'brave',
  name: 'Brave Search',
  kinds: ['general', 'news'],
  tier: 'free_tier',
  key: 'required',
  rate: { minIntervalMs: 1_100, concurrency: 1 },
  // A $5 monthly credit, about 1,000 queries (S); held to that, resting at 90%.
  quota: { month: 1_000 },
  costPerQueryUsd: 0.005,
  terms: 'Your key; results may not be stored without a storage plan, so they are never cached.',
  termsUrl: 'https://api-dashboard.search.brave.com/terms-of-service',
  cacheTtlMs: 0,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://api.search.brave.com/res/v1/web/search?${qs({ q: c.query, count: Math.min(c.max, 20) })}`,
      headers: { accept: 'application/json', 'x-subscription-token': c.key ?? '' },
    }),
    (r) => ({
      results: list('brave', obj(obj(json('brave', r)).web).results ?? [], 'web results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        return url
          ? [
              {
                url,
                title: plain(o.title, 300),
                snippet: plain(o.description),
                type: 'page' as const,
                published: isoDate(o.page_age),
              },
            ]
          : [];
      }),
    }),
  ),
};

export const mojeek: Engine = {
  id: 'mojeek',
  name: 'Mojeek',
  kinds: ['general'],
  tier: 'paid',
  key: 'required',
  rate: { minIntervalMs: 1_000, concurrency: 1 },
  costPerQueryUsd: null,
  terms: 'Your key, pay as you go; results kept at most an hour.',
  termsUrl: 'https://www.mojeek.com/services/search/web-search-api/',
  cacheTtlMs: HOUR,
  weight: 0.9,
  search: oneRequest(
    (c) => ({
      url: `https://api.mojeek.com/search?${qs({ q: c.query, api_key: c.key, fmt: 'json', t: Math.min(c.max, 20) })}`,
    }),
    (r) => ({
      results: list('mojeek', obj(obj(json('mojeek', r)).response).results ?? [], 'results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        return url
          ? [{ url, title: plain(o.title, 300), snippet: plain(o.desc), type: 'page' as const }]
          : [];
      }),
    }),
  ),
};

export const kagi: Engine = {
  id: 'kagi',
  name: 'Kagi',
  kinds: ['general', 'news'],
  tier: 'paid',
  key: 'required',
  rate: { minIntervalMs: 1_000, concurrency: 1 },
  // About $12 per 1,000 queries (S, U).
  costPerQueryUsd: 0.012,
  terms: 'Your key, billed per query by Kagi.',
  termsUrl: 'https://help.kagi.com/kagi/api/search.html',
  cacheTtlMs: HOUR,
  weight: 1.05,
  // v1 (POST /api/v1/search, `Authorization: Bearer`, a JSON body with `query`) is the current API; v0 is
  // "deprecated" with no sunset date (provider-auth audit, 25 Nov 2026, finding 4). v1 first; v0 answers when
  // v1 does not. The audit could not see v1's reply shape, so it is read tolerantly (a `data` or `results`
  // list of results with a link) and every result must have a link: nothing is made up.
  // TODO(phase-5): pin v1's reply shape from a live key, then drop v0 once Kagi gives a sunset date.
  async search(c, send) {
    const v1 = async () =>
      parseKagi(
        await send({
          url: 'https://kagi.com/api/v1/search',
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${c.key ?? ''}`,
          },
          body: JSON.stringify({ query: c.query }),
        }),
        c.max,
      );
    try {
      return await v1();
    } catch (err) {
      if (!canFallBack(err) || err instanceof EngineRested) throw err;
      return parseKagi(
        await send({
          url: `https://kagi.com/api/v0/search?${qs({ q: c.query, limit: Math.min(c.max, 20) })}`,
          headers: { authorization: `Bot ${c.key ?? ''}` },
        }),
        c.max,
      );
    }
  },
};

/** Kagi's reply (v1 or v0): results with a link. v0 marks a plain result `t: 0`; a related-searches block is skipped. */
export function parseKagi(r: EngineReply, max: number): Parsed {
  const o = obj(json('kagi', r));
  const items = Array.isArray(o.data) ? o.data : list('kagi', o.results, 'results');
  return {
    results: items.slice(0, Math.max(max, 20)).flatMap((x) => {
      const it = obj(x);
      if (typeof it.t === 'number' && it.t !== 0) return [];
      const url = httpUrl(it.url);
      return url
        ? [
            {
              url,
              title: plain(it.title, 300),
              snippet: plain(it.snippet ?? it.content ?? it.description),
              type: 'page' as const,
              published: isoDate(it.published ?? it.published_date ?? it.date),
            },
          ]
        : [];
    }),
  };
}

export const guardian: Engine = {
  id: 'guardian',
  name: 'The Guardian',
  kinds: ['news'],
  tier: 'free',
  key: 'required',
  nonCommercial: true,
  rate: { minIntervalMs: 1_000, concurrency: 1 },
  // About 5,000 calls a day on a developer key (S).
  quota: { day: 5_000 },
  terms: 'A free developer key for non-commercial use, so only ever your own key.',
  termsUrl: 'https://open-platform.theguardian.com/access/',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://content.guardianapis.com/search?${qs({
        q: c.query,
        'page-size': Math.min(c.max, 10),
        'order-by': 'relevance',
        'show-fields': 'trailText,byline',
        'api-key': c.key,
      })}`,
    }),
    (r) => ({
      results: list('guardian', obj(obj(json('guardian', r)).response).results, 'results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.webUrl);
        if (!url) return [];
        const f = obj(o.fields);
        return [
          {
            url,
            title: plain(o.webTitle, 300),
            snippet: plain(f.trailText),
            type: 'news' as const,
            published: isoDate(o.webPublicationDate),
            authors: [plain(f.byline, 120)].filter(Boolean),
          },
        ];
      }),
    }),
  ),
};

export const exa: Engine = {
  id: 'exa',
  name: 'Exa',
  kinds: ['general', 'news', 'academic', 'code'],
  tier: 'free_tier',
  key: 'required',
  rate: { minIntervalMs: 500, concurrency: 1 },
  // A $10 monthly credit (about 2,500 Lite searches, S); held to 1,000 so the credit is never overrun.
  quota: { month: 1_000 },
  costPerQueryUsd: 0.005,
  terms: 'Your key; a monthly credit, then billed by Exa.',
  termsUrl: 'https://exa.ai/pricing',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: 'https://api.exa.ai/search',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': c.key ?? '' },
      body: JSON.stringify({
        query: c.query,
        numResults: Math.min(c.max, 10),
        type: 'auto',
        contents: { text: { maxCharacters: 600 } },
      }),
    }),
    (r) => ({
      results: list('exa', obj(json('exa', r)).results, 'results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        return url
          ? [
              {
                url,
                title: plain(o.title, 300),
                snippet: plain(o.text),
                type: 'page' as const,
                published: isoDate(o.publishedDate),
                authors: [plain(o.author, 120)].filter(Boolean),
              },
            ]
          : [];
      }),
    }),
  ),
};

export const tavily: Engine = {
  id: 'tavily',
  name: 'Tavily',
  kinds: ['general', 'news'],
  tier: 'free_tier',
  key: 'required',
  rate: { minIntervalMs: 500, concurrency: 1 },
  // 1,000 credits a month; a basic search is one credit.
  quota: { month: 1_000 },
  costPerQueryUsd: 0.008,
  terms: 'Your key; 1,000 free credits a month, then billed by Tavily.',
  termsUrl: 'https://www.tavily.com/pricing',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: 'https://api.tavily.com/search',
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${c.key ?? ''}` },
      body: JSON.stringify({ query: c.query, max_results: Math.min(c.max, 10), search_depth: 'basic' }),
    }),
    (r) => ({
      results: list('tavily', obj(json('tavily', r)).results, 'results').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        return url
          ? [
              {
                url,
                title: plain(o.title, 300),
                snippet: plain(o.content),
                type: 'page' as const,
                published: isoDate(o.published_date),
              },
            ]
          : [];
      }),
    }),
  ),
};

export const parallel: Engine = {
  id: 'parallel',
  name: 'Parallel',
  kinds: ['general', 'news'],
  tier: 'free_tier',
  key: 'required',
  rate: { minIntervalMs: 500, concurrency: 1 },
  // The free allowance is not confirmed (U); held to 1,000 a month.
  quota: { month: 1_000 },
  costPerQueryUsd: 0.005,
  terms: 'Your key; a free allowance, then billed by Parallel.',
  termsUrl: 'https://parallel.ai/pricing',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: 'https://api.parallel.ai/v1/search',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': c.key ?? '' },
      body: JSON.stringify({ objective: c.query, search_queries: [c.query], mode: 'fast' }),
    }),
    (r, c) => ({
      results: list('parallel', obj(json('parallel', r)).results, 'results')
        .slice(0, c.max)
        .flatMap((x) => {
          const o = obj(x);
          const url = httpUrl(o.url);
          const excerpts = Array.isArray(o.excerpts) ? o.excerpts : [];
          return url
            ? [
                {
                  url,
                  title: plain(o.title, 300),
                  snippet: plain(excerpts.join(' ')),
                  type: 'page' as const,
                  published: isoDate(o.publish_date),
                },
              ]
            : [];
        }),
    }),
  ),
};
