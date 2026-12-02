/**
 * ------------------------------------------------------------------
 *  Title    |  The whole-stack retrieval eval: running it (RX1)
 *  Ref      |  tests/eval/README.md (retrieval/whole-stack) Â·
 *           |  tests/eval/retrieval/run.py (Knowledge's half)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Ask the labelled questions of all five stores through
 *           |  the real planner, adapters, deadlines, fusion and
 *           |  compiler, and measure what comes back: recall@5 and
 *           |  recall@10 over the fused ranking, MRR, how often the
 *           |  best item is an expected one, how much of what was
 *           |  expected reaches the request, and whether a number a
 *           |  model could cite points at the passage written under
 *           |  it.
 *  How      |  Offline and deterministic, no network and no hosted
 *           |  model. Embeddings are the hash embedder
 *           |  (test/retrieval/support.ts, the idea of Knowledge's
 *           |  `test/hash-256`). The sources store is a small in-memory
 *           |  hybrid (word overlap and hashed meaning, fused by RRF)
 *           |  standing in for Knowledge's search, whose own recall is
 *           |  measured by tests/eval/retrieval/run.py against Postgres.
 *           |  The planner is either absent (the fallback: every store
 *           |  is asked, which is what CI relies on) or a stub that
 *           |  answers each question with the stores its label names.
 *           |  `down` makes a store hand back nothing, to show the
 *           |  floors can fail.
 *  Note     |  The hash embedder measures plumbing and fusion, not how
 *           |  well a real model understands a paraphrase.
 *           |  TODO(phase-5): the same questions with the real local
 *           |  embedder and planner, nightly, with their own floors.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ModelConfig, RetrievalStore, SearchHit, SignalRecord } from '@nvx/contracts';
import { ContextCompiler } from '../../../src/context-compiler/service';
import { MemoryReceiptStore } from '../../../src/context-compiler/store';
import { fakeModel } from '../../../src/gateway/fake';
import { similarity } from '../../../src/memory';
import { Neighbours } from '../../../src/memory/neighbours';
import { DEFAULT_MEMORY_CONFIG } from '../../../src/memory/service';
import { memoryAdapter } from '../../../src/retrieval/adapters/memory';
import { signalsAdapter } from '../../../src/retrieval/adapters/signals';
import { skillsAdapter } from '../../../src/retrieval/adapters/skills';
import { threadsAdapter } from '../../../src/retrieval/adapters/threads';
import { CrossRetriever } from '../../../src/retrieval/cross';
import type { PlannerModel } from '../../../src/retrieval/plan';
import type { StoreAdapter } from '../../../src/retrieval/types';
import { hashEmbedder, hashVector } from '../support';

export const EVAL_DIR = fileURLToPath(
  new URL('../../../../../tests/eval/retrieval/whole-stack/', import.meta.url),
);

interface Corpus {
  notebook: string;
  memory: {
    path: string;
    key: string;
    title: string;
    state: 'confirmed' | 'suggested';
    by_you: boolean;
    text: string;
  }[];
  sources: { id: string; title: string; passages: { id: string; page: number; text: string }[] }[];
  threads: {
    thread_id: string;
    message_id: string;
    title: string;
    role: 'user' | 'assistant';
    text: string;
  }[];
  skills: { id: string; name: string; steps: string[]; tools: string[]; checks: string[] }[];
  signals: { model: string; name: string; task: string; corrected: number }[];
}
export interface Case {
  id: string;
  question: string;
  expect: string[][];
  stores: RetrievalStore[];
  cite?: string;
}
export interface Thresholds {
  fused: Record<string, number>;
  kept: Record<string, number>;
  small_window: Record<string, number>;
  citations: Record<string, number>;
  plan: Record<string, number>;
}

const read = <T>(name: string): T => JSON.parse(readFileSync(`${EVAL_DIR}${name}`, 'utf8')) as T;
export const loadFixtures = () => ({
  corpus: read<Corpus>('corpus.json'),
  cases: read<{ cases: Case[] }>('cases.json').cases,
  thresholds: read<Thresholds>('thresholds.json'),
});

export interface Metrics {
  cases: number;
  fused: { 'recall@5': number; 'recall@10': number; mrr: number; 'precision@1': number };
  kept: { recall: number };
  small_window: { best_kept: number };
  citations: { marker_accuracy: number; source_cited: number; markers: number };
  /** Candidates that went into the fusion over every question, and the duplicates it removed. */
  fused_in: number;
  merged: number;
  /** Expected groups that were not in the top ten of the fused ranking, or did not reach the request. */
  misses: { case: string; group: string[]; rank: number; kept: boolean }[];
}

export interface EvalOptions {
  planner: 'fallback' | 'oracle';
  /** Stores that hand back nothing. */
  down?: readonly RetrievalStore[];
}

const WS = 'ws_eval';
const THREAD = 'thr_now';
// The model the fixtures' learned lessons are about (signals in corpus.json).
const local: ModelConfig = { ...fakeModel('helper', 'script'), id: 'local/helper', context_window: 128_000 };
const tiny: ModelConfig = { ...local, context_window: 4_000 };

/** Sources as Knowledge hands them back, in miniature: word overlap and hashed meaning, fused by RRF. */
function miniHybrid(corpus: Corpus, query: string, k: number): SearchHit[] {
  const all = corpus.sources.flatMap((s) => s.passages.map((p) => ({ s, p })));
  const qv = hashVector(query);
  const byWords = [...all].sort(
    (a, b) => similarity(query, b.p.text) - similarity(query, a.p.text) || a.p.id.localeCompare(b.p.id),
  );
  const dot = (t: string) => hashVector(t).reduce((n, x, i) => n + x * (qv[i] as number), 0);
  const byMeaning = [...all].sort((a, b) => dot(b.p.text) - dot(a.p.text) || a.p.id.localeCompare(b.p.id));
  const score = new Map<string, number>();
  for (const list of [byWords, byMeaning])
    for (const [i, x] of list.entries()) score.set(x.p.id, (score.get(x.p.id) ?? 0) + 1 / (60 + i + 1));
  return [...all]
    .sort((a, b) => (score.get(b.p.id) ?? 0) - (score.get(a.p.id) ?? 0) || a.p.id.localeCompare(b.p.id))
    .slice(0, k)
    .map(({ s, p }, i) => ({
      kind: 'chunk' as const,
      chunk_id: p.id,
      source_id: s.id,
      source_title: s.title,
      text: p.text,
      heading_path: [],
      page: p.page,
      char_start: 0,
      char_end: p.text.length,
      score: score.get(p.id) ?? 0,
      rerank_score: null,
      ranks: { vector: i + 1, text: i + 1 },
    }));
}

const empty = (store: RetrievalStore): StoreAdapter => ({ store, ask: async () => [] });

function stores(corpus: Corpus, down: ReadonlySet<RetrievalStore>) {
  const near = new Neighbours(hashEmbedder);
  const pick = <T extends StoreAdapter>(a: T): StoreAdapter => (down.has(a.store) ? empty(a.store) : a);
  return {
    memory: pick(
      memoryAdapter({
        pool: async () =>
          corpus.memory.map((m) => ({
            path: m.path,
            key: m.key,
            text: m.text,
            state: m.state,
            byYou: m.by_you,
            at: null,
            title: m.title,
          })),
        near,
        privateFile: async () => false,
      }),
    ),
    threads: pick(
      threadsAdapter({
        search: async (q, limit) =>
          corpus.threads
            .filter((m) => m.text.toLowerCase().includes(q.toLowerCase()))
            .slice(0, limit)
            .map((m) => ({ ...m, updated_at: '2026-11-03T10:00:00Z', notebook_id: corpus.notebook })),
        near,
      }),
    ),
    skills: pick(
      skillsAdapter({
        published: async () =>
          corpus.skills.map((s) => ({
            ...s,
            edited: false,
            updated_at: '2026-11-05T09:00:00Z',
            notebook_id: corpus.notebook,
          })),
        near,
      }),
    ),
    signals: pick(
      signalsAdapter({
        recordOf: (model) => {
          const s = corpus.signals.find((x) => x.model === model);
          return {
            scope: 'global',
            counts: { corrected: s?.corrected ?? 0 },
            last_at: '2026-11-06T09:00:00Z',
          } as unknown as SignalRecord;
        },
        nameOf: (id) => corpus.signals.find((x) => x.model === id)?.name ?? id,
      }),
    ),
  } as Record<Exclude<RetrievalStore, 'sources'>, StoreAdapter>;
}

/** What a model would read under each number, checked against the fixture the passage came from. */
function markerChecks(
  block: string,
  hits: { marker: number; chunk_id: string; source_title: string; page: number | null }[],
  corpus: Corpus,
) {
  const passages = new Map(
    corpus.sources.flatMap((s) => s.passages.map((p) => [p.id, { ...p, title: s.title }] as const)),
  );
  let ok = 0;
  for (const h of hits) {
    const at = block.indexOf(`[${h.marker}] `);
    const next = block.indexOf('"""\n', block.indexOf('"""', at) + 3);
    const seg = at >= 0 && next > at ? block.slice(at, next) : '';
    const want = passages.get(h.chunk_id);
    if (want && seg.includes(want.text) && seg.includes(want.title) && seg.includes(`page ${want.page}`))
      ok++;
  }
  return { ok, total: hits.length };
}

export async function runWholeStack(opts: EvalOptions): Promise<Metrics> {
  const { corpus, cases } = loadFixtures();
  const down = new Set(opts.down ?? []);
  const byQuestion = new Map(cases.map((c) => [c.question, c.stores] as const));
  const planner: PlannerModel | null =
    opts.planner === 'oracle'
      ? async ({ question }) => ({
          text: JSON.stringify({ stores: byQuestion.get(question) ?? [], multi_hop: false }),
          model: 'stub/oracle',
        })
      : null;
  const retriever = new CrossRetriever({ planner, embed: hashEmbedder, stores: stores(corpus, down) });
  const receipts = new MemoryReceiptStore();
  const compiler = new ContextCompiler({
    store: receipts,
    types: DEFAULT_MEMORY_CONFIG.types,
    cross: {
      retriever,
      workspaceId: WS,
      localOnly: async () => false,
      isPrivate: async () => false,
      memoryRead: async () => true,
    },
  });

  const m = {
    r5: 0,
    r10: 0,
    mrr: 0,
    p1: 0,
    kept: 0,
    best: 0,
    markersOk: 0,
    markers: 0,
    cited: 0,
    citeCases: 0,
    asked: 0,
    merged: 0,
  };
  const misses: Metrics['misses'] = [];

  for (const [n, c] of cases.entries()) {
    const search = async () => ({
      response: {
        hits: down.has('sources') ? [] : miniHybrid(corpus, c.question, 8),
        mode: 'hybrid' as const,
        embedder: 'test/hash-256',
        ms: 1,
      },
      via: new Map(),
    });
    const ask = (model: ModelConfig) => ({
      query: c.question,
      notebookId: corpus.notebook,
      model,
      mentioned: false,
      sources: {
        limits: { k: 8, perSource: 4 },
        search,
        meta: { query: c.question, notebookId: corpus.notebook, notebookTitle: 'Eval' },
      },
    });
    const facts = {
      threadId: THREAD,
      userMessageId: `u${n}`,
      assistantMessageId: `a${n}`,
      taskClass: 'chat.default',
    };
    const turn = compiler.turn(facts, { id: `run${n}`, traceId: `t${n}` });
    await turn.limits(undefined, local);
    const got = await turn.retrieve(ask(local));
    const crossed = got.run?.crossed;
    if (!crossed) throw new Error(`no retrieval ran for ${c.id}`);

    // The fused ranking: where each expected group first appears (a member merged into a kept item counts there).
    const order = crossed.fused.items.map((i) => i.c.id);
    const mergedInto = new Map(crossed.fused.merged.map((x) => [x.dropped.id, x.kept] as const));
    const rankOf = (id: string) => {
      const at = order.indexOf(mergedInto.get(id) ?? id);
      return at < 0 ? Number.POSITIVE_INFINITY : at + 1;
    };
    const ranks = c.expect.map((g) => Math.min(...g.map(rankOf)));
    m.r5 += ranks.filter((r) => r <= 5).length / ranks.length;
    m.r10 += ranks.filter((r) => r <= 10).length / ranks.length;
    const first = Math.min(...ranks);
    m.mrr += Number.isFinite(first) ? 1 / first : 0;
    m.p1 += c.expect.some((g) => g.some((id) => (mergedInto.get(id) ?? id) === order[0])) ? 1 : 0;
    m.asked += crossed.found;
    m.merged += crossed.fused.merged.length;

    // What reached the request.
    const row = await receipts.get(facts.assistantMessageId);
    const keptIds = new Set<string>();
    for (const i of row?.parts.evidence?.items ?? []) if (i.included) keptIds.add(`sources:${i.id}`);
    for (const i of row?.parts.retrieval?.items ?? []) if (i.included) keptIds.add(i.id);
    for (const ref of got.picked?.keys() ?? []) keptIds.add(`memory:${ref}`);
    const reached = c.expect.map((g) => g.some((id) => keptIds.has(mergedInto.get(id) ?? id)));
    m.kept += reached.filter(Boolean).length / c.expect.length;
    c.expect.forEach((g, i) => {
      if ((ranks[i] as number) > 10 || !reached[i])
        misses.push({ case: c.id, group: g, rank: ranks[i] as number, kept: !!reached[i] });
    });

    // A number a model could cite points at the passage written under it, with its source and page.
    if (got.grounding) {
      const k = markerChecks(got.grounding.block, got.grounding.trace.hits, corpus);
      m.markersOk += k.ok;
      m.markers += k.total;
    }
    if (c.cite) {
      m.citeCases += 1;
      m.cited += got.grounding?.trace.hits.some((h) => h.chunk_id === c.cite) ? 1 : 0;
    }

    // A very small window still gets the single best item.
    const t2 = compiler.turn(
      { ...facts, userMessageId: `s${n}`, assistantMessageId: `b${n}` },
      { id: `runs${n}`, traceId: `ts${n}` },
    );
    await t2.limits(undefined, tiny);
    const small = await t2.retrieve(ask(tiny));
    const bestId = small.run?.crossed.fused.items[0]?.c;
    const row2 = await receipts.get(`b${n}`);
    const keptSmall = new Set<string>();
    for (const i of row2?.parts.evidence?.items ?? []) if (i.included) keptSmall.add(`sources:${i.id}`);
    for (const i of row2?.parts.retrieval?.items ?? []) if (i.included) keptSmall.add(i.id);
    for (const ref of small.picked?.keys() ?? []) keptSmall.add(`memory:${ref}`);
    m.best += bestId ? (keptSmall.has(bestId.id) ? 1 : 0) : 1;
  }

  const n = cases.length;
  return {
    cases: n,
    fused: { 'recall@5': m.r5 / n, 'recall@10': m.r10 / n, mrr: m.mrr / n, 'precision@1': m.p1 / n },
    kept: { recall: m.kept / n },
    small_window: { best_kept: m.best / n },
    citations: {
      marker_accuracy: m.markers ? m.markersOk / m.markers : 1,
      source_cited: m.citeCases ? m.cited / m.citeCases : 1,
      markers: m.markers,
    },
    fused_in: m.asked,
    merged: m.merged,
    misses,
  };
}

/** Every floor a run misses, in words; empty when it passes. */
export function missed(metrics: Metrics, t: Thresholds): string[] {
  const out: string[] = [];
  const need = (group: string, got: Record<string, number>, floors: Record<string, number>) => {
    for (const [k, floor] of Object.entries(floors))
      if ((got[k] ?? Number.NaN) < floor)
        out.push(`${group} ${k} ${(got[k] ?? Number.NaN).toFixed(3)} is under ${floor.toFixed(3)}`);
  };
  need('fused', metrics.fused, t.fused);
  need('kept', metrics.kept, t.kept);
  need('small window', metrics.small_window, t.small_window);
  need('citations', metrics.citations, t.citations);
  return out;
}
