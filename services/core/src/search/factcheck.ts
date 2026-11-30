/**
 * ------------------------------------------------------------------
 *  Title    |  Fact check's lookups, on the search layer
 *  Ref      |  WB2 §5 (fact check uses it) · DESIGN.md §10 ·
 *           |  factcheck/web.ts, factcheck/web-models.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Fact check looks claims up through the search layer in
 *           |  place of the SearXNG-only lookup, keeping everything it
 *           |  did: the permission gate on the real query (gatedWeb,
 *           |  unchanged), the model routes with their daily cap, the
 *           |  tally, the notes and the route status in Settings.
 *  How      |  A WebChain whose search() asks the layer first (free
 *           |  engines, your SearXNG, the free tiers on your keys; the
 *           |  top page read), and each hit's text is the passage of
 *           |  the page that shares most words with the claim, so the
 *           |  evidence is the page, not a snippet. When the layer has
 *           |  nothing quotable, the model routes answer as before
 *           |  (web-models.ts, within web_daily_cap_usd). The layer's
 *           |  paid step is left to the model routes' cap: a fact check
 *           |  never spends past it. A private notebook that allowed
 *           |  the web (Settings › Private notebooks) gets its query
 *           |  shown on the check before it leaves (the lookup's route
 *           |  label names it).
 *  Note     |  outcomes() turns a finished check's web evidence into
 *           |  reliability counts: evidence that agreed with a decisive
 *           |  verdict was kept; evidence that disagreed was
 *           |  contradicted. An undecided claim teaches nothing.
 * ------------------------------------------------------------------
 */

import type { ClaimEvidence, FactcheckWebStatus, WebEngineId, WebOutcome, WebVia } from '@nvx/contracts';
import type { WebHit, WebStatus } from '../factcheck/web';
import type { WebChain } from '../factcheck/web-models';
import { kindOf } from './kind';
import type { SearchLayer } from './layer';
import { engineName } from './tools';

/** The hits a lookup keeps (as before: up to 5, each with text). */
const HITS = 5;

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2),
  );

/** The passage of a page (a paragraph, then its neighbour) that shares most words with the claim. */
export function bestPassage(text: string, claim: string, max = 400): string {
  const want = words(claim);
  if (!want.size || !text.trim()) return '';
  const paras = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 40);
  let best = '';
  let bestScore = 0;
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i] as string;
    let n = 0;
    for (const w of words(p)) if (want.has(w)) n += 1;
    if (n > bestScore) {
      bestScore = n;
      best = p.length < max / 2 && paras[i + 1] ? `${p} ${paras[i + 1]}` : p;
    }
  }
  return bestScore >= Math.min(2, want.size) ? best.replace(/\s+/g, ' ').slice(0, max) : '';
}

export interface LayerChainDeps {
  layer: SearchLayer;
  /** The model routes and their daily cap (web-models.ts, with `searxng: null`: SearXNG is the layer's now). */
  models: WebChain;
}

/** Which engines named this address in the last lookups, for outcomes (bounded). */
const FOUND = new Map<string, WebEngineId[]>();
const remember = (url: string, engines: WebEngineId[]) => {
  FOUND.set(url, engines);
  if (FOUND.size > 2_000) FOUND.delete(FOUND.keys().next().value as string);
};

export function layerFactcheckWeb(deps: LayerChainDeps): WebChain {
  const { layer, models } = deps;
  const ready = async () => (await layer.engineList()).some((e) => e.state === 'ready' && e.tier === 'free');
  return {
    async status(): Promise<WebStatus> {
      if (await ready()) return { ready: true, via: 'ancile' };
      return (await models.status?.()) ?? { ready: false, reason: 'none' };
    },

    async describe(): Promise<FactcheckWebStatus> {
      const inner = await models.describe();
      const list = await layer.engineList();
      const live = list.filter((e) => e.state === 'ready');
      const rested = list.filter((e) => e.state === 'rested');
      const up = live.some((e) => e.tier === 'free');
      return {
        ...inner,
        ready: up || inner.ready,
        via: up ? 'ancile' : inner.via,
        reason: up ? null : inner.reason,
        routes: [
          {
            id: 'ancile',
            label: `Ancile search (${live.length} sources ready)`,
            state: up ? 'ready' : rested.length ? 'rested' : 'no_key',
            model_id: null,
            reason: up
              ? null
              : 'No free search source is ready. See Settings › Privacy and permissions › Search the web.',
            rested_until: null,
            free_left: null,
          },
          ...inner.routes.filter((r) => r.id !== 'searxng'),
        ],
      };
    },

    async search(query, signal, tally, where) {
      const seen: { query: string | null } = { query: null };
      const reply = await layer
        .query(
          {
            query,
            kind: kindOf(query),
            read: 1,
            max_results: HITS,
            fallback: false,
            notebook_id: where?.notebookId ?? null,
            thread_id: where?.threadId ?? null,
          },
          {
            signal,
            leaveOk: where?.leaveOk === true,
            // A private notebook that allowed the web: the query goes on the check before it leaves.
            confirm: async (o) => {
              seen.query = o.query;
              return true;
            },
          },
        )
        .catch((err) => {
          if (signal.aborted) throw err;
          return null;
        });
      // A place that may not search (a private notebook, a scope without web.search) gets nothing, from any route.
      if (reply?.state === 'private' || reply?.state === 'needs_confirm') return [];
      const page = reply?.pages[0];
      const hits: WebHit[] = [];
      for (const r of reply?.results ?? []) {
        const fromPage =
          page && page.state === 'read' && page.url === r.url ? bestPassage(page.text, query) : '';
        const snippet = fromPage || r.snippet;
        if (!snippet) continue;
        remember(
          r.url,
          r.sources.map((s) => s.engine),
        );
        hits.push({ title: r.title, url: r.url, snippet });
        if (hits.length >= HITS) break;
      }
      if (hits.length) {
        const names = [
          ...new Set((reply?.results ?? []).flatMap((r) => r.sources.map((s) => engineName(s.engine)))),
        ].slice(0, 3);
        const via: WebVia = {
          route: 'ancile',
          label: `${seen.query ? `Searched for “${seen.query.slice(0, 80)}” with ` : ''}${names.join(', ')}`,
          model_id: null,
          cost_usd: 0,
          free: true,
        };
        return hits.map((h) => ({ ...h, via }));
      }
      // Nothing quotable from the layer: the model routes, as before, within their daily cap.
      return models.search(query, signal, tally);
    },

    spentToday: () => models.spentToday(),
  };
}

/** A finished check's web evidence, as reliability outcomes (decisive verdicts only). */
export function outcomesOf(
  claims: {
    claim: string;
    verdict: string;
    evidence: Pick<ClaimEvidence, 'ref' | 'kind' | 'stance' | 'via'>[];
  }[],
): WebOutcome[] {
  const out: WebOutcome[] = [];
  for (const c of claims) {
    const decisive = c.verdict === 'verified' || c.verdict === 'contradicted';
    if (!decisive) continue;
    const agrees = c.verdict === 'verified' ? 'supports' : 'contradicts';
    for (const e of c.evidence) {
      if (e.kind !== 'url' || e.via?.route !== 'ancile' || e.stance === 'neutral') continue;
      const engines = FOUND.get(e.ref);
      if (!engines?.length) continue;
      out.push({
        url: e.ref,
        engines,
        kind: kindOf(c.claim),
        outcome: e.stance === agrees ? 'kept' : 'contradicted',
        trial: false,
      });
    }
  }
  return out;
}
