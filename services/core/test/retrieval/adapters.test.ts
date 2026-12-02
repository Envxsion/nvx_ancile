/**
 * ------------------------------------------------------------------
 *  Title    |  The five store adapters (RX1)
 *  Ref      |  retrieval/adapters/*
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Each store's existing lookup comes back in the one
 *           |  candidate shape (id, store, text, score, tokens,
 *           |  provenance, privacy, embedder), and a store that cannot
 *           |  tell whether an item is private says it is.
 *  How      |  The adapters run over small in-memory stores, with the
 *           |  real `Neighbours` scoring on the hash embedder.
 * ------------------------------------------------------------------
 */

import { RetrievalCandidate, type SearchHit, type SignalRecord } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type Embedder, Neighbours } from '../../src/memory/neighbours';
import { type MemoryNote, memoryAdapter } from '../../src/retrieval/adapters/memory';
import { signalsAdapter } from '../../src/retrieval/adapters/signals';
import { skillsAdapter } from '../../src/retrieval/adapters/skills';
import { sourcesAdapter } from '../../src/retrieval/adapters/sources';
import { lookFor, threadsAdapter } from '../../src/retrieval/adapters/threads';
import type { AskContext } from '../../src/retrieval/types';
import { hashEmbedder, hashVector } from './support';

const ctx = (over: Partial<AskContext> = {}): AskContext => ({
  query: 'what torque for the pump seal housing bolts',
  workspaceId: 'ws',
  notebookId: 'nb_a',
  threadId: 'thr_now',
  taskClass: 'chat.default',
  modelIds: ['local/helper'],
  localOnly: false,
  limit: 12,
  isPrivate: async () => false,
  signal: new AbortController().signal,
  ...over,
});
const near = () => new Neighbours(hashEmbedder);
const valid = (list: unknown[]) => list.every((c) => RetrievalCandidate.safeParse(c).success);

describe('memory', () => {
  const pool: MemoryNote[] = [
    {
      path: 'FAILURES/pumps.md',
      key: 'torque',
      text: 'Quote the seal torque in newton metres with the part number.',
      state: 'confirmed',
      byYou: true,
      at: '2026-11-01',
      title: 'Pump lessons',
    },
    {
      path: 'STANDARDS/writing.md',
      key: 'dates',
      text: 'Write dates with the month spelled out in full.',
      state: 'suggested',
      byYou: false,
      at: null,
      title: 'Writing',
    },
    {
      path: 'PROJECTS/pumps.md',
      key: 'x',
      text: 'The seal housing bolts take a torque wrench.',
      state: 'disputed',
      byYou: false,
      at: null,
      title: 'Pumps',
    },
  ];
  const adapter = memoryAdapter({
    pool: async () => pool,
    near: near(),
    privateFile: async (p) => p.startsWith('PROJECTS/'),
  });

  it('hands back notes in the shared shape, best first, with their state and where they came from', async () => {
    const got = await adapter.ask(ctx());
    expect(valid(got)).toBe(true);
    expect(got.find((c) => c.id === 'memory:FAILURES/pumps.md#torque')).toMatchObject({
      store: 'memory',
      private: false,
      provenance: {
        label: 'Pump lessons',
        ref: 'FAILURES/pumps.md#torque',
        state: 'confirmed',
        by_you: true,
        at: '2026-11-01',
      },
    });
    expect(got.every((c) => c.tokens > 0)).toBe(true);
    expect(got.map((c) => c.score)).toEqual([...got.map((c) => c.score)].sort((a, b) => b - a));
    expect(got.find((c) => c.provenance.state === 'disputed')?.private).toBe(true);
  });

  it('names the model that scored a note when its meaning, not its words, brought it', async () => {
    // The question says automobile where the note says vehicle: a model that knows they are one reads them as one.
    const synonyms: Embedder = async (texts) => ({
      model: 'test/synonyms',
      vectors: texts.map((t) => hashVector(t.replace(/\b(automobile|car)\b/gi, 'vehicle'))),
    });
    const a = memoryAdapter({
      pool: async () => [
        {
          path: 'STANDARDS/cars.md',
          key: 'air',
          text: 'Check the vehicle air pressure monthly.',
          state: 'confirmed',
          byYou: false,
          at: null,
          title: 'Cars',
        },
      ],
      near: new Neighbours(synonyms),
      privateFile: async () => false,
    });
    const got = await a.ask(ctx({ query: 'check the automobile air pressure monthly' }));
    expect(got).toHaveLength(1);
    expect(got[0]?.embedder).toBe('test/synonyms');
  });

  it('abstains: notes that are nothing to do with the question are not offered at all', async () => {
    const none = await adapter.ask(ctx({ query: 'quarterly revenue and headcount for the board' }));
    expect(none).toEqual([]);
  });

  it('a file whose privacy cannot be told is private', async () => {
    const a = memoryAdapter({
      pool: async () => pool,
      near: near(),
      privateFile: async () => {
        throw new Error('the notebooks could not be read');
      },
    });
    expect((await a.ask(ctx())).every((c) => c.private)).toBe(true);
  });

  it('words alone when no model is ready: scored, and no embedder named', async () => {
    const a = memoryAdapter({
      pool: async () => pool,
      near: new Neighbours(null),
      privateFile: async () => false,
    });
    const got = await a.ask(ctx());
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((c) => c.embedder === null)).toBe(true);
  });

  it('a pool that cannot be read leaves the store out (the error is the caller’s to class)', async () => {
    const a = memoryAdapter({
      pool: async () => {
        throw new Error('index not built');
      },
      near: near(),
      privateFile: async () => false,
    });
    await expect(a.ask(ctx())).rejects.toThrow('index not built');
  });
});

describe('other threads', () => {
  const rows = [
    {
      thread_id: 'thr_p',
      message_id: 'm1',
      title: 'Pump commissioning',
      text: 'We decided the pump seal housing bolts are torqued to 18 newton metres.',
      updated_at: '2026-11-03T10:00:00Z',
      role: 'user' as const,
      notebook_id: 'nb_a',
    },
    {
      thread_id: 'thr_now',
      message_id: 'm2',
      title: 'This one',
      text: 'The pump seal housing bolts, again.',
      updated_at: '2026-11-04T10:00:00Z',
      role: 'user' as const,
      notebook_id: 'nb_a',
    },
    {
      thread_id: 'thr_q',
      message_id: 'm3',
      title: 'Private diary',
      text: 'My seal housing note: bolts loosened.',
      updated_at: '2026-11-02T10:00:00Z',
      role: 'assistant' as const,
      notebook_id: 'nb_priv',
    },
  ];
  const search = async (q: string) => rows.filter((r) => r.text.toLowerCase().includes(q.toLowerCase()));
  const isPrivate = async (ref: { notebookId?: string | null }) => ref.notebookId === 'nb_priv';

  it('looks for the distinctive words of the question, not the question as a phrase', () => {
    expect(lookFor('What torque for the pump seal housing bolts?')).toEqual([
      'housing',
      'torque',
      'bolts',
      'pump',
    ]);
    expect(lookFor('and in 2023?')).toEqual(['2023']);
  });

  it('finds what was said in another conversation, cut to the passage, never this conversation’s own', async () => {
    const got = await threadsAdapter({ search, near: near() }).ask(ctx({ isPrivate }));
    expect(valid(got)).toBe(true);
    expect(got.map((c) => c.provenance.ref)).toEqual(['m1']);
    expect(got[0]).toMatchObject({
      id: 'threads:m1',
      store: 'threads',
      private: false,
      provenance: {
        label: 'Pump commissioning',
        thread_id: 'thr_p',
        notebook_id: 'nb_a',
        state: 'confirmed',
        by_you: false,
      },
    });
  });

  it('what a private conversation said stays out of a turn whose reader is not private; a private reader may have it, marked private', async () => {
    const open = await threadsAdapter({ search, near: near() }).ask(ctx({ isPrivate, localOnly: false }));
    expect(open.some((c) => c.private)).toBe(false);
    const closed = await threadsAdapter({ search, near: near() }).ask(ctx({ isPrivate, localOnly: true }));
    const priv = closed.find((c) => c.provenance.ref === 'm3');
    expect(priv).toMatchObject({ private: true, provenance: { state: 'suggested' } });
  });

  it('a privacy lookup that fails counts as private', async () => {
    const got = await threadsAdapter({ search, near: near() }).ask(
      ctx({
        localOnly: true,
        isPrivate: async () => {
          throw new Error('scope store down');
        },
      }),
    );
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((c) => c.private)).toBe(true);
  });

  it('a question with nothing to look for finds nothing and asks nothing', async () => {
    let asked = 0;
    const got = await threadsAdapter({
      search: async () => {
        asked++;
        return [];
      },
      near: near(),
    }).ask(ctx({ query: 'and the?' }));
    expect(got).toEqual([]);
    expect(asked).toBe(0);
  });
});

describe('skills', () => {
  const skill = (id: string, name: string, step: string, over = {}) => ({
    id,
    name,
    steps: [step],
    tools: [],
    checks: ['It works'],
    edited: false,
    updated_at: '2026-11-05T09:00:00Z',
    notebook_id: 'nb_a',
    ...over,
  });
  const published = async () => [
    skill('skl_1', 'Diagnose a pump fault', 'Read the error code and look it up in the pump manual', {
      edited: true,
    }),
    skill('skl_2', 'Bake a sourdough loaf', 'Feed the starter and bake with steam'),
  ];

  it('offers the notebook’s published skills that fit, with an edited one as the person’s own words', async () => {
    const got = await skillsAdapter({ published, near: near() }).ask(
      ctx({ query: 'diagnose the pump error code' }),
    );
    expect(valid(got)).toBe(true);
    expect(got[0]).toMatchObject({
      id: 'skills:skl_1',
      store: 'skills',
      private: false,
      provenance: { label: 'Diagnose a pump fault', by_you: true, state: 'confirmed', notebook_id: 'nb_a' },
    });
    expect(got[0]?.text).toContain('Steps:');
  });

  it('abstains: a skill that is nothing to do with the question is not offered', async () => {
    const got = await skillsAdapter({ published, near: near() }).ask(
      ctx({ query: 'what was revenue in the third quarter' }),
    );
    expect(got).toEqual([]);
  });

  it('no notebook, no skills; a private notebook’s skills are private', async () => {
    const a = skillsAdapter({ published, near: near() });
    expect(await a.ask(ctx({ notebookId: null }))).toEqual([]);
    expect((await a.ask(ctx({ isPrivate: async () => true }))).every((c) => c.private)).toBe(true);
  });
});

describe('what NVX Ancile has learned', () => {
  const record = (corrected: number, scope = 'global'): SignalRecord =>
    ({
      scope,
      subject_kind: 'model',
      subject: 'local/helper',
      name: 'Helper',
      task: 'chat.default',
      task_words: 'everyday questions',
      counts: { corrected },
      rate: 0.4,
      sample: 10,
      prior: 0.5,
      state: 'enough',
      latency_ms: null,
      cost_usd: null,
      last_at: '2026-11-06T09:00:00Z',
      reset: null,
    }) as SignalRecord;

  it('says what the lesson already says, only once corrections reach the line', async () => {
    const few = signalsAdapter({ recordOf: () => record(3), nameOf: () => 'Helper' });
    expect(await few.ask(ctx())).toEqual([]);
    const many = signalsAdapter({ recordOf: () => record(7), nameOf: () => 'Helper' });
    const got = await many.ask(ctx());
    expect(valid(got)).toBe(true);
    expect(got[0]).toMatchObject({
      id: 'signals:local/helper|chat.default',
      store: 'signals',
      private: false,
      provenance: { state: 'suggested', by_you: false },
    });
    expect(got[0]?.text).toMatch(/answers from Helper were corrected 7 times/);
  });

  it('a notebook’s own record is private when the notebook is; nothing is asked of a layer that has not loaded', async () => {
    const own = signalsAdapter({ recordOf: () => record(7, 'nb_a'), nameOf: () => 'Helper' });
    expect((await own.ask(ctx({ isPrivate: async () => true })))[0]?.private).toBe(true);
    const cold = signalsAdapter({ recordOf: () => record(7), nameOf: () => 'Helper', ready: () => false });
    expect(await cold.ask(ctx())).toEqual([]);
  });
});

describe('sources', () => {
  const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit => ({
    kind: 'chunk',
    chunk_id: id,
    source_id: 'src_pump',
    source_title: 'Pump manual',
    text: 'Torque the seal housing bolts to 18 newton metres.',
    heading_path: [],
    page: 12,
    char_start: 0,
    char_end: 50,
    score: 0.03,
    rerank_score: 0.9,
    ranks: { vector: 1, text: 1 },
    ...over,
  });
  const response = {
    hits: [hit('chk_1'), hit('chk_2', { source_id: 'src_b', source_title: 'Linked' })],
    mode: 'hybrid' as const,
    embedder: 'local/bge',
    ms: 12,
  };

  it('runs the conductor’s own search and turns each passage into a candidate that keeps its chunk id', async () => {
    const via = new Map([['chk_2', { link_id: 'lnk_1', notebook_id: 'nb_b', notebook_title: 'Other' }]]);
    const a = sourcesAdapter({ search: async () => ({ response, via }), notebookId: 'nb_a' });
    expect(a.found()).toBeNull();
    const got = await a.ask(ctx({ isPrivate: async (r) => r.notebookId === 'nb_b' }));
    expect(valid(got)).toBe(true);
    expect(got[0]).toMatchObject({
      id: 'sources:chk_1',
      score: 0.9,
      private: false,
      embedder: 'local/bge',
      provenance: { label: 'Pump manual', ref: 'chk_1', page: 12, notebook_id: 'nb_a', state: 'confirmed' },
    });
    expect(got[1]).toMatchObject({ private: true, provenance: { notebook_id: 'nb_b', state: 'linked' } });
    expect(a.found()?.response).toBe(response);
  });

  it('a search that fails leaves sources out and keeps its error for the conductor to say', async () => {
    const boom = new Error('knowledge is down');
    const a = sourcesAdapter({
      search: async () => {
        throw boom;
      },
      notebookId: 'nb_a',
    });
    await expect(a.ask(ctx())).rejects.toBe(boom);
    expect(a.failure()).toBe(boom);
    expect(a.found()).toBeNull();
  });

  it('a notebook that cannot be read as open is private', async () => {
    const a = sourcesAdapter({ search: async () => ({ response, via: new Map() }), notebookId: 'nb_a' });
    const got = await a.ask(
      ctx({
        isPrivate: async () => {
          throw new Error('scope store down');
        },
      }),
    );
    expect(got.every((c) => c.private)).toBe(true);
  });
});
