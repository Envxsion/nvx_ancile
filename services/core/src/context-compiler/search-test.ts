/**
 * ------------------------------------------------------------------
 *  Title    |  Test search: why each passage ranked where it did
 *  Ref      |  SR3 · M11 · docs/api.md (Test search)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /notebooks/:id/search-test?q=...&mode=...&window=...
 *           |  runs a query against one notebook as a turn would
 *           |  (the same retriever, the same limits, the mode's
 *           |  passage count) and lists the passages in the order
 *           |  they ranked with the score parts Core has: the final
 *           |  score, the reranker's, and the rank by meaning and by
 *           |  words before they were fused. For each it says whether
 *           |  a turn in that mode and window would give it to the
 *           |  model, and if not why.
 *  How      |  The choice is the compiler's own (`chooseEvidence`),
 *           |  not a copy, so the panel and a turn cannot disagree.
 *           |  A read: no answer is made, nothing is recorded, and a
 *           |  private notebook's query is embedded on this computer
 *           |  by the same Knowledge client rule as every search. The
 *           |  query rides in the address, so the answer is never
 *           |  cached.
 *  Note     |  The search is only as ranked as Knowledge ranks it: the
 *           |  weighted hybrid rerank and parent-child chunks are
 *           |  Knowledge's (TODO(phase-5)).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ContextItem,
  type SearchHit,
  SearchTestQuery,
  type SearchTestResponse,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import type { RetrievalLimits, Retriever } from '../conductor/retrieval';
import { notFound } from '../obs/errors';
import { chooseEvidence } from './evidence';
import { MODES, roomOf } from './table';

export interface SearchTestDeps {
  workspaceId: string;
  /** The notebook, or null when there is none with that id. */
  notebookOf: (id: string) => Promise<{ workspace_id: string } | null | undefined>;
  retriever: Retriever;
  /** config/retrieval.yaml: passages per turn and per source. */
  limits: RetrievalLimits;
  /** The window of the model a new thread would use (null: none can be named). */
  windowOf?: () => number | null;
}

/** A window to try in when the person names none and no model can be found: a large one, as most are. */
const TYPICAL_WINDOW = 128_000;
const EXCERPT = 240;

const excerptOf = (h: SearchHit) => h.text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT);

export function searchTestRoutes(deps: SearchTestDeps) {
  const r = new Hono<AppEnv>();

  r.get('/notebooks/:id/search-test', async (c) => {
    const parsed = SearchTestQuery.safeParse(c.req.query());
    if (!parsed.success)
      throw new AncileError({
        code: 'request.invalid',
        title: 'That request is not valid',
        hint: parsed.error.issues[0]?.message ?? 'Check the query, the mode and the window.',
        status: 400,
        errorClass: 'permanent',
      });
    const q = parsed.data;
    const id = c.req.param('id');
    const nb = await deps.notebookOf(id);
    if (!nb || nb.workspace_id !== deps.workspaceId) throw notFound('That notebook');

    const window = q.window ?? deps.windowOf?.() ?? TYPICAL_WINDOW;
    const limits = { k: MODES[q.mode].k ?? deps.limits.k, perSource: deps.limits.perSource };
    const res = await deps.retriever
      .search({ workspaceId: deps.workspaceId, notebookId: id, query: q.q, k: limits.k })
      .catch((err: unknown) => {
        throw err instanceof AncileError
          ? err
          : new AncileError({
              code: 'knowledge.unavailable',
              title: 'Source search is unavailable',
              hint: 'Check that the Knowledge service is running (see Health), then try again.',
              status: 503,
              errorClass: 'transient',
            });
      });

    const { got, room } = chooseEvidence(res.hits, limits, { mode: q.mode, room: roomOf(q.mode, window) });
    const line = new Map<string, ContextItem>(got.items.map((i) => [i.id, i]));
    const body: SearchTestResponse = {
      notebook_id: id,
      query: q.q,
      mode: q.mode,
      window,
      search_mode: res.mode,
      embedder: res.embedder,
      ms: res.ms,
      evidence_budget: room,
      hits: res.hits.map((h, i) => {
        const item = line.get(h.chunk_id);
        return {
          rank: i + 1,
          chunk_id: h.chunk_id,
          source_id: h.source_id,
          source_title: h.source_title,
          page: h.page,
          kind: h.kind,
          score: h.score,
          rerank_score: h.rerank_score,
          ranks: h.ranks,
          excerpt: excerptOf(h),
          would_include: item?.included === true,
          // A passage the per-source cap never let into the choice is a budget matter too.
          left_out: item ? item.reason : 'budget',
        };
      }),
    };
    c.header('cache-control', 'no-store');
    return c.json(body);
  });

  return r;
}
