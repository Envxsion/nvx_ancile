/**
 * ------------------------------------------------------------------
 *  Title    |  Store adapter: other threads
 *  Ref      |  RX1 · threads/repo.ts (`searchMessages`, a substring
 *           |  search of what was said) · memory/neighbours.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Bring in what was said in earlier conversations that
 *           |  bears on this question, so the person does not have to
 *           |  say it twice.
 *  How      |  `searchMessages` finds a phrase, not a question, so the
 *           |  adapter asks it for each of the question's most
 *           |  distinctive words (the longest few, word stems as the
 *           |  memory index makes them; this chooses what to look for,
 *           |  never what the question means), joins the answers by
 *           |  message, cuts each to the passage around its first
 *           |  match, and scores the passages with `Neighbours`
 *           |  (meaning when a local model is ready, words otherwise).
 *           |  This conversation's own messages are left out (they are
 *           |  already in the history). Your own messages count as
 *           |  said; a model's answer is a suggestion.
 *  Note     |  A thread in a private notebook, or a private thread, is
 *           |  offered to a private reader only; a lookup that cannot
 *           |  tell counts as private.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate } from '@nvx/contracts';
import { words } from '../../memory';
import { approxTokens } from '../../memory/inject';
import type { Neighbours } from '../../memory/neighbours';
import { snippetOf } from '../../notes/store';
import type { SearchHit as MessageHit } from '../../threads/repo';
import type { StoreAdapter } from '../types';

/** How many distinctive words of the question are looked for, and how many passages each may bring. */
const TERMS = 4;
const PER_TERM = 6;
const WIDTH = 480;

export interface ThreadsAdapterDeps {
  /** `ThreadRepo.searchMessages` for this workspace. Throwing leaves threads out. */
  search(q: string, limit: number): Promise<MessageHit[]>;
  near: Pick<Neighbours, 'nearest' | 'embedderId'>;
}

/** The longest distinct words of the question, as they were written (the search is a substring match). */
export function lookFor(query: string, n = TERMS): string[] {
  const stems = words(query);
  const raw = query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]{2,}/gu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of [...raw].sort((a, b) => b.length - a.length || a.localeCompare(b))) {
    const stem = [...words(w)][0];
    if (!stem || !stems.has(stem) || seen.has(stem)) continue;
    seen.add(stem);
    out.push(w);
    if (out.length >= n) break;
  }
  return out;
}

export function threadsAdapter(d: ThreadsAdapterDeps): StoreAdapter {
  return {
    store: 'threads',
    reach: 'local',
    async ask(ctx) {
      const terms = lookFor(ctx.query);
      if (!terms.length) return [];
      const found = await Promise.all(terms.map((t) => d.search(t, PER_TERM)));
      const byMessage = new Map<string, MessageHit>();
      for (const h of found.flat()) {
        if (h.thread_id === ctx.threadId) continue;
        if (!byMessage.has(h.message_id)) byMessage.set(h.message_id, h);
      }
      const pool = [...byMessage.values()].map((h) => ({ h, text: snippetOf(h.text, terms, WIDTH) }));
      const usable = pool.filter((p) => p.text.length > 0);
      if (!usable.length) return [];
      const near = await d.near.nearest(ctx.query, usable, (p) => p.text, { limit: ctx.limit, min: 0 });
      const model = d.near.embedderId;
      const out: RetrievalCandidate[] = [];
      const priv = new Map<string, boolean>();
      for (const n of near) {
        const { h, text } = n.item;
        const key = `${h.thread_id}|${h.notebook_id ?? ''}`;
        if (!priv.has(key))
          priv.set(
            key,
            await ctx
              .isPrivate({ notebookId: h.notebook_id ?? null, threadId: h.thread_id })
              .catch(() => true),
          );
        const isPrivate = priv.get(key) ?? true;
        // What a private conversation said stays out of a turn whose reader is not private itself.
        if (isPrivate && !ctx.localOnly) continue;
        out.push({
          id: `threads:${h.message_id}`,
          store: 'threads',
          text,
          score: n.score,
          tokens: approxTokens(text) + 1,
          provenance: {
            label: h.title || 'An earlier conversation',
            ref: h.message_id,
            page: null,
            notebook_id: h.notebook_id ?? null,
            thread_id: h.thread_id,
            state: h.role === 'assistant' ? 'suggested' : 'confirmed',
            by_you: false,
            at: h.updated_at,
          },
          private: isPrivate,
          embedder: n.by === 'meaning' && model ? model : null,
        });
      }
      return out;
    },
  };
}
