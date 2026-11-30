/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Test search
 *  Ref      |  SR3 · M11 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the panel: before a question, while it
 *           |  searches, a ranked list where some passages would go
 *           |  in and some not, nothing matched, a failed search, a
 *           |  list with more left out than kept, each of the four
 *           |  modes, and long titles and excerpts.
 *  How      |  TestSearchView is drawn from fixtures checked against
 *           |  the contract.
 * ------------------------------------------------------------------
 */

import { type ContextMode, SearchTestResponse } from '@nvx/contracts';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { TestSearchView, type TestSearchViewProps } from './TestSearch';

const hit = (n: number, over: Record<string, unknown> = {}) => ({
  rank: n,
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  page: n,
  kind: 'chunk',
  score: Math.max(0.01, 0.92 - n * 0.09),
  rerank_score: n <= 3 ? 0.97 - n * 0.08 : null,
  ranks: { vector: n, text: n === 2 ? null : n + 1 },
  excerpt:
    'The P-300 pump moves forty-two litres a minute at full speed. Service it every six hundred running hours.',
  would_include: true,
  left_out: null,
  ...over,
});

const result = (over: Record<string, unknown> = {}): SearchTestResponse =>
  fixture(SearchTestResponse, {
    notebook_id: 'nbk_1',
    query: 'How fast is the P-300 pump?',
    mode: 'balanced',
    window: 200_000,
    search_mode: 'hybrid',
    embedder: 'local/bge-small',
    ms: 7,
    evidence_budget: 4_000,
    hits: [
      hit(1),
      hit(2),
      hit(3),
      hit(4, { would_include: false, left_out: 'budget' }),
      hit(5, { would_include: false, left_out: 'low_score', score: 0.01 }),
    ],
    ...over,
  });

// The tile scrolls on purpose: the Sources panel that this takes over scrolls, so a long result is read by scrolling.
const panel = (c: StoryCtx, p: Partial<TestSearchViewProps> = {}) => (
  <div
    style={{
      padding: 12,
      minWidth: 0,
      height: '100%',
      boxSizing: 'border-box',
      overflow: 'auto',
      overscrollBehavior: 'contain',
      scrollPadding: 8,
    }}
  >
    <TestSearchView
      query={c.hard ? c.str.sentence : 'How fast is the P-300 pump?'}
      mode="balanced"
      state="done"
      result={result()}
      onQuery={() => undefined}
      onMode={() => undefined}
      onRun={() => undefined}
      onDone={() => undefined}
      {...p}
    />
  </div>
);

const mode = (m: ContextMode, budget: number, window: number) => (c: StoryCtx) =>
  panel(c, { mode: m, result: result({ mode: m, evidence_budget: budget, window }) });

export default defineStories({
  id: 'sources.test-search',
  title: 'Test search',
  minTile: [280, 160],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  states: {
    loading: (c) => panel(c, { state: 'searching', result: null }),
    empty: (c) => panel(c, { result: result({ hits: [] }) }),
    error: (c) =>
      panel(c, {
        state: 'error',
        result: null,
        failure: {
          title: 'Source search is unavailable',
          hint: 'Check that the Knowledge service is running (see Health), then try again.',
        },
      }),
    partial: (c) => panel(c),
    cancelled: na('A search is one quick read; there is nothing to stop part way.'),
    offline: (c) =>
      panel(c, {
        state: 'error',
        result: null,
        failure: { title: 'NVX Ancile is not answering', hint: 'Check that it is running, then try again.' },
      }),
    private: na('A private notebook is searched the same way, with the question embedded on this computer.'),
    noKey: na(
      'The search needs no key: passages are matched on this computer unless you chose a hosted model.',
    ),
    overBudget: (c) =>
      panel(c, {
        result: result({
          evidence_budget: 480,
          hits: c.list({ normal: 8, hard: 20 }, (i) =>
            hit(i + 1, i === 0 ? {} : { would_include: false, left_out: 'budget' }),
          ),
        }),
      }),
    modelUnavailable: na('No model is asked; the panel only searches and ranks.'),

    idle: (c) => panel(c, { state: 'idle', result: null }),
    minimal: mode('minimal', 288, 8_000),
    deep: mode('deep', 24_000, 200_000),
    handoff: mode('handoff', 4_800, 200_000),
    longTitles: (c) =>
      panel(c, {
        result: result({
          hits: [
            hit(1, {
              source_title: `${c.str.title} ${c.str.title} ${c.str.title}`,
              excerpt: c.str.sentence.repeat(6),
            }),
            hit(2, { source_title: c.str.slug.repeat(5) }),
          ],
        }),
      }),
  },
});
