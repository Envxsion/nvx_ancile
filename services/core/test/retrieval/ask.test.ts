/**
 * ------------------------------------------------------------------
 *  Title    |  Asking the planned stores, each within its deadline (RX1)
 *  Ref      |  retrieval/ask.ts · retrieval/errors.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A store that is slow or down is left out and the answer
 *           |  comes from the rest, and the receipt says which store
 *           |  and why, in an error's words. A store the plan left out
 *           |  or a scope keeps out is not asked.
 *  How      |  Adapters are stubs; the clock is a ManualClock, so a
 *           |  slow store is one that never answers until time moves.
 * ------------------------------------------------------------------
 */

import { RETRIEVAL_STORES, type RetrievalPlan, type RetrievalStore } from '@nvx/contracts';
import { ManualClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { askStores, capStore } from '../../src/retrieval/ask';
import { STORE_DEADLINE_MS } from '../../src/retrieval/table';
import type { StoreAdapter } from '../../src/retrieval/types';
import { candidate } from './support';

const plan = (stores: RetrievalStore[]): RetrievalPlan => ({
  stores,
  priority: [],
  multi_hop: false,
  by: 'fallback',
  reason: 'no_local_model',
  model: null,
  ms: 0,
});

const ctx = {
  query: 'q',
  workspaceId: 'ws',
  notebookId: 'nb',
  threadId: 'thr',
  taskClass: 'chat.default',
  modelIds: [],
  localOnly: false,
  isPrivate: async () => false,
};

const gives = (store: RetrievalStore, n = 2): StoreAdapter => ({
  store,
  ask: async () =>
    Array.from({ length: n }, (_, i) =>
      candidate(store, `${store}${i}`, `${store} item ${i}`, { score: 1 - i / 10 }),
    ),
});
const never = (store: RetrievalStore): StoreAdapter => ({ store, ask: () => new Promise(() => {}) });
const throws = (store: RetrievalStore): StoreAdapter => ({
  store,
  ask: async () => {
    throw new Error('connection refused');
  },
});

const adapters = (...a: StoreAdapter[]) => new Map(a.map((x) => [x.store, x] as const));
const by = (outs: Awaited<ReturnType<typeof askStores>>['outcomes'], s: RetrievalStore) =>
  outs.find((o) => o.store === s) as (typeof outs)[number];

describe('every planned store is asked', () => {
  it('gives each store a line, in the contract order, and every candidate it found', async () => {
    const r = await askStores({
      plan: plan([...RETRIEVAL_STORES]),
      adapters: adapters(...RETRIEVAL_STORES.map((s) => gives(s))),
      ctx,
    });
    expect(r.outcomes.map((o) => o.store)).toEqual([...RETRIEVAL_STORES]);
    expect(r.outcomes.every((o) => o.asked && o.found === 2 && o.skip === null && o.error === null)).toBe(
      true,
    );
    expect(r.candidates).toHaveLength(10);
  });

  it('says why a store was not asked: left out by the plan, kept out by a scope, or not here', async () => {
    const r = await askStores({
      plan: plan(['memory', 'threads']),
      adapters: adapters(gives('memory'), gives('threads'), gives('skills'), gives('signals')),
      denied: new Set<RetrievalStore>(['threads']),
      ctx,
    });
    expect(by(r.outcomes, 'memory')).toMatchObject({ asked: true, skip: null });
    expect(by(r.outcomes, 'threads')).toMatchObject({ asked: false, skip: 'scope' });
    expect(by(r.outcomes, 'skills')).toMatchObject({ asked: false, skip: 'not_planned' });
    expect(by(r.outcomes, 'sources')).toMatchObject({ asked: false, skip: 'not_applicable' });
    expect(r.candidates.map((c) => c.store)).toEqual(['memory', 'memory']);
  });
});

describe('a store that is slow or down is left out and the answer comes from the rest', () => {
  it('a slow store: after its own deadline, with the error the person can read', async () => {
    const clock = new ManualClock();
    const p = askStores({
      plan: plan([...RETRIEVAL_STORES]),
      adapters: adapters(gives('memory'), never('threads'), gives('skills')),
      ctx,
      clock,
    });
    await clock.advance(STORE_DEADLINE_MS.threads + 1);
    const r = await p;
    expect(by(r.outcomes, 'threads')).toMatchObject({
      asked: false,
      found: 0,
      skip: 'deadline',
      error: { code: 'retrieval.store_slow' },
    });
    expect(by(r.outcomes, 'threads').error?.title).toMatch(/Other threads took too long/);
    expect(by(r.outcomes, 'threads').error?.hint).toMatch(/Ask again/);
    // The rest answered.
    expect(r.candidates.map((c) => c.store).sort()).toEqual(['memory', 'memory', 'skills', 'skills']);
  });

  it('each store has its own deadline: a store inside its time is kept while a slower one is not', async () => {
    const clock = new ManualClock();
    const takesASecond: StoreAdapter = {
      store: 'sources',
      ask: async () => {
        await clock.sleep(1_000);
        return [candidate('sources', 's1', 'a passage')];
      },
    };
    const p = askStores({
      plan: plan(['sources', 'signals']),
      adapters: adapters(takesASecond, never('signals')),
      ctx,
      clock,
    });
    // Past the signals deadline (200 ms) while sources is still working, well inside its own 6,000 ms.
    await clock.advance(STORE_DEADLINE_MS.signals + 1);
    await clock.advance(1_000);
    const r = await p;
    expect(by(r.outcomes, 'sources')).toMatchObject({ asked: true, found: 1 });
    expect(by(r.outcomes, 'signals')).toMatchObject({ asked: false, skip: 'deadline' });
  });

  it('a store that throws: unavailable, with its own error, and it never reaches the caller', async () => {
    const r = await askStores({
      plan: plan([...RETRIEVAL_STORES]),
      adapters: adapters(gives('memory'), throws('sources')),
      ctx,
    });
    expect(by(r.outcomes, 'sources')).toMatchObject({
      asked: false,
      skip: 'unavailable',
      error: { code: 'retrieval.store_unavailable' },
    });
    expect(by(r.outcomes, 'memory').asked).toBe(true);
    // Nothing in the receipt line holds what the store said.
    expect(JSON.stringify(r.outcomes)).not.toMatch(/connection refused/);
  });

  it('all stores together answer to one parent deadline, whatever each one is allowed', async () => {
    const clock = new ManualClock();
    const p = askStores({
      plan: plan(['sources']),
      adapters: adapters(never('sources')),
      deadlines: { sources: 60_000 },
      totalMs: 1_000,
      ctx,
      clock,
    });
    await clock.advance(1_001);
    expect(by((await p).outcomes, 'sources')).toMatchObject({ skip: 'deadline' });
  });
});

describe('what one store may hand back is capped, best first', () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    candidate('threads', `m${i}`, 'x'.repeat(400), { score: i }),
  );

  it('by count', () => {
    const got = capStore(many, 12, Number.POSITIVE_INFINITY);
    expect(got).toHaveLength(12);
    expect(got[0]?.score).toBe(29);
  });

  it('by tokens, and the best one always goes in', () => {
    const got = capStore(many, 12, 250);
    expect(got.map((c) => c.score)).toEqual([29, 28]);
    expect(capStore(many, 12, 1)).toHaveLength(1);
  });

  it('the asked store is held to its cap even when it hands back more', async () => {
    const r = await askStores({
      plan: plan(['threads']),
      adapters: adapters({ store: 'threads', ask: async () => many }),
      ctx,
    });
    expect(by(r.outcomes, 'threads').found).toBeLessThanOrEqual(12);
  });
});
