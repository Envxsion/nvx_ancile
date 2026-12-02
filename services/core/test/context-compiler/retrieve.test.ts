/**
 * ------------------------------------------------------------------
 *  Title    |  A turn's retrieval across every store, in the compiler (RX1)
 *  Ref      |  context-compiler/retrieve.ts · turn.ts · service.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The conductor's one call: the stores are planned and
 *           |  asked, fused, and cut to the model; the passages are
 *           |  numbered as ever, the other items are one fenced block,
 *           |  memory is read for the question, and the receipt says
 *           |  which store was asked or left out and why. A slow or
 *           |  broken store never stops the answer. Without the
 *           |  planner wired, the turn is exactly what it was.
 *  How      |  A real ContextCompiler over a memory receipt store, the
 *           |  real adapters over small in-memory stores, the hash
 *           |  embedder, and a ManualClock for "slow".
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig, type SearchHit, type SearchResponse } from '@nvx/contracts';
import { ManualClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { ContextCompiler, type ContextCompilerDeps } from '../../src/context-compiler/service';
import { MemoryReceiptStore } from '../../src/context-compiler/store';
import { fakeModel } from '../../src/gateway/fake';
import { Neighbours } from '../../src/memory/neighbours';
import { DEFAULT_MEMORY_CONFIG } from '../../src/memory/service';
import { memoryAdapter } from '../../src/retrieval/adapters/memory';
import { signalsAdapter } from '../../src/retrieval/adapters/signals';
import { skillsAdapter } from '../../src/retrieval/adapters/skills';
import { threadsAdapter } from '../../src/retrieval/adapters/threads';
import { CrossRetriever } from '../../src/retrieval/cross';
import type { PlannerModel } from '../../src/retrieval/plan';
import { hashEmbedder } from '../retrieval/support';

const PUMP = 'The shaft seal housing bolts of the ZX-4410 pump are torqued to 18 newton metres.';
const hit = (n: number, text: string, over: Partial<SearchHit> = {}): SearchHit => ({
  kind: 'chunk',
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  text,
  heading_path: [],
  page: n,
  char_start: 0,
  char_end: text.length,
  score: 0.05 - n / 1000,
  rerank_score: null,
  ranks: { vector: n, text: n },
  ...over,
});
const response: SearchResponse = {
  hits: [
    hit(1, PUMP),
    hit(2, 'Error code E-17 means the impeller is blocked; switch off and clear it.'),
    hit(3, 'A sourdough starter is fed flour and water daily and kept warm.'),
  ],
  mode: 'hybrid',
  embedder: 'test/hash-256',
  ms: 3,
};

const facts = {
  threadId: 'thr_now',
  userMessageId: 'msg_u',
  assistantMessageId: 'msg_a',
  taskClass: 'chat.default',
};
const run = { id: 'run_1', traceId: 'trace_1' };
const local: ModelConfig = { ...fakeModel('big', 'script'), context_window: 200_000 };
const small: ModelConfig = { ...fakeModel('small', 'script'), context_window: 6_000 };
const hosted: ModelConfig = {
  ...fakeModel('cloud', 'script'),
  provider: 'anthropic',
  id: 'anthropic/cloud',
  context_window: 200_000,
};

const notes = [
  {
    path: 'FAILURES/pumps.md',
    key: 'torque',
    text: 'Quote the seal torque in newton metres, with the seal part number.',
    state: 'confirmed' as const,
    byYou: true,
    at: null,
    title: 'Pump lessons',
  },
  {
    path: 'STANDARDS/writing.md',
    key: 'dates',
    text: 'Write dates with the month spelled out in full.',
    state: 'confirmed' as const,
    byYou: false,
    at: null,
    title: 'Writing',
  },
];
const messages = [
  {
    thread_id: 'thr_p',
    message_id: 'm1',
    title: 'Pump commissioning',
    text: 'We decided the pump seal housing bolts are torqued on Friday afternoon.',
    updated_at: '2026-11-03T10:00:00Z',
    role: 'user' as const,
    notebook_id: 'nb_a',
  },
];

function world(
  over: {
    clock?: ManualClock;
    planner?: PlannerModel | null;
    allowMemory?: boolean;
    privateThreads?: boolean;
    privateReader?: boolean;
  } = {},
) {
  const near = new Neighbours(hashEmbedder);
  const store = new MemoryReceiptStore();
  const retriever = new CrossRetriever({
    planner: over.planner ?? null,
    embed: hashEmbedder,
    ...(over.clock && { clock: over.clock }),
    stores: {
      memory: memoryAdapter({ pool: async () => notes, near, privateFile: async () => false }),
      threads: threadsAdapter({
        search: async (q) => messages.filter((m) => m.text.toLowerCase().includes(q.toLowerCase())),
        near,
      }),
      skills: skillsAdapter({
        published: async () => [
          {
            id: 'skl_1',
            name: 'Check the pump seal housing',
            steps: ['Read the torque on the seal housing bolts'],
            tools: [],
            checks: ['It runs'],
            edited: false,
            updated_at: '2026-11-05T09:00:00Z',
            notebook_id: 'nb_a',
          },
        ],
        near,
      }),
      signals: signalsAdapter({
        recordOf: () => ({ counts: {}, scope: 'global', last_at: null }) as never,
        nameOf: (id) => id,
      }),
    },
  });
  const compiler = new ContextCompiler({
    store,
    types: DEFAULT_MEMORY_CONFIG.types,
    cross: {
      retriever,
      workspaceId: 'ws',
      localOnly: async () => over.privateReader === true,
      isPrivate: async (r) => over.privateThreads === true && !!r.threadId && r.threadId !== 'thr_now',
      memoryRead: async () => over.allowMemory !== false,
    } as NonNullable<ContextCompilerDeps['cross']>,
  });
  return { compiler, store };
}

const QUERY = 'what torque for the pump seal housing bolts';
const limits = { k: 8, perSource: 4 };
function ask(search: () => Promise<{ response: SearchResponse; via: Map<string, never> }>, model = local) {
  return {
    query: QUERY,
    notebookId: 'nb_a',
    model,
    mentioned: false,
    sources: { limits, search, meta: { query: QUERY, notebookId: 'nb_a', notebookTitle: 'Pumps' } },
  };
}
const found = async () => ({ response, via: new Map<string, never>() });

describe('a turn asks every store and hands the compiler its pieces', () => {
  it('numbers the passages as ever, fences the other stores’ items, and picks memory for the question', async () => {
    const { compiler } = world();
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    // Passages: numbered, cited by number, and the block says where they came from.
    const hits = got.grounding?.trace.hits ?? [];
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.map((h) => h.marker)).toEqual(hits.map((_, i) => i + 1));
    expect(got.grounding?.block).toContain(PUMP);
    // Other conversations and skills: one fenced block.
    expect(got.related).toContain('<untrusted kind="related"');
    expect(got.related).toContain('Pump commissioning');
    expect(got.related).toContain('Check the pump seal housing');
    // Memory: the notes to read for this question, by path and key.
    expect([...(got.picked ?? new Map()).keys()]).toContain('FAILURES/pumps.md#torque');
    expect(turn.picked()).toBe(got.picked);
    expect(got.sourcesError).toBeUndefined();
  });

  it('keeps one receipt part that names the plan, each store and what was left out, and never the words of an item', async () => {
    const { compiler } = world();
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    await turn.retrieve(ask(found));
    const r = await compiler.receipt('msg_a');
    expect(r?.retrieval).toMatchObject({
      plan: { by: 'fallback', reason: 'no_local_model', multi_hop: false },
      dedupe: 'meaning',
      embedder: 'test/hash-256',
    });
    expect(r?.retrieval?.stores.map((s) => [s.store, s.asked])).toEqual([
      ['memory', true],
      ['sources', true],
      ['threads', true],
      ['skills', true],
      ['signals', true],
    ]);
    expect(r?.retrieval?.slices).toMatchObject([
      { model: local.id, hosted: true, role: 'answer', held_private: 0 },
    ]);
    // A thread's words, a skill's words and a passage's words are in the answer's request, not in its receipt.
    const text = JSON.stringify(r);
    for (const secret of [
      'Friday afternoon',
      'Read the torque on the seal housing bolts',
      'impeller is blocked',
    ])
      expect(text).not.toContain(secret);
  });

  it('a plan that leaves a store out is kept: that store is not asked and the receipt says the plan left it out', async () => {
    const planner: PlannerModel = async () => ({
      text: '{"stores": ["sources", "memory"], "multi_hop": false}',
      model: 'ollama/small',
    });
    const { compiler } = world({ planner });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    expect(got.related).toBe('');
    const r = await compiler.receipt('msg_a');
    expect(r?.retrieval?.plan).toMatchObject({
      by: 'model',
      reason: 'planned',
      model: 'ollama/small',
      stores: ['memory', 'sources'],
    });
    expect(r?.retrieval?.stores.filter((s) => s.skip === 'not_planned').map((s) => s.store)).toEqual([
      'threads',
      'skills',
      'signals',
    ]);
  });

  it('with memory left out of the plan, no retrieved note is read for the question', async () => {
    const planner: PlannerModel = async () => ({
      text: '{"stores": ["sources"], "multi_hop": false}',
      model: 'm',
    });
    const { compiler } = world({ planner });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    expect(got.picked).toEqual(new Map());
  });

  it('a scope that switches memory off keeps memory, other conversations, skills and what was learned out', async () => {
    const { compiler } = world({ allowMemory: false });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    expect(got.related).toBe('');
    expect(got.picked).toBeUndefined();
    expect(got.grounding?.trace.hits.length).toBeGreaterThan(0);
    const r = await compiler.receipt('msg_a');
    expect(r?.retrieval?.stores.filter((s) => s.skip === 'scope').map((s) => s.store)).toEqual([
      'memory',
      'threads',
      'skills',
      'signals',
    ]);
  });

  it('with nothing to search in sources (no notebook, or the model looks for itself), the other stores still answer', async () => {
    const { compiler } = world();
    const turn = compiler.turn(facts, run);
    const got = await turn.retrieve({
      query: QUERY,
      notebookId: null,
      model: local,
      mentioned: false,
      sources: null,
    });
    expect(got.grounding).toBeNull();
    expect(got.related).toContain('Pump commissioning');
    const r = await compiler.receipt('msg_a');
    expect(r?.retrieval?.stores.find((s) => s.store === 'sources')).toMatchObject({
      asked: false,
      skip: 'not_applicable',
    });
  });
});

describe('a store that is slow or down does not stop the answer', () => {
  it('sources too slow: the other stores answer, and the turn is told in words it can show', async () => {
    const clock = new ManualClock();
    const { compiler } = world({ clock });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const p = turn.retrieve(ask(() => new Promise(() => {})));
    // Let the stores be asked (each sets its deadline), then move time past the sources' six seconds.
    await new Promise<void>((r) => setImmediate(r));
    await clock.advance(6_001);
    const got = await p;
    expect(got.grounding).toBeNull();
    expect(got.related).toContain('Pump commissioning');
    expect(got.sourcesError).toBeInstanceOf(AncileError);
    expect((got.sourcesError as AncileError).code).toBe('retrieval.store_slow');
    expect(
      (await compiler.receipt('msg_a'))?.retrieval?.stores.find((s) => s.store === 'sources'),
    ).toMatchObject({
      asked: false,
      skip: 'deadline',
      error: { code: 'retrieval.store_slow' },
    });
  });

  it('sources down: its own error is handed back, and the rest still answers', async () => {
    const { compiler } = world();
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const down = new AncileError({
      code: 'knowledge.unavailable',
      title: 'Source search is unavailable',
      hint: 'Open Health.',
      status: 503,
    });
    const got = await turn.retrieve(
      ask(async () => {
        throw down;
      }),
    );
    expect(got.sourcesError).toBe(down);
    expect(got.grounding).toBeNull();
    expect(got.related).toContain('Check the pump seal housing');
  });

  it('no retrieval planner wired: the sources are searched and numbered exactly as before, and nothing else is asked', async () => {
    const store = new MemoryReceiptStore();
    const compiler = new ContextCompiler({ store, types: DEFAULT_MEMORY_CONFIG.types });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    const direct = await compiler
      .turn({ ...facts, assistantMessageId: 'msg_b' }, run)
      .ground(response, limits, { query: QUERY, notebookId: 'nb_a', notebookTitle: 'Pumps' });
    expect(got.grounding?.block).toBe(direct.block);
    expect(got.related).toBe('');
    expect(got.picked).toBeUndefined();
    expect((await compiler.receipt('msg_a'))?.retrieval).toBeUndefined();
  });
});

describe('the run’s other models take their slices from the same list', () => {
  it('asks once for a user’s message: a second model of the run is a slice, not another search', async () => {
    const { compiler } = world();
    let searches = 0;
    const counted = async () => {
      searches++;
      return { response, via: new Map<string, never>() };
    };
    const a = compiler.turn(facts, run);
    await a.limits(undefined, local);
    await a.retrieve(ask(counted));
    const b = compiler.turn({ ...facts, assistantMessageId: 'msg_b' }, { id: 'run_2', traceId: 't2' });
    await b.limits(undefined, small);
    await b.retrieve(ask(counted, small));
    expect(searches).toBe(1);
  });

  it('gives a small model fewer of the turn’s passages, with the turn’s numbers, and a hosted one nothing private', async () => {
    // A reader that keeps its data on this computer, with a private conversation among the things it may find.
    const { compiler } = world({ privateThreads: true, privateReader: true });
    const turn = compiler.turn(facts, run);
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(found));
    const whole = got.grounding?.trace.hits.map((h) => h.chunk_id) ?? [];
    expect(whole.length).toBeGreaterThan(1);

    const big = await turn.slice(local);
    const tiny = await turn.slice({ ...small, context_window: 1_000 }, 'route');
    expect(big?.passages).toContain('[1]');
    // The tiny slice keeps the turn's own numbers: whatever it holds, it holds under the number the answer resolves.
    const numbersIn = (t?: string) => [...(t ?? '').matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
    expect(numbersIn(big?.passages).length).toBeGreaterThanOrEqual(numbersIn(tiny?.passages).length);
    for (const n of numbersIn(tiny?.passages)) expect(n).toBeLessThanOrEqual(whole.length);
    expect(tiny?.line.role).toBe('route');

    // A hosted model: the private conversation is held back and counted. A local model of the same run has it.
    const cloud = await turn.slice(hosted);
    expect(cloud?.line).toMatchObject({ hosted: true });
    expect(cloud?.related).not.toContain('Pump commissioning');
    expect(cloud?.line.held_private).toBeGreaterThan(0);
    const open = await turn.slice(local);
    expect(open?.related).toContain('Pump commissioning');
    expect(open?.line.held_private).toBe(0);
  });

  it('with the planner not wired a run’s models are all given the turn’s own block', async () => {
    const compiler = new ContextCompiler({
      store: new MemoryReceiptStore(),
      types: DEFAULT_MEMORY_CONFIG.types,
    });
    expect(await compiler.turn(facts, run).slice(local)).toBeNull();
  });
});
