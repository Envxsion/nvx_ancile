/**
 * ------------------------------------------------------------------
 *  Title    |  Merge, de-duplicate and rank
 *  Ref      |  WB2 §3 (Merging) · research search-layer.md §4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Many engines' lists become one: the same page named by
 *           |  two engines is one result that names both, and the order
 *           |  reflects position, each engine's weight and how reliable
 *           |  each source has been for this person.
 *  How      |  Addresses are normalised (scheme, `www.`, case of the
 *           |  host, fragments, tracking parameters, a trailing slash,
 *           |  parameter order) and a result's id is a hash of that.
 *           |  Lists are fused by reciprocal rank (Cormack et al.,
 *           |  SIGIR 2009): each engine adds weight × reliability ÷
 *           |  (60 + rank). The site's own record then nudges the sum
 *           |  (a neutral site changes nothing). On a merge the longer
 *           |  title and text win, https wins over http, and the
 *           |  engines' names are joined.
 *  Note     |  Our own design from the published ideas; no metasearch
 *           |  code read or copied.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type { WebEngineId, WebResult } from '@nvx/contracts';
import type { RawResult } from './engine';

/** Query parameters that only track who clicked. */
const TRACKING =
  /^(utm_[a-z_]+|gclid|dclid|fbclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|mkt_tok|ref_src|ref|spm|si|cmpid|wt_mc)$/i;

/** The address as one page: what two engines' spellings of the same page share. */
export function normaliseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw.trim().toLowerCase();
  }
  const host = u.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  const port = u.port && u.port !== '80' && u.port !== '443' ? `:${u.port}` : '';
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  let path = u.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  if (path === '/') path = '';
  return `${host}${port}${path}${query}`;
}

export const resultId = (url: string): string =>
  createHash('sha256').update(normaliseUrl(url)).digest('hex').slice(0, 16);

export const siteOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** One engine's list, with what it is worth to this person for this kind of question. */
export interface EngineList {
  engine: WebEngineId;
  weight: number;
  /** 0.5 to 1.5: the engine's learned reliability (1 when nothing is known). */
  reliability: number;
  results: RawResult[];
}

/** Reciprocal rank fusion's constant. */
export const RRF_K = 60;

export function fuse(
  lists: readonly EngineList[],
  siteFactor: (site: string) => number = () => 1,
): WebResult[] {
  const byId = new Map<string, WebResult>();
  for (const l of lists)
    l.results.forEach((r, i) => {
      const rank = i + 1;
      const id = resultId(r.url);
      const add = (l.weight * l.reliability) / (RRF_K + rank);
      const had = byId.get(id);
      if (!had) {
        byId.set(id, {
          id,
          url: r.url,
          title: r.title || siteOf(r.url),
          snippet: r.snippet,
          type: r.type ?? 'page',
          site: siteOf(r.url),
          sources: [{ engine: l.engine, rank }],
          score: add,
          published: r.published ?? null,
          authors: (r.authors ?? []).slice(0, 8),
        });
        return;
      }
      if (had.sources.some((s) => s.engine === l.engine)) return;
      had.sources.push({ engine: l.engine, rank });
      had.score += add;
      if (r.title.length > had.title.length) had.title = r.title;
      if (r.snippet.length > had.snippet.length) had.snippet = r.snippet;
      if (had.url.startsWith('http:') && r.url.startsWith('https:')) had.url = r.url;
      if (had.type === 'page' && r.type && r.type !== 'page') had.type = r.type;
      had.published ??= r.published ?? null;
      for (const a of r.authors ?? [])
        if (had.authors.length < 8 && !had.authors.includes(a)) had.authors.push(a);
    });
  const out = [...byId.values()];
  for (const r of out) r.score = Math.round(r.score * siteFactor(r.site) * 1e6) / 1e6;
  return out.sort((a, b) => b.score - a.score || (a.sources[0]?.rank ?? 0) - (b.sources[0]?.rank ?? 0));
}
