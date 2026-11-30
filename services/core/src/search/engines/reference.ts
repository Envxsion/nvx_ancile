/**
 * ------------------------------------------------------------------
 *  Title    |  Reference engines: Wikipedia, Wikidata, Open Library,
 *           |  Nominatim
 *  Ref      |  WB2 §2 · docs/search.md (Engines)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keyless, terms-clean sources for "what is", "who was",
 *           |  books and places, each through its official API.
 *  How      |  One request each; the reply is read into results (and a
 *           |  Wikidata entity card). Rates are the engines' own
 *           |  published figures, held well under.
 *  Note     |  Wikimedia's figure was read on 7 Nov 2026 at
 *           |  https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
 *           |  (edited 15 Oct 2026): 200 requests a minute for a bot
 *           |  with a compliant User-Agent, 10 without, and at most 3
 *           |  requests at once. Ours names the product and its site
 *           |  (https://foundation.wikimedia.org/wiki/Policy:Wikimedia_
 *           |  Foundation_User-Agent_Policy: "an email address, a
 *           |  website"), and we hold to one request a second, one at a
 *           |  time (WB2 §3), so a burst of searches stays far under.
 *           |  TODO(phase-5): the person's language picks the wiki.
 * ------------------------------------------------------------------
 */

import {
  DAY,
  type Engine,
  httpUrl,
  isoDate,
  json,
  list,
  obj,
  oneRequest,
  plain,
  qs,
  ShapeError,
} from '../engine';

const WIKIMEDIA_RATE = { minIntervalMs: 1_000, concurrency: 1 };

export const wikipedia: Engine = {
  id: 'wikipedia',
  name: 'Wikipedia',
  kinds: ['reference', 'general', 'news'],
  tier: 'free',
  key: 'none',
  rate: WIKIMEDIA_RATE,
  terms: 'Text under CC BY-SA; name the article and link it.',
  termsUrl: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
  cacheTtlMs: 6 * 3_600_000,
  asksContact: true,
  weight: 1.1,
  search: oneRequest(
    (c) => ({
      url: `https://en.wikipedia.org/w/api.php?${qs({
        action: 'query',
        list: 'search',
        srsearch: c.query,
        srlimit: Math.min(c.max, 10),
        srprop: 'snippet|timestamp',
        format: 'json',
        utf8: 1,
      })}`,
    }),
    (r) => {
      const q = obj(obj(json('wikipedia', r)).query);
      return {
        results: list('wikipedia', q.search, 'search').map((x) => {
          const o = obj(x);
          const title = plain(o.title, 200);
          return {
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
            title,
            snippet: plain(o.snippet),
            type: 'page' as const,
            published: isoDate(o.timestamp),
          };
        }),
      };
    },
  ),
};

export const wikidata: Engine = {
  id: 'wikidata',
  name: 'Wikidata',
  kinds: ['reference'],
  tier: 'free',
  key: 'none',
  rate: WIKIMEDIA_RATE,
  terms: 'Data under CC0; free to use.',
  termsUrl: 'https://www.wikidata.org/wiki/Wikidata:Licensing',
  cacheTtlMs: DAY,
  asksContact: true,
  weight: 0.9,
  search: oneRequest(
    (c) => ({
      url: `https://www.wikidata.org/w/api.php?${qs({
        action: 'wbsearchentities',
        search: c.query,
        language: 'en',
        uselang: 'en',
        type: 'item',
        limit: Math.min(c.max, 10),
        format: 'json',
      })}`,
    }),
    (r) => {
      const items = list('wikidata', obj(json('wikidata', r)).search, 'search').map(obj);
      const results = items.flatMap((o) => {
        const url =
          httpUrl(o.concepturi) ??
          (typeof o.id === 'string' ? `https://www.wikidata.org/wiki/${o.id}` : null);
        if (!url) return [];
        const label = plain(o.label, 200);
        return [{ url, title: label, snippet: plain(o.description), type: 'page' as const }];
      });
      const top = results[0];
      return {
        results,
        // The best match is an entity card above the list, cited like any source.
        answers: top?.snippet
          ? [{ kind: 'infobox' as const, title: top.title, text: top.snippet, url: top.url, facts: [] }]
          : [],
      };
    },
  ),
};

export const openlibrary: Engine = {
  id: 'openlibrary',
  name: 'Open Library',
  kinds: ['reference'],
  tier: 'free',
  key: 'none',
  // https://openlibrary.org/developers/api: 1 request a second, 3 when the User-Agent carries an email.
  rate: { minIntervalMs: 1_000, concurrency: 1, withContactMs: 350 },
  terms: 'Identify your application with a User-Agent and, ideally, an email.',
  termsUrl: 'https://openlibrary.org/developers/api',
  cacheTtlMs: DAY,
  asksContact: true,
  weight: 0.9,
  search: oneRequest(
    (c) => ({
      url: `https://openlibrary.org/search.json?${qs({
        q: c.query,
        limit: Math.min(c.max, 10),
        fields: 'key,title,author_name,first_publish_year,first_sentence',
      })}`,
    }),
    (r) => ({
      results: list('openlibrary', obj(json('openlibrary', r)).docs, 'docs').flatMap((x) => {
        const o = obj(x);
        if (typeof o.key !== 'string' || !o.key.startsWith('/')) return [];
        const authors = Array.isArray(o.author_name)
          ? o.author_name.map((a) => plain(a, 80)).slice(0, 4)
          : [];
        const first = Array.isArray(o.first_sentence) ? plain(o.first_sentence[0]) : '';
        return [
          {
            url: `https://openlibrary.org${o.key}`,
            title: plain(o.title, 200),
            snippet:
              first ||
              [authors.join(', '), o.first_publish_year ? `first published ${o.first_publish_year}` : '']
                .filter(Boolean)
                .join(', '),
            type: 'book' as const,
            published: isoDate(o.first_publish_year),
            authors,
          },
        ];
      }),
    }),
  ),
};

export const nominatim: Engine = {
  id: 'nominatim',
  name: 'OpenStreetMap Nominatim',
  kinds: ['reference'],
  tier: 'free',
  key: 'none',
  // https://operations.osmfoundation.org/policies/nominatim/: an absolute maximum of 1 request a second.
  rate: { minIntervalMs: 1_100, concurrency: 1 },
  terms: 'At most one request a second, a valid User-Agent, no autocomplete; data under ODbL.',
  termsUrl: 'https://operations.osmfoundation.org/policies/nominatim/',
  cacheTtlMs: DAY,
  weight: 0.8,
  search: oneRequest(
    (c) => ({
      url: `https://nominatim.openstreetmap.org/search?${qs({ q: c.query, format: 'jsonv2', limit: Math.min(c.max, 5) })}`,
    }),
    (r) => {
      const body = json('nominatim', r);
      if (!Array.isArray(body)) throw new ShapeError('nominatim', 'the reply was not a list of places');
      return {
        results: body.flatMap((x) => {
          const o = obj(x);
          const type = typeof o.osm_type === 'string' ? o.osm_type : '';
          const id = typeof o.osm_id === 'number' || typeof o.osm_id === 'string' ? String(o.osm_id) : '';
          if (!/^(node|way|relation)$/.test(type) || !/^\d+$/.test(id)) return [];
          const name = plain(o.display_name, 300);
          return [
            {
              url: `https://www.openstreetmap.org/${type}/${id}`,
              title: name.split(',')[0] ?? name,
              snippet: `${name}${o.lat && o.lon ? ` (${plain(o.lat, 12)}, ${plain(o.lon, 12)})` : ''}`,
              type: 'place' as const,
            },
          ];
        }),
      };
    },
  ),
};
