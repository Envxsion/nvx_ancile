/**
 * ------------------------------------------------------------------
 *  Title    |  Whole-stack retrieval targets, held in CI (RX1)
 *  Ref      |  tests/eval/retrieval/whole-stack/ · tests/eval/README.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Retrieval is measured across memory, sources, threads,
 *           |  skills and what has been learned together, and the
 *           |  build fails when it gets worse: recall@5 and recall@10
 *           |  over the fused ranking, MRR, how much of what is
 *           |  expected reaches the request, whether the best item
 *           |  survives a tiny window, and whether a citation number
 *           |  points at the passage written under it.
 *  How      |  `runWholeStack` (whole-stack/run.ts) over the labelled
 *           |  corpus and questions in tests/eval/retrieval/whole-stack,
 *           |  against thresholds.json. Offline: the hash embedder, no
 *           |  planner (the fallback, which asks every store) or a stub
 *           |  planner, and no network. A last test makes a store go
 *           |  quiet and checks the floors catch it, so a floor that
 *           |  could never fail is found out.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { loadFixtures, type Metrics, missed, runWholeStack } from './whole-stack/run';

const line = (name: string, m: Metrics) =>
  `${name}: recall@5 ${m.fused['recall@5'].toFixed(3)} recall@10 ${m.fused['recall@10'].toFixed(3)} MRR ${m.fused.mrr.toFixed(3)} ` +
  `P@1 ${m.fused['precision@1'].toFixed(3)} kept ${m.kept.recall.toFixed(3)} small-window best ${m.small_window.best_kept.toFixed(3)} ` +
  `citations ${m.citations.marker_accuracy.toFixed(3)} (${m.citations.markers} numbers) cited ${m.citations.source_cited.toFixed(3)} ` +
  `fused in ${m.fused_in} merged ${m.merged}`;

describe('the labelled set is whole', () => {
  const { corpus, cases } = loadFixtures();
  const ids = new Set<string>([
    ...corpus.memory.map((m) => `memory:${m.path}#${m.key}`),
    ...corpus.sources.flatMap((s) => s.passages.map((p) => `sources:${p.id}`)),
    ...corpus.threads.map((t) => `threads:${t.message_id}`),
    ...corpus.skills.map((s) => `skills:${s.id}`),
    ...corpus.signals.map((s) => `signals:${s.model}|${s.task}`),
  ]);

  it('has enough questions, each with its own id, and spans all five stores', () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    const stores = new Set(cases.flatMap((c) => c.expect.flat().map((id) => id.split(':')[0])));
    expect([...stores].sort()).toEqual(['memory', 'signals', 'skills', 'sources', 'threads']);
  });

  it('names only items that exist, and a passage to cite only where it is expected', () => {
    for (const c of cases) {
      for (const id of c.expect.flat()) expect(ids.has(id), `${c.id}: ${id}`).toBe(true);
      if (c.cite) expect(c.expect.flat(), c.id).toContain(`sources:${c.cite}`);
    }
  });
});

describe('whole-stack retrieval holds its floors', () => {
  const { thresholds } = loadFixtures();

  it('with no planning model (every store is asked): the CI floors', async () => {
    const got = await runWholeStack({ planner: 'fallback' });
    console.log(line('every store asked', got));
    if (process.env.SHOW_MISSES) console.log(JSON.stringify(got.misses, null, 1));
    expect(missed(got, thresholds)).toEqual([]);
    // The fusion did remove duplicates, and every number a model could cite pointed at its passage.
    expect(got.merged).toBeGreaterThan(0);
    expect(got.citations.markers).toBeGreaterThan(0);
    expect(got.citations.marker_accuracy).toBe(1);
  });

  it('with a planner that names the right stores: the same floors, and far fewer candidates to fuse', async () => {
    const every = await runWholeStack({ planner: 'fallback' });
    const planned = await runWholeStack({ planner: 'oracle' });
    console.log(line('planned stores', planned));
    expect(missed(planned, thresholds)).toEqual([]);
    expect(1 - planned.fused_in / every.fused_in).toBeGreaterThanOrEqual(thresholds.plan.fusion_saved ?? 0);
  });

  it('the floors can fail: a store that hands back nothing is caught', async () => {
    for (const down of ['threads', 'memory', 'sources'] as const) {
      const got = await runWholeStack({ planner: 'fallback', down: [down] });
      expect(missed(got, thresholds).length, `${down} down`).toBeGreaterThan(0);
    }
  });
});
