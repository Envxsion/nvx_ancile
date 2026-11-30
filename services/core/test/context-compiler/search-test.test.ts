/**
 * ------------------------------------------------------------------
 *  Title    |  Test search: how passages rank for a query (SR3, M11)
 *  Ref      |  docs/api.md (Test search) · context-compiler/search-test.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real route and the recorded retriever: a
 *           |  query is searched as a turn would search the notebook,
 *           |  each passage comes back in the order it ranked with the
 *           |  score parts Core has (the fused score, the reranker's,
 *           |  the rank by meaning and by words), and whether a turn
 *           |  in the chosen mode would give it to the model, and if
 *           |  not why. Nothing is recorded, and no answer is made.
 * ------------------------------------------------------------------
 */

import type { SearchHit, SearchResponse, SearchTestResponse } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Retriever } from '../../src/conductor/retrieval';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const hit = (n: number, score: number, over: Partial<SearchHit> = {}): SearchHit => ({
  kind: 'chunk',
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  text: `Passage ${n}. ${'The P-300 pump moves forty-two litres a minute. '.repeat(30)}`.slice(0, 1_800),
  heading_path: ['Specs'],
  page: n,
  char_start: n * 100,
  char_end: n * 100 + 1_800,
  score,
  rerank_score: score > 0.5 ? Math.round((score + 0.04) * 100) / 100 : null,
  ranks: { vector: n, text: n + 1 },
  ...over,
});

function retriever(hits: SearchHit[]): { r: Retriever; asked: { query: string; k: number }[] } {
  const asked: { query: string; k: number }[] = [];
  return {
    asked,
    r: {
      search: async ({ query, k }) => {
        asked.push({ query, k });
        return { hits, mode: 'hybrid', embedder: 'local/test', ms: 7 } satisfies SearchResponse;
      },
    },
  };
}

const ask = async (q: string, mode = 'balanced', extra = '') =>
  h.call<SearchTestResponse>(
    'GET',
    `/notebooks/nbk_pumps/search-test?q=${encodeURIComponent(q)}&mode=${mode}${extra}`,
  );

describe('Test search', () => {
  it('lists the passages in the order they ranked, with every score part Core has', async () => {
    const { r, asked } = retriever([hit(1, 0.9), hit(2, 0.7), hit(3, 0.4, { kind: 'insight' })]);
    h = await harness({ contextCompiler: true, retriever: r });
    const res = await ask('How fast is the P-300 pump?');
    expect(res.status).toBe(200);
    expect(asked).toEqual([{ query: 'How fast is the P-300 pump?', k: 8 }]);
    const b = res.body;
    expect(b).toMatchObject({
      notebook_id: 'nbk_pumps',
      query: 'How fast is the P-300 pump?',
      mode: 'balanced',
      search_mode: 'hybrid',
      embedder: 'local/test',
    });
    expect(b.hits.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(b.hits[0]).toMatchObject({
      chunk_id: 'chk_1',
      source_title: 'Source 1',
      page: 1,
      score: 0.9,
      rerank_score: 0.94,
      ranks: { vector: 1, text: 2 },
      kind: 'chunk',
    });
    expect(b.hits[0]?.excerpt.startsWith('Passage 1.')).toBe(true);
    expect(b.hits[0]?.excerpt.length).toBeLessThanOrEqual(240);
    expect(b.hits[2]).toMatchObject({ kind: 'insight', rerank_score: null });
  });

  it('says whether a turn would give each passage to the model, and why not', async () => {
    // Two strong passages and two far weaker ones.
    const { r } = retriever([hit(1, 0.9), hit(2, 0.8), hit(3, 0.05), hit(4, 0.01)]);
    h = await harness({ contextCompiler: true, retriever: r });
    const b = (await ask('pump')).body;
    expect(b.hits.map((x) => [x.would_include, x.left_out])).toEqual([
      [true, null],
      [true, null],
      [false, 'low_score'],
      [false, 'low_score'],
    ]);
    expect(b.evidence_budget).toBeGreaterThan(0);
  });

  it('reads the room from the mode and the window: a deep question has more of it', async () => {
    const many = Array.from({ length: 16 }, (_, i) => hit(i + 1, 0.95 - i * 0.01));
    const { r, asked } = retriever(many);
    h = await harness({ contextCompiler: true, retriever: r });
    const balanced = (await ask('pump', 'balanced', '&window=32000')).body;
    const deep = (await ask('pump', 'deep', '&window=200000')).body;
    expect(asked.map((a) => a.k)).toEqual([8, 16]);
    const would = (x: SearchTestResponse) => x.hits.filter((p) => p.would_include).length;
    expect(deep.evidence_budget).toBeGreaterThan(balanced.evidence_budget);
    expect(would(deep)).toBeGreaterThan(would(balanced));
    // What does not fit says so.
    expect(balanced.hits.filter((p) => !p.would_include).every((p) => p.left_out === 'budget')).toBe(true);
    expect(deep.window).toBe(200_000);
  });

  it('is a read: it records nothing and makes no answer', async () => {
    const { r } = retriever([hit(1, 0.9)]);
    h = await harness({ contextCompiler: true, retriever: r });
    await ask('pump');
    expect(h.provider.calls).toHaveLength(0);
    const store = h.contextCompiler?.deps.store as unknown as { rows: Map<string, unknown> };
    expect(store.rows.size).toBe(0);
  });

  it('refuses an empty query, an unknown mode and a notebook that is not there', async () => {
    const { r } = retriever([hit(1, 0.9)]);
    h = await harness({ contextCompiler: true, retriever: r });
    expect((await ask('   ')).status).toBe(400);
    expect((await ask('pump', 'enormous')).status).toBe(400);
    expect((await ask('pump', 'balanced', '&window=-5')).status).toBe(400);
    const gone = await h.call('GET', '/notebooks/nbk_missing/search-test?q=pump');
    expect(gone.status).toBe(404);
  });

  it('says so when the sources cannot be searched, rather than listing nothing', async () => {
    const down: Retriever = {
      search: async () => {
        throw new Error('connection refused');
      },
    };
    h = await harness({ contextCompiler: true, retriever: down });
    const res = await h.call<{ error?: { code: string } }>('GET', '/notebooks/nbk_pumps/search-test?q=pump');
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).toContain('knowledge.unavailable');
  });
});
