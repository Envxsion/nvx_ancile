/**
 * ------------------------------------------------------------------
 *  Title    |  Downsampling for a chart
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §9.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A chart is drawn at a width, so more points than that
 *           |  width can show are noise sent over the wire. Core cuts a
 *           |  series to at most `max` points before it leaves.
 *  How      |  Largest-triangle-three-buckets: keep the first and last
 *           |  points and, from each bucket between, the one that
 *           |  forms the largest triangle with the previous kept point
 *           |  and the next bucket's average. A peak or a dip survives;
 *           |  a flat stretch collapses. Categories are never
 *           |  downsampled (a bar per thing is the question); they are
 *           |  cut at the cap by the view's own top-N.
 *  Note     |  Pure and deterministic: the same points always give the
 *           |  same answer.
 * ------------------------------------------------------------------
 */

import type { SeriesData } from '@nvx/contracts';

type Point = SeriesData['series'][number]['points'][number];

export function downsample(points: Point[], max: number): Point[] {
  const n = points.length;
  if (max < 3 || n <= max) return points;
  const out: Point[] = [points[0] as Point];
  const size = (n - 2) / (max - 2);
  let a = 0;
  for (let i = 0; i < max - 2; i++) {
    const from = Math.floor((i + 1) * size) + 1;
    const to = Math.min(Math.floor((i + 2) * size) + 1, n);
    let avgX = 0;
    let avgY = 0;
    for (let j = from; j < to; j++) {
      avgX += j;
      avgY += (points[j] as Point).y;
    }
    const len = Math.max(1, to - from);
    avgX /= len;
    avgY /= len;
    const lo = Math.floor(i * size) + 1;
    const hi = Math.min(Math.floor((i + 1) * size) + 1, n - 1);
    const pa = points[a] as Point;
    let best = -1;
    let pick = lo;
    for (let j = lo; j < hi; j++) {
      const area = Math.abs((a - avgX) * ((points[j] as Point).y - pa.y) - (a - j) * (avgY - pa.y));
      if (area > best) {
        best = area;
        pick = j;
      }
    }
    out.push(points[pick] as Point);
    a = pick;
  }
  out.push(points[n - 1] as Point);
  return out;
}

/** Cut every series to `max` points. Returns whether anything was cut. */
export function capSeries(d: SeriesData, max: number): { data: SeriesData; cut: boolean } {
  let cut = false;
  const series = d.series.map((s) => {
    if (s.points.length <= max) return s;
    cut = true;
    // A category axis is never resampled: the view cuts it to its top N. Keep the first `max`.
    return { ...s, points: d.x.kind === 'category' ? s.points.slice(0, max) : downsample(s.points, max) };
  });
  return { data: cut ? { ...d, series } : d, cut };
}
