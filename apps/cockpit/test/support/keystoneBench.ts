/**
 * ------------------------------------------------------------------
 *  Title    |  The Keystone typing bench, as one page script
 *  Ref      |  UI glitch pass (25 Nov) · scripts/perf-keystone-typing.mjs
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Time what each key typed into the bar costs the
 *           |  matcher: rank() over the fixed corpus, once per key,
 *           |  as the bar does it.
 *  How      |  scripts/perf-keystone-typing.mjs builds this file with
 *           |  Vite as a minified production bundle and runs it in
 *           |  Chromium, so what is timed is what ships, on the engine
 *           |  the app runs on. Cold means the first pass of a fresh
 *           |  page (nothing prepared yet); warm is the median of
 *           |  several passes after it.
 *  Note     |  Not a test: the budget lives in the script.
 * ------------------------------------------------------------------
 */

import { rank } from '../../src/keystone/rank';
import { CORPUS_NOW, corpus, KEYS } from './keystoneCorpus';

export interface KeyTiming {
  key: string;
  cold: number;
  warm: number;
  rows: number;
}

const counts = { 'thread:t3': { n: 6, last: CORPUS_NOW - 3_600_000 } };

/** One pass over the keys of the sentence in the bug report. */
export function measure(passes = 7): KeyTiming[] {
  const items = corpus();
  const run = (query: string) => {
    const t0 = performance.now();
    const r = rank(items, { query, notebookId: 'nb_1', counts, now: CORPUS_NOW });
    return { ms: performance.now() - t0, rows: r.count };
  };
  const cold = KEYS.map((k) => run(k));
  const warm = KEYS.map(() => [] as number[]);
  for (let p = 0; p < passes; p++) for (const [i, k] of KEYS.entries()) warm[i]?.push(run(k).ms);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  return KEYS.map((key, i) => ({
    key,
    cold: cold[i]?.ms ?? 0,
    warm: median(warm[i] ?? []),
    rows: cold[i]?.rows ?? 0,
  }));
}
