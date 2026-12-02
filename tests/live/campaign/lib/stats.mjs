/**
 * ------------------------------------------------------------------
 *  Title    |  Small numbers for latency and rates
 *  Ref      |  live campaign (RX1 planner latency, decisions, measures)
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Percentiles for a list of timings, and a rate with the
 *           |  honest upper bound a small sample allows, so "0 false
 *           |  allows in 40 tries" is not reported as "never".
 *  How      |  `percentile(xs, p)` is the nearest-rank percentile.
 *           |  `upperBound95(misses, n)` is the one-sided 95% upper
 *           |  bound on the true rate (Clopper-Pearson for 0 misses is
 *           |  1 - 0.05^(1/n); otherwise the Wilson upper bound).
 *  Note     |  Pure. No network, no model.
 * ------------------------------------------------------------------
 */

export function percentile(xs, p) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(s.length, rank) - 1];
}

export const median = (xs) => percentile(xs, 50);

export function summarise(xs) {
  const s = xs.filter(Number.isFinite);
  return {
    n: s.length,
    min: s.length ? Math.min(...s) : null,
    p50: percentile(s, 50),
    p95: percentile(s, 95),
    max: s.length ? Math.max(...s) : null,
  };
}

/** The most the true rate can be, with 95% confidence, after `misses` out of `n`. */
export function upperBound95(misses, n) {
  if (n <= 0) return 1;
  if (misses <= 0) return 1 - 0.05 ** (1 / n);
  const z = 1.645;
  const p = misses / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return Math.min(1, (c + m) / d);
}

/** "1 in 100" as a fraction, for a measure that says "at most 1 in 100". */
export const ratio = (a, b) => (b > 0 ? a / b : 0);
