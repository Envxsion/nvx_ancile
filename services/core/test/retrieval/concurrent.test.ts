/**
 * ------------------------------------------------------------------
 *  Title    |  Planning adds no wait, and Stop reaches the stores (RX1)
 *  Ref      |  retrieval/cross.ts · retrieval/ask.ts ·
 *           |  context-compiler/retrieve.ts (`CrossCache.hold`)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The planner and every store that stays on this
 *           |  computer and costs nothing start together. A turn waits
 *           |  for retrieval no longer than its slowest store's
 *           |  deadline plus PLAN_WAIT_MS, however slow the planner is;
 *           |  a plan that comes late is dropped and the receipt says
 *           |  so; a store that may cost money or leave the computer
 *           |  is never asked early; stopping a turn gives up what is
 *           |  open, and one model's Stop never cuts another's stores.
 *  How      |  A ManualClock stands for time, so "1.5 seconds" is a
 *           |  clock moved, not a wait. `drive` moves it a millisecond
 *           |  at a time and says when a promise settled.
 * ------------------------------------------------------------------
 */

import type { RetrievalStore } from '@nvx/contracts';
import { ManualClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { CrossCache, type Run } from '../../src/context-compiler/retrieve';
import { ContextCompiler } from '../../src/context-compiler/service';
import { MemoryReceiptStore } from '../../src/context-compiler/store';
import { fakeModel } from '../../src/gateway/fake';
import { Neighbours } from '../../src/memory/neighbours';
import { DEFAULT_MEMORY_CONFIG } from '../../src/memory/service';
import { memoryAdapter } from '../../src/retrieval/adapters/memory';
import { signalsAdapter } from '../../src/retrieval/adapters/signals';
import { skillsAdapter } from '../../src/retrieval/adapters/skills';
import { sourcesAdapter } from '../../src/retrieval/adapters/sources';
import { threadsAdapter } from '../../src/retrieval/adapters/threads';
import { type CrossAsk, CrossRetriever } from '../../src/retrieval/cross';
import { planBoost } from '../../src/retrieval/fuse';
import type { PlannerModel } from '../../src/retrieval/plan';
import { PLAN_WAIT_MS, STORE_DEADLINE_MS } from '../../src/retrieval/table';
import type { AskContext, StoreAdapter, StoreReach } from '../../src/retrieval/types';
import { candidate, hashEmbedder } from './support';

/** Move the clock a millisecond at a time until the promise settles; say when. */
async function drive<T>(
  clock: ManualClock,
  p: Promise<T>,
  limitMs = 20_000,
): Promise<{ value: T; at: number }> {
  let done = false;
  let value: T | undefined;
  void p.then((v) => {
    done = true;
    value = v;
  });
  while (!done && clock.now() < limitMs) {
    await new Promise<void>((r) => setImmediate(r));
    if (done) break;
    await clock.advance(1);
  }
  if (!done) throw new Error(`still waiting after ${clock.now()} ms`);
  return { value: value as T, at: clock.now() };
}

const ask = (over: Partial<CrossAsk> = {}): CrossAsk => ({
  query: 'what torque for the pump seal housing bolts',
  workspaceId: 'ws',
  notebookId: 'nb',
  threadId: 'thr',
  taskClass: 'chat.default',
  modelIds: [],
  localOnly: false,
  isPrivate: async () => false,
  sources: null,
  ...over,
});

/** A store that answers after `ms` of the clock (never, when `ms` is null) and notes what it was told. */
function store(
  clock: ManualClock,
  s: Exclude<RetrievalStore, 'sources'>,
  o: { ms?: number | null; reach?: StoreReach | undefined; saw?: AskContext[]; startedAt?: number[] } = {},
): StoreAdapter {
  const ms = o.ms === undefined ? 0 : o.ms;
  return {
    store: s,
    ...(o.reach !== undefined && { reach: o.reach }),
    ask: async (ctx) => {
      o.saw?.push(ctx);
      o.startedAt?.push(clock.now());
      if (ms === null) await new Promise<never>(() => {});
      else if (ms > 0) await clock.sleep(ms, ctx.signal);
      return [
        candidate(s, `${s}1`, `the ${s} says something about the pump seal housing torque`, { score: 0.9 }),
      ];
    },
  };
}

/** A planning model that takes `ms` and then names these stores. */
const planner =
  (clock: ManualClock, ms: number, stores: RetrievalStore[], seen?: { signal?: AbortSignal }): PlannerModel =>
  async ({ signal }) => {
    if (seen) seen.signal = signal;
    await clock.sleep(ms, signal);
    return { text: JSON.stringify({ stores, multi_hop: false }), model: 'stub/planner' };
  };

const retriever = (clock: ManualClock, stores: StoreAdapter[], p: PlannerModel | null, extra = {}) =>
  new CrossRetriever({
    planner: p,
    embed: hashEmbedder,
    clock,
    planMs: 5_000,
    stores: Object.fromEntries(stores.map((x) => [x.store, x])) as never,
    ...extra,
  });

describe('planning adds no wait', () => {
  it('a turn waits no longer than its slowest store plus the short bound, even with a planner that takes 1.5 s', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        // The slow one never answers: only its deadline ends it.
        store(clock, 'threads', { reach: 'local', ms: null }),
        store(clock, 'skills', { reach: 'local' }),
      ],
      planner(clock, 1_500, ['memory']),
    );
    const { value, at } = await drive(clock, r.run(ask()));
    expect(at).toBeLessThanOrEqual(STORE_DEADLINE_MS.threads + PLAN_WAIT_MS);
    // Sequentially (plan, then stores) this took 1,500 + 900 ms.
    expect(at).toBeLessThan(1_500);
    expect(value.plan).toMatchObject({ by: 'fallback', reason: 'plan_late' });
    expect(value.outcomes.find((o) => o.store === 'threads')).toMatchObject({ skip: 'deadline' });
    // The stores that answered are kept: the late plan is not applied.
    expect(value.outcomes.filter((o) => o.asked && o.skip === null).map((o) => o.store)).toEqual([
      'memory',
      'skills',
    ]);
    expect(value.fused.items.map((i) => i.c.store).sort()).toEqual(['memory', 'skills']);
  });

  it('with every store quick, the whole wait is the short bound', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [store(clock, 'memory', { reach: 'local' }), store(clock, 'skills', { reach: 'local' })],
      planner(clock, 1_500, ['memory']),
    );
    const { value, at } = await drive(clock, r.run(ask()));
    expect(at).toBeLessThanOrEqual(PLAN_WAIT_MS);
    expect(value.plan.reason).toBe('plan_late');
  });

  it('a plan that comes while the stores are still working costs nothing: it is used and no wait is added', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local', ms: 800 }),
        store(clock, 'threads', { reach: 'local', ms: 100 }),
        store(clock, 'skills', { reach: 'local', ms: 100 }),
      ],
      planner(clock, 500, ['skills', 'memory']),
    );
    const { value, at } = await drive(clock, r.run(ask()));
    // The slowest store (800 ms) ended the wait; the plan (500 ms) was not waited for on top of it.
    expect(at).toBeLessThanOrEqual(800);
    expect(value.plan).toMatchObject({ by: 'model', reason: 'planned', stores: ['memory', 'skills'] });
  });

  it('a plan that comes just inside the bound after the stores is used', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [store(clock, 'memory', { reach: 'local' })],
      planner(clock, PLAN_WAIT_MS - 10, ['memory']),
    );
    // One store only: nothing to choose, so no wait at all (reason one_store).
    expect((await drive(clock, r.run(ask()))).value.plan.reason).toBe('one_store');
    const two = retriever(
      clock,
      [store(clock, 'memory', { reach: 'local' }), store(clock, 'skills', { reach: 'local' })],
      planner(clock, PLAN_WAIT_MS - 10, ['skills']),
    );
    const { value } = await drive(clock, two.run(ask()));
    expect(value.plan).toMatchObject({ by: 'model', stores: ['skills'] });
  });
});

describe('a plan that comes late', () => {
  it('is dropped: every store is kept, the planner is told to stop, and the receipt says the plan came late', async () => {
    const clock = new ManualClock();
    const seen: { signal?: AbortSignal } = {};
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        store(clock, 'threads', { reach: 'local' }),
        store(clock, 'skills', { reach: 'local' }),
      ],
      // It would have said "memory only", had anyone waited.
      planner(clock, 1_500, ['memory'], seen),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(value.plan).toMatchObject({ by: 'fallback', reason: 'plan_late', model: null });
    expect(value.plan.stores).toEqual(['memory', 'threads', 'skills']);
    expect(value.outcomes.filter((o) => o.skip === null).map((o) => o.store)).toEqual([
      'memory',
      'threads',
      'skills',
    ]);
    expect(seen.signal?.aborted).toBe(true);
    // The word is in the contract the receipt is read with.
    expect(value.plan.ms).toBeGreaterThanOrEqual(0);
  });
});

describe('the plan prunes, orders and weighs what the stores gave', () => {
  it('stores asked early and left out by the plan say so: they ran, and their items are dropped', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local', ms: 50 }),
        store(clock, 'threads', { reach: 'local', ms: 50 }),
        store(clock, 'skills', { reach: 'local', ms: 50 }),
      ],
      planner(clock, 10, ['threads']),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(value.outcomes.find((o) => o.store === 'memory')).toMatchObject({
      asked: true,
      found: 1,
      skip: 'not_planned',
    });
    expect(value.outcomes.find((o) => o.store === 'threads')).toMatchObject({ asked: true, skip: null });
    expect(value.fused.items.map((i) => i.c.store)).toEqual(['threads']);
    expect(value.found).toBe(1);
  });

  it('keeps the model’s order of the stores and gives its first two a small weight', async () => {
    const clock = new ManualClock();
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        store(clock, 'skills', { reach: 'local' }),
        store(clock, 'threads', { reach: 'local' }),
      ],
      planner(clock, 5, ['threads', 'memory', 'skills']),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(value.plan.priority).toEqual(['threads', 'memory', 'skills']);
    expect(planBoost(value.plan.priority)).toEqual({ threads: 1.2, memory: 1.1 });
    expect(planBoost([])).toEqual({});
  });

  it('a source the person named is kept whatever the plan says, and stays last in the model’s order', async () => {
    const clock = new ManualClock();
    const src = sourcesAdapter({
      search: async () => ({ response: { hits: [], mode: 'hybrid', embedder: null, ms: 1 }, via: new Map() }),
      notebookId: 'nb',
      reach: 'local',
    });
    const r = retriever(clock, [store(clock, 'memory', { reach: 'local' })], planner(clock, 5, ['memory']));
    const { value } = await drive(clock, r.run(ask({ sources: src, required: ['sources'] })));
    expect(value.plan.stores).toEqual(['memory', 'sources']);
    expect(value.plan.priority).toEqual(['memory', 'sources']);
  });
});

describe('a store that may cost money or leave this computer is never asked early', () => {
  it('is asked after the plan, only if the plan names it', async () => {
    const clock = new ManualClock();
    const outside: number[] = [];
    const home: number[] = [];
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local', startedAt: home }),
        store(clock, 'skills', { reach: 'outside', startedAt: outside }),
        // Says nothing about itself: counts as outside.
        store(clock, 'threads', { reach: undefined, startedAt: outside }),
      ],
      planner(clock, 200, ['memory', 'skills', 'threads']),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(home).toEqual([0]);
    expect(outside).toHaveLength(2);
    expect(outside.every((t) => t >= 200)).toBe(true);
    expect(value.outcomes.filter((o) => o.skip === null).map((o) => o.store)).toEqual([
      'memory',
      'threads',
      'skills',
    ]);
  });

  it('is not asked at all when the plan leaves it out', async () => {
    const clock = new ManualClock();
    const outside: number[] = [];
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        store(clock, 'skills', { reach: 'outside', startedAt: outside }),
      ],
      planner(clock, 20, ['memory']),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(outside).toEqual([]);
    expect(value.outcomes.find((o) => o.store === 'skills')).toMatchObject({
      asked: false,
      skip: 'not_planned',
    });
  });

  it('with no plan in time, every store is asked, the outside ones only then', async () => {
    const clock = new ManualClock();
    const outside: number[] = [];
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        store(clock, 'skills', { reach: 'outside', startedAt: outside }),
      ],
      planner(clock, 1_500, ['memory']),
    );
    const { value } = await drive(clock, r.run(ask()));
    expect(outside).toHaveLength(1);
    expect(outside[0]).toBeGreaterThanOrEqual(PLAN_WAIT_MS);
    expect(value.plan.reason).toBe('plan_late');
  });

  it('with no planning model there is nothing to wait for, and the outside store is asked at once', async () => {
    const clock = new ManualClock();
    const outside: number[] = [];
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local' }),
        store(clock, 'skills', { reach: 'outside', startedAt: outside }),
      ],
      null,
    );
    const { value, at } = await drive(clock, r.run(ask()));
    expect(outside).toEqual([0]);
    expect(at).toBe(0);
    expect(value.plan.reason).toBe('no_local_model');
  });

  it('the sources are early only when their search stays home and costs nothing', () => {
    const search = async () => ({
      response: { hits: [], mode: 'hybrid' as const, embedder: null, ms: 1 },
      via: new Map(),
    });
    expect(sourcesAdapter({ search, notebookId: null }).reach).toBeUndefined();
    expect(sourcesAdapter({ search, notebookId: null, reach: 'outside' }).reach).toBe('outside');
    expect(sourcesAdapter({ search, notebookId: null, reach: 'local' }).reach).toBe('local');
  });

  it('every adapter that is built once, besides the sources, says it stays home', () => {
    const near = new Neighbours(null);
    const built = [
      memoryAdapter({ pool: async () => [], near, privateFile: async () => false }),
      threadsAdapter({ search: async () => [], near }),
      skillsAdapter({ published: async () => [], near }),
      signalsAdapter({ recordOf: () => ({}) as never, nameOf: (s) => s }),
    ];
    expect(built.map((a) => a.reach)).toEqual(['local', 'local', 'local', 'local']);
  });
});
describe('Stop reaches the stores', () => {
  it('gives up every open ask at once, tells the stores and the planner, and says stopped', async () => {
    const clock = new ManualClock();
    const saw: AskContext[] = [];
    const seen: { signal?: AbortSignal } = {};
    const stop = new AbortController();
    const r = retriever(
      clock,
      [
        store(clock, 'memory', { reach: 'local', ms: null, saw }),
        store(clock, 'threads', { reach: 'local', ms: null, saw }),
      ],
      planner(clock, 1_500, ['memory'], seen),
    );
    const run = r.run(ask({ signal: stop.signal }));
    await new Promise<void>((res) => setImmediate(res));
    stop.abort();
    // Not one millisecond of the clock moves: the asks are given up, not timed out.
    const { value, at } = await drive(clock, run);
    expect(at).toBe(0);
    expect(value.outcomes.filter((o) => o.skip === 'stopped').map((o) => o.store)).toEqual([
      'memory',
      'threads',
    ]);
    expect(saw.map((c) => c.signal.aborted)).toEqual([true, true]);
    expect(seen.signal?.aborted).toBe(true);
    expect(value.outcomes.every((o) => o.error === null)).toBe(true);
  });

  it('a turn stopped before it starts asks nothing', async () => {
    const clock = new ManualClock();
    const saw: AskContext[] = [];
    const stop = new AbortController();
    stop.abort();
    const r = retriever(
      clock,
      [store(clock, 'memory', { reach: 'local', saw }), store(clock, 'skills', { reach: 'local', saw })],
      null,
    );
    const { value } = await drive(clock, r.run(ask({ signal: stop.signal })));
    expect(saw).toEqual([]);
    expect(value.outcomes.filter((o) => o.skip === 'stopped')).toHaveLength(2);
  });

  describe('when models of one run share the search', () => {
    const run = (): Run => ({ crossed: {} as never, sources: null });
    const entryOf = (cache: CrossCache, settled = false) => {
      const stop = new AbortController();
      const entry = cache.set('k', settled ? Promise.resolve(run()) : new Promise<Run>(() => {}), stop);
      return entry;
    };

    it('one model’s Stop does not cut the other’s stores; the last Stop does', () => {
      const cache = new CrossCache();
      const entry = entryOf(cache);
      const a = new AbortController();
      const b = new AbortController();
      cache.hold(entry, a.signal);
      cache.hold(entry, b.signal);
      a.abort();
      expect(entry.stop.signal.aborted).toBe(false);
      b.abort();
      expect(entry.stop.signal.aborted).toBe(true);
    });

    it('a turn that cannot be stopped keeps the run alive', () => {
      const cache = new CrossCache();
      const entry = entryOf(cache);
      const a = new AbortController();
      cache.hold(entry, a.signal);
      cache.hold(entry, undefined);
      a.abort();
      expect(entry.stop.signal.aborted).toBe(false);
    });

    it('a run stopped before it finished is not handed to the next turn; a finished one still is', async () => {
      const cache = new CrossCache();
      const open = entryOf(cache);
      const a = new AbortController();
      cache.hold(open, a.signal);
      a.abort();
      expect(cache.get('k')).toBeUndefined();

      const done = entryOf(cache, true);
      await done.run;
      await Promise.resolve();
      const b = new AbortController();
      cache.hold(done, b.signal);
      b.abort();
      expect(cache.get('k')).toBe(done);
    });
  });

  describe('through a turn of the compiler', () => {
    const facts = {
      threadId: 'thr_now',
      userMessageId: 'msg_u',
      assistantMessageId: 'msg_a',
      taskClass: 'chat.default',
    };
    const run = { id: 'run_1', traceId: 'trace_1' };
    const model = { ...fakeModel('big', 'script'), context_window: 200_000 };
    const meta = { query: 'q', notebookId: 'nb_a', notebookTitle: 'Pumps' };
    const limits = { k: 8, perSource: 4 };

    function compilerOver(
      clock: ManualClock,
      p: PlannerModel | null,
      over: { privateReader?: boolean } = {},
    ) {
      const r = retriever(
        clock,
        [store(clock, 'memory', { reach: 'local' }), store(clock, 'skills', { reach: 'local' })],
        p,
      );
      return new ContextCompiler({
        store: new MemoryReceiptStore(),
        types: DEFAULT_MEMORY_CONFIG.types,
        cross: {
          retriever: r,
          workspaceId: 'ws',
          localOnly: async () => over.privateReader === true,
          isPrivate: async () => false,
          memoryRead: async () => true,
        },
      });
    }

    it('a stopped turn does not wait for a search that never answers', async () => {
      const clock = new ManualClock();
      const compiler = compilerOver(clock, null);
      const turn = compiler.turn(facts, run);
      const stop = new AbortController();
      const got = turn.retrieve({
        query: 'q',
        notebookId: 'nb_a',
        model,
        mentioned: false,
        signal: stop.signal,
        sources: { limits, search: () => new Promise(() => {}), meta },
      });
      await new Promise<void>((r) => setImmediate(r));
      stop.abort();
      const { value, at } = await drive(clock, got);
      expect(at).toBe(0);
      expect(value.grounding).toBeNull();
      // Stopping is not a failure to report.
      expect(value.sourcesError).toBeUndefined();
    });

    it('a turn’s time to its first model call is its slowest store plus the short bound, with a planner that takes 1.5 s', async () => {
      const clock = new ManualClock();
      const compiler = compilerOver(clock, planner(clock, 1_500, ['memory']), { privateReader: true });
      const turn = compiler.turn(facts, run);
      const hit = {
        kind: 'chunk' as const,
        chunk_id: 'chk_1',
        source_id: 'src_1',
        source_title: 'Source 1',
        text: 'The seal housing bolts are torqued to 18 newton metres.',
        heading_path: [],
        page: 1,
        char_start: 0,
        char_end: 40,
        score: 0.9,
        rerank_score: null,
        ranks: { vector: 1, text: 1 },
      };
      const got = turn.retrieve({
        query: 'what torque for the pump seal housing bolts',
        notebookId: 'nb_a',
        model,
        mentioned: false,
        sources: {
          limits,
          // A search that takes a second. This reader keeps its data here, so it stays home and is asked early.
          search: async () => {
            await clock.sleep(1_000);
            return { response: { hits: [hit], mode: 'hybrid', embedder: null, ms: 1000 }, via: new Map() };
          },
          meta,
        },
      });
      const { value, at } = await drive(clock, got);
      expect(at).toBeLessThanOrEqual(1_000 + PLAN_WAIT_MS);
      expect(at).toBeLessThan(2_500);
      expect(value.grounding?.trace.hits.map((h) => h.chunk_id)).toEqual(['chk_1']);
      const receipt = await compiler.receipt('msg_a');
      expect(receipt?.retrieval?.plan).toMatchObject({ by: 'fallback', reason: 'plan_late' });
    });
  });
});
