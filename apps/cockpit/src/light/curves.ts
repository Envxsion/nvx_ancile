/**
 * ------------------------------------------------------------------
 *  Title    |  Curves for the light cycle
 *  Ref      |  ST1 §13 "Smooth by construction"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A value that moves with the clock (how cloudy, how long
 *           |  a shadow, how strong a rim) is a monotone cubic curve
 *           |  through one key per phase: smooth through every phase
 *           |  and never overshooting a key, so a track that should
 *           |  stay between 0 and 1 does.
 *  How      |  pchip() is the Fritsch and Butland monotone cubic,
 *           |  periodic over 24 hours. ease01() is the progress of the
 *           |  surfaces across a handover: near-linear through the
 *           |  middle, so the steps between minutes stay as small as
 *           |  the window allows.
 * ------------------------------------------------------------------
 */

/**
 * A curve through (xs[i], ys[i]) that repeats every `period`. `drift` is added to y each period, for a curve
 * that counts (the index of the phase, which only grows). xs must rise and span less than one period.
 */
export function pchip(
  xs: readonly number[],
  ys: readonly number[],
  period = 24,
  drift = 0,
): (t: number) => number {
  const n = xs.length;
  const X: number[] = [];
  const Y: number[] = [];
  for (let k = -1; k <= 1; k++)
    for (let i = 0; i < n; i++) {
      X.push((xs[i] ?? 0) + k * period);
      Y.push((ys[i] ?? 0) + k * drift);
    }
  const m = X.length;
  const h: number[] = [];
  const d: number[] = [];
  const sl = new Array<number>(m).fill(0);
  for (let i = 0; i < m - 1; i++) {
    h.push((X[i + 1] ?? 0) - (X[i] ?? 0));
    d.push(((Y[i + 1] ?? 0) - (Y[i] ?? 0)) / (h[i] ?? 1));
  }
  sl[0] = d[0] ?? 0;
  sl[m - 1] = d[m - 2] ?? 0;
  for (let i = 1; i < m - 1; i++) {
    const a = d[i - 1] ?? 0;
    const b = d[i] ?? 0;
    const hp = h[i - 1] ?? 1;
    const hn = h[i] ?? 1;
    sl[i] = a * b <= 0 ? 0 : (3 * (hp + hn)) / ((2 * hn + hp) / a + (hn + 2 * hp) / b);
  }
  const x0 = xs[0] ?? 0;
  return (t: number) => {
    const x = ((((t - x0) % period) + period) % period) + x0;
    let lo = 0;
    let hi = m - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((X[mid] ?? 0) <= x) lo = mid;
      else hi = mid;
    }
    const hl = h[lo] ?? 1;
    const u = (x - (X[lo] ?? 0)) / hl;
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * (Y[lo] ?? 0) +
      (u3 - 2 * u2 + u) * hl * (sl[lo] ?? 0) +
      (-2 * u3 + 3 * u2) * (Y[lo + 1] ?? 0) +
      (u3 - u2) * hl * (sl[lo + 1] ?? 0)
    );
  };
}

const easeCurve = /* @__PURE__ */ pchip([0, 0.1, 0.9], [0, 0.07, 0.93], 1, 1);
/** The surfaces' progress across a handover window, 0 to 1: near-linear through the middle. */
export const ease01 = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : easeCurve(u));
