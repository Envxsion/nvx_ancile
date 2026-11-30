/**
 * ------------------------------------------------------------------
 *  Title    |  Academic engines: OpenAlex, Crossref, arXiv, Semantic
 *           |  Scholar, PubMed
 *  Ref      |  WB2 §2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keyless sources for papers, abstracts and citations,
 *           |  each through its official API.
 *  How      |  OpenAlex, Crossref and Semantic Scholar answer JSON;
 *           |  arXiv answers Atom, read here with a few patterns (no
 *           |  XML library); PubMed takes two requests (find the ids,
 *           |  then their summaries). Crossref, OpenAlex and NCBI get
 *           |  the person's contact address only when they entered one.
 *  Note     |  Rates, as published (read 26 Oct 2026, research note):
 *           |  arXiv one request every three seconds on one connection;
 *           |  OpenAlex 10 a second keyless (we hold 5); Crossref's
 *           |  public pool about 1 query a second, 3 in the polite pool
 *           |  (a mailto); Semantic Scholar a shared keyless pool (we
 *           |  hold 1 a second); PubMed 3 a second without a key.
 * ------------------------------------------------------------------
 */

import {
  DAY,
  decodeEntities,
  type Engine,
  type EngineReply,
  httpUrl,
  isoDate,
  json,
  list,
  obj,
  oneRequest,
  plain,
  qs,
  type RawResult,
  ShapeError,
} from '../engine';

/** OpenAlex keeps abstracts as an inverted index; the first words, in order. */
export function abstractOf(index: unknown, max = 400): string {
  const o = obj(index);
  const words: [number, string][] = [];
  for (const [word, at] of Object.entries(o))
    if (Array.isArray(at)) for (const n of at) if (typeof n === 'number') words.push([n, word]);
  words.sort((a, b) => a[0] - b[0]);
  return plain(words.map((w) => w[1]).join(' '), max);
}

const names = (v: unknown, pick: (o: Record<string, unknown>) => unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((a) => plain(pick(obj(a)), 80))
        .filter(Boolean)
        .slice(0, 6)
    : [];

export const openalex: Engine = {
  id: 'openalex',
  name: 'OpenAlex',
  kinds: ['academic'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 200, concurrency: 2 },
  terms: 'Data under CC0; a free key raises the keyless limit.',
  termsUrl: 'https://help.openalex.org/how-to-use-the-api/rate-limits-and-authentication',
  cacheTtlMs: DAY,
  asksContact: true,
  weight: 1.05,
  search: oneRequest(
    (c) => ({
      url: `https://api.openalex.org/works?${qs({
        search: c.query,
        per_page: Math.min(c.max, 10),
        select: 'id,doi,display_name,publication_date,authorships,primary_location,abstract_inverted_index',
        mailto: c.contact ?? undefined,
      })}`,
    }),
    (r) => ({
      results: list('openalex', obj(json('openalex', r)).results, 'results').flatMap((x) => {
        const o = obj(x);
        const url =
          httpUrl(o.doi) ?? httpUrl(obj(o.primary_location).landing_page_url) ?? httpUrl(o.id) ?? null;
        if (!url) return [];
        return [
          {
            url,
            title: plain(o.display_name, 300),
            snippet: abstractOf(o.abstract_inverted_index),
            type: 'paper' as const,
            published: isoDate(o.publication_date),
            authors: names(o.authorships, (a) => obj(a.author).display_name),
          },
        ];
      }),
    }),
  ),
};

export const crossref: Engine = {
  id: 'crossref',
  name: 'Crossref',
  kinds: ['academic'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 1_000, concurrency: 1, withContactMs: 350 },
  terms: 'Almost none of the metadata is under copyright; use it for any purpose.',
  termsUrl: 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/',
  cacheTtlMs: DAY,
  asksContact: true,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://api.crossref.org/works?${qs({
        query: c.query,
        rows: Math.min(c.max, 10),
        select: 'DOI,title,author,issued,URL,abstract,container-title',
        mailto: c.contact ?? undefined,
      })}`,
    }),
    (r) => ({
      results: list('crossref', obj(obj(json('crossref', r)).message).items, 'items').flatMap((x) => {
        const o = obj(x);
        const url = typeof o.DOI === 'string' ? `https://doi.org/${o.DOI}` : httpUrl(o.URL);
        if (!url) return [];
        const title = Array.isArray(o.title) ? plain(o.title[0], 300) : plain(o.title, 300);
        const parts = obj(o.issued)['date-parts'];
        const first = Array.isArray(parts) && Array.isArray(parts[0]) ? (parts[0] as number[]) : [];
        const published = first[0]
          ? [first[0], first[1], first[2]]
              .filter((n) => typeof n === 'number')
              .map((n, i) => (i ? String(n).padStart(2, '0') : String(n)))
              .join('-')
          : null;
        const journal = Array.isArray(o['container-title']) ? plain(o['container-title'][0], 160) : '';
        return [
          {
            url,
            title,
            snippet: plain(o.abstract) || journal,
            type: 'paper' as const,
            published,
            authors: names(o.author, (a) =>
              [a.given, a.family].filter((p) => typeof p === 'string').join(' '),
            ),
          },
        ];
      }),
    }),
  ),
};

/** arXiv's Atom feed, read into entries. A feed with no <feed> is not arXiv's shape. */
export function parseArxiv(text: string): RawResult[] {
  if (!/<feed[\s>]/.test(text)) throw new ShapeError('arxiv', 'the reply was not an Atom feed');
  const tag = (block: string, name: string) =>
    decodeEntities(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(block)?.[1] ?? '');
  const out: RawResult[] = [];
  for (const m of text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1] as string;
    const id = httpUrl(tag(e, 'id').trim());
    if (!id) continue;
    out.push({
      url: id.replace(/^http:/, 'https:'),
      title: plain(tag(e, 'title'), 300),
      snippet: plain(tag(e, 'summary')),
      type: 'paper',
      published: isoDate(tag(e, 'published').trim()),
      authors: [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)]
        .map((a) => plain(a[1], 80))
        .slice(0, 6),
    });
  }
  return out;
}

export const arxiv: Engine = {
  id: 'arxiv',
  name: 'arXiv',
  kinds: ['academic'],
  tier: 'free',
  key: 'none',
  // https://info.arxiv.org/help/api/tou.html: "no more than one request every three seconds", one connection.
  rate: { minIntervalMs: 3_000, concurrency: 1 },
  terms: 'Metadata is free to use; one request every three seconds, on one connection.',
  termsUrl: 'https://info.arxiv.org/help/api/tou.html',
  cacheTtlMs: DAY,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://export.arxiv.org/api/query?${qs({
        search_query: `all:${c.query}`,
        start: 0,
        max_results: Math.min(c.max, 10),
      })}`,
    }),
    (r) => ({ results: parseArxiv(r.text) }),
  ),
};

export const semanticScholar: Engine = {
  id: 'semantic_scholar',
  name: 'Semantic Scholar',
  kinds: ['academic'],
  tier: 'free',
  key: 'none',
  rate: { minIntervalMs: 1_000, concurrency: 1 },
  terms: 'Free for research and building on it; a shared keyless pool.',
  termsUrl: 'https://www.semanticscholar.org/product/api',
  cacheTtlMs: DAY,
  weight: 1,
  search: oneRequest(
    (c) => ({
      url: `https://api.semanticscholar.org/graph/v1/paper/search?${qs({
        query: c.query,
        limit: Math.min(c.max, 10),
        fields: 'title,url,abstract,year,authors,publicationDate',
      })}`,
    }),
    (r) => ({
      results: list('semantic_scholar', obj(json('semantic_scholar', r)).data ?? [], 'data').flatMap((x) => {
        const o = obj(x);
        const url = httpUrl(o.url);
        if (!url) return [];
        return [
          {
            url,
            title: plain(o.title, 300),
            snippet: plain(o.abstract),
            type: 'paper' as const,
            published: isoDate(o.publicationDate) ?? isoDate(o.year),
            authors: names(o.authors, (a) => a.name),
          },
        ];
      }),
    }),
  ),
};

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

function pubmedSummaries(r: EngineReply): RawResult[] {
  const result = obj(obj(json('pubmed', r)).result);
  const uids = list('pubmed', result.uids, 'uids');
  return uids.flatMap((u) => {
    if (typeof u !== 'string' || !/^\d+$/.test(u)) return [];
    const o = obj(result[u]);
    return [
      {
        url: `https://pubmed.ncbi.nlm.nih.gov/${u}/`,
        title: plain(o.title, 300),
        snippet: plain(o.fulljournalname, 200),
        type: 'paper' as const,
        published: isoDate(o.sortpubdate) ?? isoDate(o.pubdate),
        authors: names(o.authors, (a) => a.name),
      },
    ];
  });
}

export const pubmed: Engine = {
  id: 'pubmed',
  name: 'PubMed',
  kinds: ['academic'],
  tier: 'free',
  key: 'none',
  // https://www.ncbi.nlm.nih.gov/books/NBK25497/: 3 requests a second without a key; name the tool, an email if given.
  rate: { minIntervalMs: 350, concurrency: 1 },
  terms: 'Public; register a tool name and an email, at most 3 requests a second.',
  termsUrl: 'https://www.ncbi.nlm.nih.gov/books/NBK25497/',
  cacheTtlMs: DAY,
  asksContact: true,
  weight: 1.05,
  async search(c, send) {
    const who = { tool: 'NVXAncile', email: c.contact ?? undefined };
    const found = obj(
      obj(
        json(
          'pubmed',
          await send({
            url: `${EUTILS}/esearch.fcgi?${qs({ db: 'pubmed', term: c.query, retmode: 'json', retmax: Math.min(c.max, 10), ...who })}`,
          }),
        ),
      ).esearchresult,
    );
    const ids = list('pubmed', found.idlist, 'idlist').filter(
      (x): x is string => typeof x === 'string' && /^\d+$/.test(x),
    );
    if (!ids.length) return { results: [] };
    return {
      results: pubmedSummaries(
        await send({
          url: `${EUTILS}/esummary.fcgi?${qs({ db: 'pubmed', id: ids.join(','), retmode: 'json', ...who })}`,
        }),
      ),
    };
  },
};
