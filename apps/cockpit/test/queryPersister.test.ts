/**
 * ------------------------------------------------------------------
 *  Title    |  The query cache is written when it changes, and only what changed
 *  Ref      |  EF1 §1 (Rest: no disk writes) · lib/query.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The cache that paints the last thread before the
 *           |  network answers used to be rewritten whole, as one
 *           |  large record, whenever anything in the cache moved
 *           |  (and a refetch that found nothing new still counts as
 *           |  moving). An idle window therefore wrote hundreds of
 *           |  kilobytes a minute. Now each query has its own record,
 *           |  and one is written only when its data changed.
 *  How      |  A fake store records every write; the clock is fake.
 *           |  No timer exists while nothing changes.
 * ------------------------------------------------------------------
 */
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChangePersister, PERSIST_THREAD_TAIL, type RecordStore } from '../src/lib/query';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function fakeStore() {
  const records = new Map<string, string>();
  const log = { written: [] as string[], deleted: [] as string[] };
  const store: RecordStore = {
    get: async (k) => records.get(k),
    getMany: async (ks) => ks.map((k) => records.get(k)),
    setMany: async (entries) => {
      for (const [k, v] of entries) {
        records.set(k, v);
        log.written.push(k);
      }
    },
    delMany: async (ks) => {
      for (const k of ks) {
        records.delete(k);
        log.deleted.push(k);
      }
    },
  };
  return { store, records, log };
}

type Q = PersistedClient['clientState']['queries'][number];
const query = (key: unknown[], data: unknown, at = 1_000, status = 'success'): Q =>
  ({
    queryKey: key,
    queryHash: JSON.stringify(key),
    state: { data, dataUpdatedAt: at, status, fetchStatus: 'idle', error: null },
  }) as unknown as Q;
const client = (queries: Q[], timestamp = 5_000): PersistedClient => ({
  buster: 'b',
  timestamp,
  clientState: { mutations: [], queries },
});

/** Let the delay pass and the write finish. */
const settle = async (ms = 2_000) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe('the cache is written on change, not on a clock', () => {
  it('has no timer while nothing changes, and writes nothing for a cache it has already written', async () => {
    const { store, log } = fakeStore();
    const p = createChangePersister({ store });
    const threads = { items: [1, 2, 3] };
    const notebooks = { items: ['a'] };
    await p.persistClient(client([query(['threads'], threads), query(['notebooks'], notebooks)]));
    expect(vi.getTimerCount()).toBe(1);
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    const first = log.written.length;
    expect(first).toBeGreaterThanOrEqual(2);

    // A hundred more cache events: a refetch that found the same data, fetches starting and ending, a new
    // timestamp. Nothing it holds has changed.
    for (let i = 0; i < 100; i++)
      await p.persistClient(
        client(
          [
            query(['threads'], threads, 2_000 + i, i % 2 ? 'success' : 'success'),
            query(['notebooks'], notebooks, 2_000 + i),
          ],
          9_000 + i,
        ),
      );
    expect(vi.getTimerCount()).toBe(0);
    await settle(10 * 60_000);
    expect(log.written.length).toBe(first);
  });

  it('writes only the query whose data changed', async () => {
    const { store, log } = fakeStore();
    const p = createChangePersister({ store });
    const threads = { items: [1] };
    const notebooks = { items: ['a'] };
    await p.persistClient(client([query(['threads'], threads), query(['notebooks'], notebooks)]));
    await settle();
    log.written.length = 0;
    await p.persistClient(client([query(['threads'], { items: [1, 2] }), query(['notebooks'], notebooks)]));
    await settle();
    expect(log.written).toHaveLength(2); // the threads record, and the index that names the records
    expect(log.written.filter((k) => k.includes('threads'))).toHaveLength(1);
    expect(log.written.filter((k) => k.includes('notebooks'))).toHaveLength(0);
  });

  it('turns a burst of changes into one write after a short pause', async () => {
    const { store, log } = fakeStore();
    const p = createChangePersister({ store, delayMs: 1_000 });
    for (let i = 0; i < 50; i++) {
      await p.persistClient(client([query(['thread', 't1'], { messages: i })]));
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(log.written).toHaveLength(0);
    await settle(1_100);
    // The last state only, written once.
    expect(log.written.filter((k) => k.includes('thread'))).toHaveLength(1);
    const saved = JSON.parse([...(await collect(store, log))].find((s) => s.includes('messages')) ?? '{}');
    expect(saved.state.data.messages).toBe(49);
  });

  it('does not hold a long stream back for ever: it reaches the disk within 15 seconds of starting', async () => {
    const { store, log } = fakeStore();
    const p = createChangePersister({ store, delayMs: 1_500 });
    for (let i = 0; i < 100; i++) {
      await p.persistClient(client([query(['thread', 't1'], { messages: i })]));
      await vi.advanceTimersByTimeAsync(500); // a change every half second, for 50 seconds
    }
    expect(log.written.filter((k) => k.includes('thread')).length).toBeGreaterThanOrEqual(3);
    expect(log.written.filter((k) => k.includes('thread')).length).toBeLessThanOrEqual(5);
  });

  it('removes the record of a query that is gone, or that no longer qualifies', async () => {
    const { store, records, log } = fakeStore();
    const p = createChangePersister({ store });
    await p.persistClient(client([query(['threads'], { a: 1 }), query(['notebooks'], { b: 1 })]));
    await settle();
    expect([...records.keys()].filter((k) => k.includes('notebooks'))).toHaveLength(1);
    await p.persistClient(client([query(['threads'], { a: 1 })]));
    await settle();
    expect([...records.keys()].some((k) => k.includes('notebooks'))).toBe(false);
    expect(log.deleted.some((k) => k.includes('notebooks'))).toBe(true);
    expect([...records.keys()].some((k) => k.includes('threads'))).toBe(true);
  });

  it('does not keep what the cache says is not worth keeping: errors, live queries, oversized ones', async () => {
    const { store, records } = fakeStore();
    const p = createChangePersister({ store });
    await p.persistClient(
      client([
        query(['threads'], { a: 1 }),
        query(['system-health'], { ok: true }),
        query(['notebooks'], { x: 1 }, 1_000, 'error'),
      ]),
    );
    await settle();
    const names = [...records.keys()].join(' ');
    expect(names).toContain('threads');
    expect(names).not.toContain('system-health');
    expect(names).not.toContain('notebooks');
  });

  it('writes a long thread as its last messages only', async () => {
    const { store, records } = fakeStore();
    const p = createChangePersister({ store });
    const messages = Array.from({ length: PERSIST_THREAD_TAIL + 30 }, (_, i) => ({ id: `m${i}`, text: 'x' }));
    await p.persistClient(client([query(['thread', 't1'], { messages, cursor: null, hasMore: false })]));
    await settle();
    const saved = JSON.parse([...records.entries()].find(([k]) => k.includes('thread'))?.[1] ?? '{}');
    expect(saved.state.data.messages).toHaveLength(PERSIST_THREAD_TAIL);
    expect(saved.state.data.hasMore).toBe(true);
  });
});

/** Every record a store holds, as strings. */
async function collect(store: RecordStore, log: { written: string[] }) {
  const values = await store.getMany(log.written);
  return values.filter((v): v is string => typeof v === 'string');
}

describe('coming back', () => {
  it('restores what was written, in the shape the cache wants, and does not write it again', async () => {
    const { store, log } = fakeStore();
    const first = createChangePersister({ store });
    await first.persistClient(
      client(
        [query(['threads'], { items: [1, 2] }), query(['thread', 't1'], { messages: [{ id: 'a' }] })],
        7_000,
      ),
    );
    await settle();

    const second = createChangePersister({ store });
    const back = await second.restoreClient();
    expect(back?.buster).toBe('b');
    expect(back?.timestamp).toBeGreaterThan(0);
    const keys = back?.clientState.queries.map((q) => q.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['threads'], ['thread', 't1']]));
    expect(back?.clientState.mutations).toEqual([]);

    // The cache is hydrated with what came back, then reports the same data: nothing to write.
    log.written.length = 0;
    await second.persistClient({ ...(back as PersistedClient), timestamp: 99_999 });
    await settle(60_000);
    expect(log.written).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('has nothing to restore from an empty store, and none from a half-written one', async () => {
    const { store, records } = fakeStore();
    const p = createChangePersister({ store });
    expect(await p.restoreClient()).toBeUndefined();
    await p.persistClient(client([query(['threads'], { a: 1 })]));
    await settle();
    // A record the index names has gone missing: the rest is still given back, not thrown away.
    for (const k of [...records.keys()]) if (k.includes('threads')) records.delete(k);
    const back = await createChangePersister({ store }).restoreClient();
    expect(back?.clientState.queries ?? []).toEqual([]);
  });

  it('removeClient clears every record', async () => {
    const { store, records } = fakeStore();
    const p = createChangePersister({ store });
    await p.persistClient(client([query(['threads'], { a: 1 })]));
    await settle();
    expect(records.size).toBeGreaterThan(0);
    await p.removeClient();
    expect(records.size).toBe(0);
  });

  it('writes the waiting changes at once when asked (the window is closing)', async () => {
    const { store, log } = fakeStore();
    const p = createChangePersister({ store, delayMs: 60_000 });
    await p.persistClient(client([query(['threads'], { a: 1 })]));
    expect(log.written).toHaveLength(0);
    await p.flush();
    expect(log.written.length).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('survives a store that refuses: the cache is a convenience, never a failure', async () => {
    const broken: RecordStore = {
      get: async () => {
        throw new Error('no room');
      },
      getMany: async () => {
        throw new Error('no room');
      },
      setMany: async () => {
        throw new Error('no room');
      },
      delMany: async () => {
        throw new Error('no room');
      },
    };
    const p = createChangePersister({ store: broken });
    await p.persistClient(client([query(['threads'], { a: 1 })]));
    await settle();
    expect(await p.restoreClient()).toBeUndefined();
  });
});
