/**
 * ------------------------------------------------------------------
 *  Title    |  Query client with a memory
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Come back a week later and the last thread paints from
 *           |  IndexedDB before the network answers (DESIGN.md §13.4).
 *  How      |  TanStack Query persisted through idb-keyval, without
 *           |  large or live queries and with threads cut to their
 *           |  last messages (trimForPersist). A buster
 *           |  string invalidates the cache on schema changes.
 *           |  Each query is its own record, and one is written only
 *           |  when its data changed, a moment after the last change
 *           |  of a burst (createChangePersister): an idle window
 *           |  writes nothing and has no timer for it (EF1: no writes
 *           |  at rest).
 * ------------------------------------------------------------------
 */

import { type Query, QueryClient } from '@tanstack/react-query';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import { delMany, get, getMany, setMany } from 'idb-keyval';
import { ApiCallError, OfflineError } from './api';
import { isBusFed } from './busFed';

// v3: threads are paged and the persisted cache trimmed; drops the old, oversized one.
export const CACHE_BUSTER = 'ancile-cockpit-v3';

/** How long a query's data counts as fresh before opening a screen or regaining focus asks Core again. */
const DEFAULT_STALE_MS = 30_000;

/** `'always'` once a query is older than `ms`, else the default (refetch only if invalidated). Made once per age, so options stay equal between renders. */
const ageRules = new Map<number, (q: Query) => 'always' | true>();
const olderThan = (ms: number) => {
  let rule = ageRules.get(ms);
  if (!rule) {
    rule = (q) => (Date.now() - q.state.dataUpdatedAt > ms ? 'always' : true);
    ageRules.set(ms, rule);
  }
  return rule;
};

const REFETCH_ON = ['refetchOnMount', 'refetchOnWindowFocus', 'refetchOnReconnect'] as const;

/**
 * The same freshness without the timers. TanStack Query arms one timer per mounted query to mark it stale when
 * its staleTime runs out; with dozens mounted, dozens fired at rest, each one re-rendering what listened, though
 * nobody reads "stale" from the clock. What staleness does is decide whether to refetch when a screen opens, the
 * window regains focus or the network returns, so those decisions now work out the age at that moment instead,
 * with the very numbers the query asked for, and the query's staleTime is infinite so no timer is armed. An
 * invalidation (a message from Core) still makes a query stale at once. A query a bus topic keeps fresh is stale
 * only so (lib/busFed.ts).
 *
 * This is for what a screen shows (an observer). A fetch the code asks for (a prefetch on hover) keeps the
 * staleTime it was given, since nothing arms a timer for it.
 */
function quietly<
  T extends { staleTime?: unknown; queryKey?: readonly unknown[]; _optimisticResults?: unknown },
>(options: T): T {
  const stale = options.staleTime;
  if (options._optimisticResults == null) return options;
  if (typeof stale !== 'number' || !Number.isFinite(stale) || stale <= 0) return options;
  const quiet = options as unknown as Record<string, unknown>;
  quiet.staleTime = Number.POSITIVE_INFINITY;
  if (options.queryKey && isBusFed(options.queryKey)) return options;
  const rule = olderThan(stale);
  for (const field of REFETCH_ON) {
    const was = quiet[field];
    if (was === undefined || was === true) quiet[field] = rule;
  }
  return options;
}

export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_MS,
        gcTime: 1000 * 60 * 60 * 24 * 7,
        // Retry only what a retry can fix: a transient server error. Offline
        // falls back to demo data at once; a 4xx or 501 will answer the same
        // way every time, and retrying it only delays the error screen.
        retry: (count, error) =>
          count < 2 &&
          !(error instanceof OfflineError) &&
          !(error instanceof ApiCallError && (error.status < 500 || error.status === 501)),
        refetchOnWindowFocus: true,
      },
    },
  });
  const original = client.defaultQueryOptions.bind(client);
  client.defaultQueryOptions = ((options: Parameters<typeof original>[0]) =>
    quietly(original(options))) as typeof client.defaultQueryOptions;
  return client;
}

export const queryClient = createQueryClient();

/**
 * Queries never written to IndexedDB: large, live, or cheap to ask again.
 * Writing them meant serialising megabytes on every change (a long Claude
 * Code thread, a source's text) for a cache nobody reads from.
 */
const NOT_PERSISTED = new Set([
  'tree',
  'budget',
  'sources',
  'source',
  'source-content',
  'claude-code',
  'system-health',
  // Whether Core started: asked fresh on every load.
  'startup',
  // The meaning-search re-embed and its choices (SR4): live, so a job that ended is never shown running.
  'embeddings',
]);
/** Threads kept for an instant first paint: the most recent few, their last messages only. */
export const PERSIST_THREADS = 8;
export const PERSIST_THREAD_TAIL = 20;
/** One query larger than this (characters) is not kept; the whole cache stops at the second figure. */
export const PERSIST_QUERY_MAX = 300_000;
export const PERSIST_TOTAL_MAX = 4_000_000;

/** Whether a query may be persisted at all (the provider's shouldDehydrateQuery). */
export function persistable(queryKey: readonly unknown[], status: string): boolean {
  if (status !== 'success') return false;
  const head = queryKey[0];
  return typeof head !== 'string' || !NOT_PERSISTED.has(head);
}

type Dehydrated = PersistedClient['clientState']['queries'][number];
interface ThreadLike {
  messages?: unknown[];
  cursor?: string | null;
  hasMore?: boolean;
}

/**
 * What is written: thread queries cut to their last messages (the rest
 * loads again on open), only the most recent threads, nothing oversized,
 * and the newest queries first until the total cap.
 */
export function trimForPersist(client: PersistedClient): PersistedClient {
  const threads = client.clientState.queries
    .filter((q) => q.queryKey[0] === 'thread')
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .slice(0, PERSIST_THREADS);
  const keepThreads = new Set(threads);
  const out: { q: Dehydrated; size: number }[] = [];
  for (const q of client.clientState.queries) {
    if (!persistable(q.queryKey, q.state.status)) continue;
    let next = q;
    if (q.queryKey[0] === 'thread') {
      if (!keepThreads.has(q)) continue;
      const data = q.state.data as ThreadLike | undefined;
      const msgs = data?.messages;
      if (Array.isArray(msgs) && msgs.length > PERSIST_THREAD_TAIL) {
        const tail = msgs.slice(-PERSIST_THREAD_TAIL) as { id?: string }[];
        next = {
          ...q,
          state: {
            ...q.state,
            data: { ...data, messages: tail, cursor: tail[0]?.id ?? null, hasMore: true },
          },
        };
      }
    }
    const size = JSON.stringify(next.state.data ?? null).length;
    if (size > PERSIST_QUERY_MAX) continue;
    out.push({ q: next, size });
  }
  out.sort((a, b) => b.q.state.dataUpdatedAt - a.q.state.dataUpdatedAt);
  let total = 0;
  const queries: Dehydrated[] = [];
  for (const { q, size } of out) {
    if (total + size > PERSIST_TOTAL_MAX) continue;
    total += size;
    queries.push(q);
  }
  return { ...client, clientState: { ...client.clientState, queries } };
}

/** What the persister needs of a store of records: IndexedDB through idb-keyval in the app, a map in tests. */
export interface RecordStore {
  get(key: string): Promise<string | undefined>;
  getMany(keys: string[]): Promise<(string | undefined)[]>;
  setMany(entries: [string, string][]): Promise<void>;
  delMany(keys: string[]): Promise<void>;
}

const idbStore: RecordStore = {
  get: (key) => get<string>(key),
  getMany: (keys) => getMany<string>(keys),
  setMany: (entries) => setMany(entries),
  delMany: (keys) => delMany(keys),
};

/** The one record the cache used to be, before each query had its own (removed the first time it is read). */
const LEGACY_KEYS = ['nvx.ancile.query'];
const RECORD_PREFIX = 'nvx.ancile.q:';
const INDEX_KEY = 'nvx.ancile.q.index';
/** A change waits this long for the next one, so a burst (a streaming answer) is one write. */
const PERSIST_DELAY_MS = 1_500;
/** But never longer than this from the first change of a burst, so a long stream still reaches the disk. */
const PERSIST_MAX_WAIT_MS = 15_000;

type Persisted = PersistedClient['clientState']['queries'][number];

/**
 * Write the cache when it changes, and only what changed.
 *
 * The cache used to be one record, rewritten whole after every cache event (a refetch that found nothing new
 * is one): an idle window wrote hundreds of kilobytes a minute. Now each query is its own record. A call to
 * persistClient (one per cache event) first asks whether the data of any query that qualifies is not what was
 * last written; if not, it does nothing at all, and no timer is set. If so, one timer is set for the burst,
 * and when it fires only the records that changed are written, and records that are no longer kept are
 * removed. A store that refuses is ignored: the cache is a convenience.
 */
export function createChangePersister(opts: {
  store: RecordStore;
  /** How long a change waits for the next one. */
  delayMs?: number;
  /** Keys of an earlier layout, removed when the cache is first read. */
  legacy?: readonly string[];
}): Persister & { flush(): Promise<void> } {
  const { store } = opts;
  const delayMs = opts.delayMs ?? PERSIST_DELAY_MS;
  /** The data each record on disk was written from (or restored as), by query hash. */
  const onDisk = new Map<string, unknown>();
  /** The queries as the last event described them; the next event is compared with this. */
  let seen = new Map<string, { data: unknown; status: string }>();
  let waiting: PersistedClient | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** When the burst now waiting began. */
  let since = 0;
  let writing: Promise<void> = Promise.resolve();

  const sourceOf = (client: PersistedClient) => {
    const out = new Map<string, Persisted>();
    for (const q of client.clientState.queries)
      if (persistable(q.queryKey, q.state.status)) out.set(q.queryHash, q);
    return out;
  };

  const write = async (client: PersistedClient) => {
    const source = sourceOf(client);
    const kept = trimForPersist(client).clientState.queries;
    const keptHashes = new Set(kept.map((q) => q.queryHash));
    const changed = kept.filter((q) => onDisk.get(q.queryHash) !== source.get(q.queryHash)?.state.data);
    const gone = [...onDisk.keys()].filter((h) => !keptHashes.has(h));
    if (changed.length === 0 && gone.length === 0) return;
    try {
      if (gone.length) await store.delMany(gone.map((h) => RECORD_PREFIX + h));
      await store.setMany([
        ...changed.map((q): [string, string] => [RECORD_PREFIX + q.queryHash, JSON.stringify(q)]),
        [
          INDEX_KEY,
          JSON.stringify({ buster: client.buster, timestamp: client.timestamp, hashes: [...keptHashes] }),
        ],
      ]);
      for (const h of gone) onDisk.delete(h);
      for (const q of changed) onDisk.set(q.queryHash, source.get(q.queryHash)?.state.data);
    } catch {
      /* the cache is a convenience: try again with the next change */
    }
  };

  const flushNow = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    since = 0;
    const next = waiting;
    waiting = null;
    if (next) writing = writing.then(() => write(next)).catch(() => undefined);
    return writing;
  };

  return {
    persistClient(client) {
      // Is any query that qualifies different from the last time? Most events (a fetch starting or ending, a
      // refetch that found the same data, a new timestamp) are not, and cost nothing here.
      const now = new Map<string, { data: unknown; status: string }>();
      for (const [hash, q] of sourceOf(client)) now.set(hash, { data: q.state.data, status: q.state.status });
      let differs = now.size !== seen.size;
      if (!differs)
        for (const [hash, q] of now) {
          const before = seen.get(hash);
          if (!before || before.data !== q.data || before.status !== q.status) {
            differs = true;
            break;
          }
        }
      if (!differs) return;
      seen = now;
      waiting = client;
      // A pause after the last change of a burst, but not past the longest wait from its first.
      const at = Date.now();
      since ||= at;
      if (timer) clearTimeout(timer);
      timer = setTimeout(
        () => void flushNow(),
        Math.max(0, Math.min(delayMs, since + PERSIST_MAX_WAIT_MS - at)),
      );
    },
    async restoreClient() {
      try {
        if (opts.legacy?.length) void store.delMany([...opts.legacy]).catch(() => undefined);
        const raw = await store.get(INDEX_KEY);
        if (!raw) return undefined;
        const index = JSON.parse(raw) as { buster: string; timestamp: number; hashes: string[] };
        const records = await store.getMany(index.hashes.map((h) => RECORD_PREFIX + h));
        const queries: Persisted[] = [];
        for (const r of records) {
          if (typeof r !== 'string') continue;
          try {
            queries.push(JSON.parse(r) as Persisted);
          } catch {
            /* one damaged record is dropped, not the rest */
          }
        }
        // What was restored is what is on disk: the cache hydrated from it reports the same data, and that is not a change.
        for (const q of queries) onDisk.set(q.queryHash, q.state.data);
        seen = new Map(queries.map((q) => [q.queryHash, { data: q.state.data, status: q.state.status }]));
        return {
          buster: index.buster,
          timestamp: index.timestamp,
          clientState: { mutations: [], queries },
        };
      } catch {
        return undefined;
      }
    },
    async removeClient() {
      try {
        const keys = [...onDisk.keys()].map((h) => RECORD_PREFIX + h);
        await store.delMany([...keys, INDEX_KEY]);
      } catch {
        /* nothing more to do */
      }
      onDisk.clear();
      seen = new Map();
    },
    flush: flushNow,
  };
}

export const persister = createChangePersister({ store: idbStore, legacy: LEGACY_KEYS });

// A change made just before the window closes is written now, not after the pause.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void persister.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void persister.flush();
  });
}
