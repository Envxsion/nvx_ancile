/**
 * ------------------------------------------------------------------
 *  Title    |  One cache for results and pages
 *  Ref      |  WB2 §3 (Caching) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Fact check, chat, flows and Keystone ask the same
 *           |  questions and read the same pages: one cache answers
 *           |  all of them, so an engine is asked once and a page is
 *           |  fetched once.
 *  How      |  Least recently used, capped by entries and by bytes.
 *           |  Results are keyed by engine, kind and normalised query,
 *           |  and kept within each engine's licence (Brave never,
 *           |  Mojeek an hour). Pages are keyed by normalised address,
 *           |  kept an hour, and revalidated by their ETag after that
 *           |  (a stale page with an ETag is kept a day for it).
 *  Note     |  In memory, per Core process. TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

export interface Cached<T> {
  value: T;
  /** Past its lifetime: usable only to revalidate (pages with an ETag). */
  stale: boolean;
  etag: string | null;
}

interface Entry {
  value: unknown;
  expires: number;
  /** Kept past `expires` until this, to revalidate. */
  keepUntil: number;
  etag: string | null;
  bytes: number;
}

/** TODO(phase-6): Pro seam. */
export interface CacheStore {
  get(key: string): Promise<{ value: unknown; etag: string | null; expires: number } | undefined>;
  set(key: string, value: unknown, expires: number, etag: string | null): Promise<void>;
}

export const CACHE_LIMITS = { maxEntries: 4_000, maxBytes: 48 * 1024 * 1024 } as const;

const sizeOf = (v: unknown): number => {
  try {
    return JSON.stringify(v)?.length ?? 0;
  } catch {
    return 1_000;
  }
};

export class SearchCache {
  private readonly map = new Map<string, Entry>();
  private bytes = 0;

  constructor(private readonly opts: { maxEntries?: number; maxBytes?: number; now?: () => number } = {}) {}

  private get now() {
    return (this.opts.now ?? Date.now)();
  }

  get<T>(key: string): Cached<T> | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    const t = this.now;
    if (t >= e.keepUntil) {
      this.drop(key, e);
      return undefined;
    }
    // Most recently used goes to the end.
    this.map.delete(key);
    this.map.set(key, e);
    return { value: e.value as T, stale: t >= e.expires, etag: e.etag };
  }

  /** Keep `value` for `ttlMs` (0: not at all). With an ETag it stays a day longer, to revalidate. */
  set(key: string, value: unknown, ttlMs: number, etag: string | null = null): void {
    if (ttlMs <= 0) return;
    const old = this.map.get(key);
    if (old) this.drop(key, old);
    const bytes = sizeOf(value) + key.length;
    const maxBytes = this.opts.maxBytes ?? CACHE_LIMITS.maxBytes;
    if (bytes > maxBytes / 4) return;
    const expires = this.now + ttlMs;
    this.map.set(key, { value, expires, keepUntil: etag ? expires + 86_400_000 : expires, etag, bytes });
    this.bytes += bytes;
    const maxEntries = this.opts.maxEntries ?? CACHE_LIMITS.maxEntries;
    for (const [k, e] of this.map) {
      if (this.map.size <= maxEntries && this.bytes <= maxBytes) break;
      this.drop(k, e);
    }
  }

  /** The page did not change (304): its lifetime starts again. */
  refresh(key: string, ttlMs: number): void {
    const e = this.map.get(key);
    if (!e) return;
    e.expires = this.now + ttlMs;
    e.keepUntil = e.etag ? e.expires + 86_400_000 : e.expires;
  }

  private drop(key: string, e: Entry): void {
    this.map.delete(key);
    this.bytes -= e.bytes;
  }

  stats(): { entries: number; bytes: number } {
    return { entries: this.map.size, bytes: this.bytes };
  }

  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }
}
