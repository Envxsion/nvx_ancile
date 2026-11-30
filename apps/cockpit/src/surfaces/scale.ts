/**
 * ------------------------------------------------------------------
 *  Title    |  Chart arithmetic
 *  Ref      |  roadmap DI1, GU3, GU5 · spec DI3 §3.4, §4, §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few numbers a chart needs and a model must never
 *           |  choose: where zero is, where the ticks fall, how a value
 *           |  becomes a position, and which rows of a long table are
 *           |  worth drawing.
 *  How      |  Pure functions, no DOM. A bar's domain starts at zero
 *           |  and is never truncated (a bar over a cut axis lies); a
 *           |  line's domain fits its data with a little air, and holds
 *           |  zero when the data is close to it; an area starts at
 *           |  zero. Ticks are the nice numbers (1, 2, 2.5, 5 times a
 *           |  power of ten). A flat series gets a domain with a
 *           |  height, so it draws as a line and not as nothing.
 *           |  tickWords writes a tick short ("$2", "1.2M tokens" is
 *           |  "1.2M") from the closed list of formats.
 *  Note     |  windowRange is the table's windowing: fixed row height,
 *           |  plain arithmetic, as shell/WindowedList.tsx does it.
 * ------------------------------------------------------------------
 */

import { compact, dateWords, type ViewFormat } from '@nvx/contracts';

/** The nice step for a range split into about `count` parts: 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(range: number, count: number): number {
  if (!(range > 0) || count < 1) return 1;
  const raw = range / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return m * pow;
}

/** Ticks from the first nice number at or below `min` to the first at or above `max`. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    const s = niceStep(Math.abs(min) || 1, count);
    return niceTicks(min - s, max + s, count);
  }
  const step = niceStep(max - min, count);
  const first = Math.floor(min / step + 1e-9) * step;
  const out: number[] = [];
  for (let v = first; v < max + step * 0.999; v += step) out.push(Math.round(v / step) * step);
  return out;
}

export type Domain = [number, number];

/** A bar starts at zero and ends at the first nice tick over the largest value. Never cut. */
export function barDomain(values: number[]): Domain {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  if (max === 0 && min === 0) return [0, 1];
  const t = niceTicks(min, max);
  return [t[0] as number, t[t.length - 1] as number];
}

/** A line fits its data, and holds zero when the data is near it (within a fifth of the spread above it). */
export function lineDomain(values: number[]): Domain {
  if (values.length === 0) return [0, 1];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const floor = lo >= 0 && lo <= (hi - lo) * 0.2 + 1e-12 * hi ? 0 : lo;
  const t = niceTicks(floor, hi);
  return [t[0] as number, t[t.length - 1] as number];
}

/** An area is a quantity: it starts at zero. */
export const areaDomain = barDomain;

/** A function from the domain to the range. A flat domain maps to the middle of the range. */
export function linear(domain: Domain, range: Domain): (v: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d1 === d0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

/** The slots of a band axis: n things spread over a length, with a gap between. */
export function band(n: number, length: number, gap = 0.25): { at: (i: number) => number; width: number } {
  const step = n > 0 ? length / n : length;
  const width = step * (1 - gap);
  return { at: (i) => i * step + (step - width) / 2, width };
}

/** A tick, written short from the closed list of formats. */
export function tickWords(format: ViewFormat, v: number): string {
  switch (format) {
    case 'currency': {
      const a = Math.abs(v);
      if (a >= 1000) return `$${compact(v)}`;
      if (a >= 1 || v === 0) return `$${Number.isInteger(v) ? v : +v.toFixed(2)}`;
      return `$${+v.toFixed(a < 0.01 ? 4 : 3)}`;
    }
    case 'percent':
      return `${Math.round(v * 100)}%`;
    case 'bytes':
      return v === 0 ? '0' : compact(v);
    case 'duration':
      return v >= 60_000
        ? `${Math.round(v / 60_000)} min`
        : v >= 1000
          ? `${+(v / 1000).toFixed(1)} s`
          : `${Math.round(v)} ms`;
    case 'date':
      return dateWords(v);
    default:
      return compact(v);
  }
}

/** Evenly chosen indices for axis labels: at most `max`, always the first and the last. */
export function labelIndices(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out = new Set<number>([0, n - 1]);
  for (let k = 1; k < max - 1; k++) out.add(Math.round((k * (n - 1)) / (max - 1)));
  return [...out].sort((a, b) => a - b);
}

/** Which rows of `total` a scroller draws: those in view plus `overscan` either side. */
export function windowRange(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  total: number,
  overscan = 8,
): { from: number; to: number } {
  const first = Math.min(total, Math.floor(Math.max(0, scrollTop) / rowHeight));
  const last = Math.min(total, Math.ceil((Math.max(0, scrollTop) + viewport) / rowHeight));
  return { from: Math.max(0, first - overscan), to: Math.min(total, last + overscan) };
}
