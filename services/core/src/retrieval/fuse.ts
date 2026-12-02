/**
 * ------------------------------------------------------------------
 *  Title    |  One ranking across every store, duplicates removed
 *  Ref      |  RX1 · knowledge/search/hybrid.py (the same fusion) ·
 *           |  knowledge/sources/dedupe.py (the same normalisation)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each store ranks its own candidates on its own scale.
 *           |  Put them in one list, best first, and say each thing
 *           |  once: two items that mean the same are one, and the one
 *           |  of higher authority stays.
 *  How      |  Reciprocal rank fusion, as Knowledge fuses its text and
 *           |  vector rankings: every store's own order counts (by the
 *           |  store's weight, and in proportion to how close the item
 *           |  is to the question, so a store's far-off second item
 *           |  never beats another store's close first), and so does
 *           |  one more ranking, by how close each item is to the
 *           |  question, made with local embeddings (fastembed, through
 *           |  Knowledge). The scales of
 *           |  the stores never have to agree, only their orders. The
 *           |  same embeddings tell duplicates: cosine at or over
 *           |  DEDUPE_COSINE, or the same normalised words (the
 *           |  normalisation of dedupe.py). Walking the list best
 *           |  first, an item joins the group it matches; the group
 *           |  keeps its best position and its member of highest
 *           |  authority (`authorityOrder` of the compiler: section,
 *           |  then the person's own words, confirmed, suggested,
 *           |  disputed, then priority, rank, newest). With no
 *           |  embeddings (none ready, or slower than its deadline)
 *           |  the closeness ranking and the duplicates are read by
 *           |  words, and the result says so.
 *  Note     |  The embedder must be on this computer: private
 *           |  candidates are embedded here too. Pure but for the
 *           |  embedder call. Never throws on an embedder fault.
 * ------------------------------------------------------------------
 */

import type { RetrievalCandidate, RetrievalStore } from '@nvx/contracts';
import { type Clock, withTimeout } from '@nvx/resilience';
import { asCandidate, sameWords } from '../context-compiler/candidates';
import { authorityOrder } from '../context-compiler/compile';
import { similarity, words } from '../memory';
import { cosine } from '../memory/neighbours';
import { logFor } from '../obs/logger';
import {
  DEDUPE_COSINE,
  DEDUPE_WORDS,
  EMBED_DEADLINE_MS,
  GLOBAL_WEIGHT,
  PLAN_PRIORITY_BOOST,
  RRF_K,
  STORE_SHARE_FLOOR,
  STORE_WEIGHT,
} from './table';
import type { Embedder } from './types';

const log = logFor('retrieval.fuse');

/** Texts are cut here before they are embedded: a model reads the start of a passage, and the cost is the length. */
const EMBED_CHARS = 1_200;

export interface FusedItem {
  c: RetrievalCandidate;
  /** The fused score: higher is better. A group's is its best member's. */
  score: number;
  /** How close it is to the question, 0 to 1: cosine by meaning, or word overlap when there are no embeddings. */
  relevance: number;
  /** 1 for the best. */
  rank: number;
}

export interface Merged {
  /** The item that was left out. */
  dropped: RetrievalCandidate;
  /** The item of higher authority that stands for both. */
  kept: string;
  how: 'same_words' | 'meaning' | 'words';
}

export interface Fused {
  items: FusedItem[];
  merged: Merged[];
  dedupe: 'meaning' | 'words';
  embedder: string | null;
}

export interface FuseInput {
  query: string;
  /** Every store's candidates, each store's best first (`ask.ts`). */
  candidates: readonly RetrievalCandidate[];
  /** On this computer only. Null: none ready; words stand in. */
  embed: Embedder | null;
  /** The plan's say in the weights: a store the model put first counts a little more (planBoost). */
  boost?: Partial<Record<RetrievalStore, number>>;
  clock?: Clock;
  deadlineMs?: number;
  cosineAt?: number;
  wordsAt?: number;
}

/** The query's and each candidate's vectors from one model, or null when they cannot be had in time. */
async function embedAll(
  a: FuseInput,
  texts: string[],
): Promise<{ model: string; q: number[]; v: number[][] } | null> {
  if (!a.embed || !texts.length) return null;
  const embed = a.embed;
  try {
    const out = await withTimeout(() => embed([a.query.slice(0, EMBED_CHARS), ...texts]), {
      ms: a.deadlineMs ?? EMBED_DEADLINE_MS,
      ...(a.clock && { clock: a.clock }),
    });
    if (out.vectors.length !== texts.length + 1 || out.vectors.some((v) => !v?.length)) return null;
    return { model: out.model, q: out.vectors[0] as number[], v: out.vectors.slice(1) };
  } catch (err) {
    log.info(
      { err_name: err instanceof Error ? err.name : 'error' },
      'no embeddings for the fusion; words stand in',
    );
    return null;
  }
}

/** The weights a plan sets: the first and second store the model named count a little more. */
export const planBoost = (priority: readonly RetrievalStore[]): Partial<Record<RetrievalStore, number>> =>
  Object.fromEntries(
    priority.slice(0, PLAN_PRIORITY_BOOST.length).map((s, i) => [s, PLAN_PRIORITY_BOOST[i]]),
  );

export async function fuse(a: FuseInput): Promise<Fused> {
  const list = [...a.candidates];
  if (!list.length) return { items: [], merged: [], dedupe: 'words', embedder: null };
  const vec = await embedAll(
    a,
    list.map((c) => c.text.slice(0, EMBED_CHARS)),
  );

  // How close each is to the question.
  const qWords = words(a.query);
  const rel = list.map((c, i) => (vec ? cosine(vec.q, vec.v[i] as number[]) : similarity(qWords, c.text)));

  // Each store's own order (the position in `candidates`), and the one made by closeness.
  const storeRank = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const c of list) {
    const n = (seen.get(c.store) ?? 0) + 1;
    seen.set(c.store, n);
    storeRank.set(c.id, n);
  }
  const byCloseness = list
    .map((c, i) => ({ c, r: rel[i] as number }))
    .sort((x, y) => y.r - x.r || x.c.id.localeCompare(y.c.id));
  const globalRank = new Map(byCloseness.map((x, i) => [x.c.id, i + 1] as const));
  const relOf = new Map(list.map((c, i) => [c.id, rel[i] as number] as const));
  const vecOf = new Map(list.map((c, i) => [c.id, vec?.v[i]] as const));

  // A store's own order earns an item its bonus in proportion to how close it is to the question, so a store's
  // second note that has nothing to do with it cannot outrank another store's first that has. (The share is
  // read between the least and most close of all the candidates, so it does not depend on the embedder's scale.)
  const lo = Math.min(...rel);
  const hi = Math.max(...rel);
  const share = (r: number) => (hi > lo ? Math.max(STORE_SHARE_FLOOR, (r - lo) / (hi - lo)) : 1);
  const scored = list.map((c, i) => ({
    c,
    score:
      (STORE_WEIGHT[c.store] * (a.boost?.[c.store] ?? 1) * share(rel[i] as number)) /
        (RRF_K + (storeRank.get(c.id) as number)) +
      GLOBAL_WEIGHT / (RRF_K + (globalRank.get(c.id) as number)),
  }));
  const asC = (c: RetrievalCandidate, score: number) => asCandidate(c, score);
  scored.sort(
    (x, y) =>
      y.score - x.score ||
      authorityOrder(asC(x.c, x.score), asC(y.c, y.score)) ||
      x.c.id.localeCompare(y.c.id),
  );

  // Say each thing once.
  type Group = { rep: RetrievalCandidate; score: number; words: Set<string>; key: string };
  const groups: Group[] = [];
  const groupOf = new Map<string, Group>();
  const merged: Merged[] = [];
  const cosineAt = a.cosineAt ?? DEDUPE_COSINE;
  const wordsAt = a.wordsAt ?? DEDUPE_WORDS;
  for (const s of scored) {
    const key = sameWords(s.c.text);
    const w = words(s.c.text);
    let hit: { g: Group; how: Merged['how'] } | null = null;
    for (const g of groups) {
      if (g.key === key) {
        hit = { g, how: 'same_words' };
        break;
      }
      const v1 = vecOf.get(s.c.id);
      const v2 = vecOf.get(g.rep.id);
      if (v1 && v2) {
        if (cosine(v1, v2) >= cosineAt) {
          hit = { g, how: 'meaning' };
          break;
        }
      } else if (similarity(w, g.words) >= wordsAt) {
        hit = { g, how: 'words' };
        break;
      }
    }
    if (!hit) {
      const g: Group = { rep: s.c, score: s.score, words: w, key };
      groups.push(g);
      groupOf.set(s.c.id, g);
      continue;
    }
    const g = hit.g;
    // The higher authority stays; the group keeps the best score of its members and the place it already had.
    const winner = authorityOrder(asC(s.c, s.score), asC(g.rep, g.score)) < 0 ? s.c : g.rep;
    const loser = winner === s.c ? g.rep : s.c;
    merged.push({ dropped: loser, kept: winner.id, how: hit.how });
    groupOf.set(s.c.id, g);
    g.rep = winner;
    g.score = Math.max(g.score, s.score);
    g.words = words(winner.text);
    g.key = sameWords(winner.text);
  }

  const items = groups.map(
    (g, i): FusedItem => ({
      c: g.rep,
      score: g.score,
      relevance: relOf.get(g.rep.id) ?? 0,
      rank: i + 1,
    }),
  );
  // An item left out earlier may have stood for a group whose face changed since: each says who stands now.
  const settled = merged.map((m) => ({ ...m, kept: (groupOf.get(m.dropped.id) as Group).rep.id }));
  return { items, merged: settled, dedupe: vec ? 'meaning' : 'words', embedder: vec?.model ?? null };
}
