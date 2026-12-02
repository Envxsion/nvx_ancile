/**
 * ------------------------------------------------------------------
 *  Title    |  Store adapter: memory
 *  Ref      |  RX1 · memory/service.ts (`pack`, the retrieved lessons) ·
 *           |  memory/neighbours.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Offer the notes memory keeps for the question (lessons
 *           |  and standards, read for the question rather than
 *           |  frozen into the start of the request) in the shared
 *           |  candidate shape, scored by meaning.
 *  How      |  The pool is the live, trusted notes of the retrieved
 *           |  files (the wiring reads it from the memory index with
 *           |  the same rules `pack` uses: stale, taken back and
 *           |  replaced notes are never offered, a disputed one goes
 *           |  with its contradiction). `Neighbours.nearest` scores
 *           |  them: by meaning when a local model is ready, by words
 *           |  otherwise. A note from a private notebook's file is
 *           |  private; a lookup that cannot tell says private.
 *  Note     |  Notes already frozen into the cached start (house
 *           |  rules, about you, the notebook's own file) are not
 *           |  offered again. TODO(phase-5): RX1 step 3 follows a
 *           |  note's `supports` and `contradicts` links from here.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate } from '@nvx/contracts';
import { approxTokens } from '../../memory/inject';
import type { Neighbours } from '../../memory/neighbours';
import { clearsAbstainBar } from '../bar';
import type { StoreAdapter } from '../types';

export interface MemoryNote {
  path: string;
  key: string;
  /** With the contradiction beside it when disputed, as the pack words it. */
  text: string;
  state: 'confirmed' | 'suggested' | 'disputed';
  byYou: boolean;
  at: string | null;
  /** The file's heading, for the receipt. */
  title: string;
}

export interface MemoryAdapterDeps {
  /** The notes retrieval may offer for this turn. Throwing leaves memory out. */
  pool(q: { notebookId: string | null; threadId: string | null }): Promise<MemoryNote[]>;
  near: Pick<Neighbours, 'nearest' | 'embedderId'>;
  /** Is this memory file a private notebook's? True when it cannot be told. */
  privateFile(path: string): Promise<boolean>;
}

export function memoryAdapter(d: MemoryAdapterDeps): StoreAdapter {
  return {
    store: 'memory',
    reach: 'local',
    async ask(ctx) {
      const pool = await d.pool({ notebookId: ctx.notebookId, threadId: ctx.threadId });
      if (!pool.length) return [];
      const near = await d.near.nearest(ctx.query, pool, (n) => n.text, { limit: ctx.limit, min: 0 });
      const model = d.near.embedderId;
      const priv = new Map<string, boolean>();
      const out: RetrievalCandidate[] = [];
      for (const n of near) {
        // M8: a weak match is worse than none.
        if (!clearsAbstainBar(n, ctx.query, n.item.text)) continue;
        const path = n.item.path;
        if (!priv.has(path)) priv.set(path, await d.privateFile(path).catch(() => true));
        const ref = `${path}#${n.item.key}`;
        out.push({
          id: `memory:${ref}`,
          store: 'memory',
          text: n.item.text,
          score: n.score,
          tokens: approxTokens(n.item.text) + 1,
          provenance: {
            label: n.item.title || path,
            ref,
            page: null,
            notebook_id: null,
            thread_id: null,
            state: n.item.state,
            by_you: n.item.byYou,
            at: n.item.at,
          },
          private: priv.get(path) ?? true,
          embedder: n.by === 'meaning' && model ? model : null,
        });
      }
      return out;
    },
  };
}
