/**
 * ------------------------------------------------------------------
 *  Title    |  Code engines: GitHub, Stack Exchange, Hacker News
 *  Ref      |  WB2 §2 · docs/search.md (Engines)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Repositories, programming questions and answers, and
 *           |  technical discussion, through each one's official API.
 *  How      |  GitHub uses the person's repositories token when it is
 *           |  set (more searches a minute) and works without it.
 *           |  Stack Exchange's free key raises its day; a `backoff`
 *           |  in a reply is obeyed to the second.
 *  Note     |  GitHub (https://docs.github.com/en/rest/search/search):
 *           |  10 searches a minute without a token, 30 with one; we
 *           |  hold to 9 and 28. Stack Exchange: 300 requests a day
 *           |  per address without a key, 10,000 with one; content is
 *           |  CC BY-SA, so a result keeps its link and author. Hacker
 *           |  News through Algolia: 10,000 an hour per address (S).
 * ------------------------------------------------------------------
 */

import { type Engine, HOUR, httpUrl, isoDate, json, list, obj, oneRequest, plain, qs } from '../engine';

export const github: Engine = {
  id: 'github',
  name: 'GitHub',
  kinds: ['code'],
  tier: 'free',
  key: 'optional',
  rate: { minIntervalMs: 6_700, concurrency: 1, withKeyMs: 2_150 },
  terms: 'The REST API under GitHub’s terms; a token raises the search limit.',
  termsUrl: 'https://docs.github.com/en/rest/search/search',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://api.github.com/search/repositories?${qs({ q: c.query, per_page: Math.min(c.max, 10) })}`,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(c.key && { authorization: `Bearer ${c.key}` }),
      },
    }),
    (r) => ({
      results: list('github', obj(json('github', r)).items, 'items').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.html_url);
        if (!url) return [];
        const stars = typeof o.stargazers_count === 'number' ? `${o.stargazers_count} stars` : '';
        return [
          {
            url,
            title: plain(o.full_name, 200),
            snippet: [plain(o.description), stars].filter(Boolean).join(' · '),
            type: 'repo' as const,
            published: isoDate(o.updated_at),
            authors: [plain(obj(o.owner).login, 80)].filter(Boolean),
          },
        ];
      }),
    }),
  ),
};

export const stackexchange: Engine = {
  id: 'stackexchange',
  name: 'Stack Overflow',
  kinds: ['code'],
  tier: 'free',
  key: 'optional',
  rate: { minIntervalMs: 500, concurrency: 1 },
  quota: { day: 300, dayWithKey: 10_000 },
  terms: 'Content under CC BY-SA: link the question and name its author. Obey backoff.',
  termsUrl: 'https://api.stackexchange.com/docs/throttle',
  cacheTtlMs: HOUR,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://api.stackexchange.com/2.3/search/advanced?${qs({
        order: 'desc',
        sort: 'relevance',
        q: c.query,
        site: 'stackoverflow',
        pagesize: Math.min(c.max, 10),
        key: c.key,
      })}`,
    }),
    (r) => {
      const body = obj(json('stackexchange', r));
      return {
        results: list('stackexchange', body.items, 'items').flatMap((x) => {
          const o = obj(x);
          const url = httpUrl(o.link);
          if (!url) return [];
          const answered = o.is_answered === true ? 'answered' : 'not answered yet';
          const score = typeof o.score === 'number' ? `score ${o.score}` : '';
          return [
            {
              url,
              title: plain(o.title, 300),
              snippet: [answered, score].filter(Boolean).join(', '),
              type: 'qa' as const,
              published:
                typeof o.creation_date === 'number'
                  ? new Date(o.creation_date * 1000).toISOString().slice(0, 10)
                  : null,
              authors: [plain(obj(o.owner).display_name, 80)].filter(Boolean),
            },
          ];
        }),
        ...(typeof body.backoff === 'number' && { backoffS: body.backoff }),
      };
    },
  ),
};

export const hackernews: Engine = {
  id: 'hackernews',
  name: 'Hacker News',
  kinds: ['code', 'news'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 500, concurrency: 1 },
  terms: 'The public Algolia search API for Hacker News.',
  termsUrl: 'https://hn.algolia.com/api',
  cacheTtlMs: HOUR,
  weight: 0.8,
  search: oneRequest(
    (c) => ({
      url: `https://hn.algolia.com/api/v1/search?${qs({ query: c.query, tags: 'story', hitsPerPage: Math.min(c.max, 10) })}`,
    }),
    (r) => ({
      results: list('hackernews', obj(json('hackernews', r)).hits, 'hits').flatMap((x) => {
        const o = obj(x);
        const id = typeof o.objectID === 'string' && /^\d+$/.test(o.objectID) ? o.objectID : null;
        const url = httpUrl(o.url) ?? (id ? `https://news.ycombinator.com/item?id=${id}` : null);
        if (!url) return [];
        const points = typeof o.points === 'number' ? `${o.points} points` : '';
        return [
          {
            url,
            title: plain(o.title, 300),
            snippet: plain(o.story_text) || [points, 'on Hacker News'].filter(Boolean).join(' '),
            type: 'news' as const,
            published: isoDate(o.created_at),
            authors: [plain(o.author, 80)].filter(Boolean),
          },
        ];
      }),
    }),
  ),
};
