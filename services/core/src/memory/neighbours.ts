/**
 * ------------------------------------------------------------------
 *  Title    |  Memory neighbours by meaning
 *  Ref      |  DESIGN.md §6.3 · plan row M7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find the entries closest in meaning to a statement, so
 *           |  reconciling ("is this already remembered?") is not
 *           |  fooled by different words for the same thing.
 *  How      |  An injected embedder turns texts into vectors; entry
 *           |  vectors are cached by text, so an unchanged entry is
 *           |  embedded once. The score is the larger of cosine and
 *           |  word overlap. Embedder missing, offline or wrong: word
 *           |  overlap alone, silently, per call (never an error).
 *           |  Very short entries (under four words) carry too little
 *           |  meaning for a vector, so they use word overlap only.
 *  Note     |  A VectorStore (core.memory_entries.embedding) keeps
 *           |  vectors across restarts, keyed by the model that made them.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { similarity, words } from './index';

/** Vectors and the model that made them (a vector of one model never stands in for another's). */
export type Embedder = (texts: string[]) => Promise<{ model: string; vectors: number[][] }>;

/** Where vectors outlive a restart (core.memory_entries.embedding). Failures here are never fatal. */
export interface VectorStore {
  load(texts: string[], model: string): Promise<Map<string, number[]>>;
  save(model: string, items: { text: string; vec: number[] }[]): Promise<void>;
}

export interface Neighbour<T> {
  item: T;
  score: number;
  /** How it was scored: by meaning, or by words only. */
  by: 'meaning' | 'words';
}

const SHORT_WORDS = 4;
const CACHE_MAX = 2000;

export function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? Math.max(0, dot / Math.sqrt(na * nb)) : 0;
}

export class Neighbours {
  private readonly cache = new Map<string, number[]>();
  /** Set after an embedder failure, so a quiet stretch does not retry on every call. */
  private downUntil = 0;

  constructor(
    private readonly embed: Embedder | null,
    private readonly now: () => number = Date.now,
    private readonly retryMs = 60_000,
    private readonly store: VectorStore | null = null,
  ) {}

  private model = '';

  /** RX1: the model that made the vectors last used ('' before any), so a candidate can say what scored it. */
  get embedderId(): string {
    return this.model;
  }

  private key(text: string): string {
    return createHash('sha1').update(text).digest('hex');
  }

  /** Vectors for the query and the entries: memory cache, then the store, then the model. Throws when the model does. */
  private async vectors(query: string, texts: string[]): Promise<number[][]> {
    const embed = this.embed as Embedder;
    const q = await embed([query]);
    if (q.vectors.length !== 1) throw new Error('embedder returned the wrong number of vectors');
    if (q.model !== this.model) {
      this.cache.clear();
      this.model = q.model;
    }
    let missing = [...new Set(texts.filter((t) => !this.cache.has(this.key(t))))];
    const remember = (t: string, v: number[]) => {
      if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
      this.cache.set(this.key(t), v);
    };
    if (missing.length && this.store) {
      const found = await this.store.load(missing, q.model).catch(() => new Map<string, number[]>());
      for (const [t, v] of found) remember(t, v);
      missing = missing.filter((t) => !this.cache.has(this.key(t)));
    }
    if (missing.length) {
      const out = await embed(missing);
      if (out.vectors.length !== missing.length || out.model !== q.model)
        throw new Error('embedder returned the wrong vectors');
      for (const [i, t] of missing.entries()) remember(t, out.vectors[i] as number[]);
      const items = missing.map((t, i) => ({ text: t, vec: out.vectors[i] as number[] }));
      await this.store?.save(q.model, items).catch(() => undefined);
    }
    return [q.vectors[0] as number[], ...texts.map((t) => this.cache.get(this.key(t)) ?? [])];
  }

  /** The `limit` closest items to `query` that score over `min`, best first. */
  async nearest<T>(
    query: string,
    pool: readonly T[],
    text: (item: T) => string,
    opts: { limit?: number; min?: number } = {},
  ): Promise<Neighbour<T>[]> {
    const q = words(query);
    const byWords = pool.map((item) => ({ item, score: similarity(q, text(item)), by: 'words' as const }));
    let scored: Neighbour<T>[] = byWords;
    if (this.embed && this.now() >= this.downUntil && words(query).size >= SHORT_WORDS) {
      try {
        const long = pool.filter((i) => words(text(i)).size >= SHORT_WORDS);
        const vecs = await this.vectors(query, long.map(text));
        const qv = vecs[0] as number[];
        const vecOf = new Map(long.map((item, i) => [item, vecs[i + 1] as number[]]));
        scored = byWords.map((w) => {
          const v = vecOf.get(w.item);
          if (!v) return w;
          const c = cosine(qv, v);
          return c > w.score ? { item: w.item, score: c, by: 'meaning' as const } : w;
        });
      } catch {
        // Offline or refused: words only, and do not ask again for a minute.
        this.downUntil = this.now() + this.retryMs;
      }
    }
    return scored
      .filter((n) => n.score > (opts.min ?? 0))
      .sort((a, b) => b.score - a.score)
      .slice(0, opts.limit ?? 10);
  }
}
