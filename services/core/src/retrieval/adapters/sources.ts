/**
 * ------------------------------------------------------------------
 *  Title    |  Store adapter: sources (Knowledge's hybrid search)
 *  Ref      |  RX1 · conductor/retrieval.ts · conductor/links.ts ·
 *           |  knowledge/search/service.py (hybrid, then rerank)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Put the passages a notebook's sources give for the
 *           |  question beside the other stores' items, in the shared
 *           |  shape, without searching them a second way.
 *  How      |  The search is the one the conductor already runs
 *           |  (`searchWithLinks`: the notebook, its links, the
 *           |  scope's sources, the query embedded here when the reader
 *           |  keeps its data on this computer); this adapter calls it
 *           |  through a closure and turns each hit into a candidate.
 *           |  A hit keeps its chunk id as `ref`, so the compiler hands
 *           |  the model the same numbered passage a citation points
 *           |  at. The full response and the link map are kept for the
 *           |  turn, so the passages that win go to `ground` exactly
 *           |  as before.
 *  Note     |  A passage's privacy is its notebook's (`isPrivate`,
 *           |  true when it cannot be told). The search's own score
 *           |  (the reranker's when it ran) is the candidate's score.
 * ------------------------------------------------------------------
 */

import { parseNoteChunk, type RetrievalCandidate, type SearchHit, type SearchResponse } from '@nvx/contracts';
import { citationLabel } from '../../conductor/citations';
import type { Via } from '../../conductor/links';
import { passageTokens, scoreOf } from '../../context-compiler/evidence';
import type { StoreAdapter, StoreReach } from '../types';

export interface SourcesFound {
  response: SearchResponse;
  via: ReadonlyMap<string, Via>;
}

export interface SourcesAdapter extends StoreAdapter {
  /** What the search found, once asked (null before, or when it failed). */
  found(): SourcesFound | null;
  /** The search's own error, when it failed. */
  failure(): unknown;
}

export function sourcesAdapter(d: {
  /** The conductor's search for this turn. Throwing leaves sources out. */
  search: () => Promise<SourcesFound>;
  /** The thread's own notebook, for passages that came through no link. */
  notebookId: string | null;
  /**
   * local when the search embeds its query on this computer and costs nothing (a reader that keeps its data here,
   * or an embedding model on this computer): it may then be asked while the plan is being made. Absent: outside,
   * asked only once the plan names it.
   */
  reach?: StoreReach;
}): SourcesAdapter {
  let found: SourcesFound | null = null;
  let failure: unknown = null;
  return {
    store: 'sources',
    ...(d.reach && { reach: d.reach }),
    found: () => found,
    failure: () => failure,
    async ask(ctx) {
      let got: SourcesFound;
      try {
        got = await d.search();
      } catch (err) {
        failure = err;
        throw err;
      }
      found = got;
      const priv = new Map<string, boolean>();
      const out: RetrievalCandidate[] = [];
      for (const h of got.response.hits) {
        const via = got.via.get(h.chunk_id);
        const notebook = via?.notebook_id ?? d.notebookId;
        const key = notebook ?? '';
        if (!priv.has(key)) priv.set(key, await ctx.isPrivate({ notebookId: notebook }).catch(() => true));
        out.push(candidateOf(h, got.response.embedder, !!via, notebook, priv.get(key) ?? true));
      }
      return out;
    },
  };
}

function candidateOf(
  h: SearchHit,
  embedder: string | null,
  linked: boolean,
  notebook: string | null,
  priv: boolean,
): RetrievalCandidate {
  return {
    id: `sources:${h.chunk_id}`,
    store: 'sources',
    text: h.text,
    score: scoreOf(h),
    tokens: passageTokens(h),
    provenance: {
      // A paragraph of a note reads "Note title, ¶3", as it does in the citation.
      label: parseNoteChunk(h.chunk_id) ? citationLabel(h).slice(1, -1) : h.source_title,
      ref: h.chunk_id,
      page: h.page,
      notebook_id: notebook,
      thread_id: null,
      state: linked ? 'linked' : h.kind === 'insight' ? 'summary' : 'confirmed',
      by_you: false,
      at: null,
    },
    private: priv,
    embedder,
  };
}
