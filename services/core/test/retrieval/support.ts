/**
 * ------------------------------------------------------------------
 *  Title    |  Test support for the retrieval planner (RX1)
 *  Ref      |  RX1 · retrieval/*
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A deterministic stand-in for the local embedding model
 *           |  (the same idea as Knowledge's offline `test/hash-256`:
 *           |  words hashed into a fixed number of buckets), and small
 *           |  builders for candidates and fused items, so the tests
 *           |  and the whole-stack eval run with no network and no
 *           |  model.
 *  How      |  `hashEmbedder` turns a text into a unit vector from its
 *           |  stemmed words and their neighbouring pairs, so a text
 *           |  and a reworded copy are close and two texts about other
 *           |  things are not. The same text always gives the same
 *           |  vector.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate, RetrievalStore } from '@nvx/contracts';
import { words } from '../../src/memory';
import type { Embedder } from '../../src/memory/neighbours';
import type { FusedItem } from '../../src/retrieval/fuse';

export const HASH_MODEL = 'test/hash-256';

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A unit vector from a text's words (stemmed, without the little words) and their neighbouring pairs. */
export function hashVector(text: string, dim = 256): number[] {
  const v = new Array<number>(dim).fill(0);
  const ws = [...words(text)];
  const bump = (key: string, weight: number) => {
    const h = fnv(key);
    v[h % dim] = (v[h % dim] as number) + (h & 0x80000000 ? -weight : weight);
  };
  ws.forEach((w, i) => {
    bump(w, 1);
    const next = ws[i + 1];
    if (next) bump(`${w} ${next}`, 0.5);
  });
  const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export const hashEmbedder: Embedder = async (texts) => ({
  model: HASH_MODEL,
  vectors: texts.map((t) => hashVector(t)),
});

export function candidate(
  store: RetrievalStore,
  ref: string,
  text: string,
  over: Partial<Omit<RetrievalCandidate, 'provenance'>> & {
    provenance?: Partial<RetrievalCandidate['provenance']>;
  } = {},
): RetrievalCandidate {
  const { provenance, ...rest } = over;
  return {
    id: `${store}:${ref}`,
    store,
    text,
    score: 0.5,
    tokens: Math.ceil(text.length / 4) + 1,
    private: false,
    embedder: null,
    ...rest,
    provenance: {
      label: `${store} ${ref}`,
      ref,
      page: null,
      notebook_id: null,
      thread_id: null,
      state: 'confirmed',
      by_you: false,
      at: null,
      ...provenance,
    },
  };
}

export function fusedOf(list: RetrievalCandidate[], relevance = 0.5): FusedItem[] {
  return list.map((c, i) => ({ c, score: 1 / (60 + i + 1), relevance: relevance - i * 0.001, rank: i + 1 }));
}
