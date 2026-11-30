/**
 * ------------------------------------------------------------------
 *  Title    |  Springs, by the clock
 *  Ref      |  D11, DX4 · docs/motion.md · DX1 §09 (Motion)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The physics every moving intent runs on, described the
 *           |  way a designer thinks of it (how long it takes to settle
 *           |  and how much it may overshoot) and turned into the
 *           |  stiffness and damping Motion, CSS and our own frame
 *           |  loops need.
 *  How      |  Mass 1. settleMs is the time to come within 1% of the
 *           |  distance; ratio is the damping ratio (1 settles with no
 *           |  overshoot, below 1 overshoots a little). Positions are
 *           |  worked out in closed form from the time since the move
 *           |  began, so a 60 Hz and a 180 Hz screen draw the same
 *           |  curve. SpringValue is interruptible: a new target picks
 *           |  up from where the value is, at the speed it has.
 *  Note     |  springLinear() writes the curve as CSS linear(), so a
 *           |  compositor animation (WAAPI or CSS) follows it exactly.
 * ------------------------------------------------------------------
 */

/** A spring as Motion, CSS and our frame loops use it. Mass is 1. */
export interface Spring {
  stiffness: number;
  damping: number;
  mass: 1;
  /** The time to come within 1% of the distance, in ms. */
  settleMs: number;
  /** Damping ratio: 1 settles with no overshoot; below 1 overshoots a little. */
  ratio: number;
}

/** Within this share of the distance counts as settled. */
export const SETTLE_EPSILON = 0.01;

/** ωt at which a critically damped spring, from rest, is within 1%: (1 + x)e^-x = 0.01. */
const CRITICAL_X = solveCritical(SETTLE_EPSILON);

function solveCritical(eps: number): number {
  let lo = 0;
  let hi = 50;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if ((1 + mid) * Math.exp(-mid) > eps) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The spring that settles in `settleMs` with damping `ratio`. Ratio 1 or more: no overshoot; under 1: the
 * envelope of the swing is within 1% at `settleMs`.
 */
export function springFor(settleMs: number, ratio = 1): Spring {
  if (!(settleMs > 0)) throw new Error(`A spring needs a settle time above 0 ms, not ${settleMs}.`);
  if (!(ratio > 0)) throw new Error(`A spring needs a damping ratio above 0, not ${ratio}.`);
  const t = settleMs / 1000;
  let omega: number;
  if (ratio === 1) {
    // Critically damped: exact.
    omega = CRITICAL_X / t;
  } else if (ratio > 1) {
    // Overdamped: the slow pole gives a first guess; the residue is found exactly, since the error only falls
    // as the spring stiffens.
    const slow = ratio - Math.sqrt(ratio * ratio - 1);
    let lo = Math.log(1 / SETTLE_EPSILON) / (slow * t) / 2;
    let hi = lo * 6;
    const left = (w: number) => Math.abs(springAt({ stiffness: w * w, damping: 2 * ratio * w }, 1, 0, t).x);
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (left(mid) > SETTLE_EPSILON) lo = mid;
      else hi = mid;
    }
    omega = hi;
  } else {
    const env = Math.log(1 / (SETTLE_EPSILON * Math.sqrt(1 - ratio * ratio)));
    omega = env / (ratio * t);
  }
  return {
    stiffness: round(omega * omega, 2),
    damping: round(2 * ratio * omega, 3),
    mass: 1,
    settleMs,
    ratio,
  };
}

const round = (n: number, p: number) => Math.round(n * 10 ** p) / 10 ** p;

/** The damping ratio of a spring given as stiffness and damping (mass 1). */
export const dampingRatio = (s: Pick<Spring, 'stiffness' | 'damping'>): number =>
  s.damping / (2 * Math.sqrt(s.stiffness));

/** How far past its target a spring from rest swings, as a share of the distance (0 when it never does). */
export function overshootOf(s: Pick<Spring, 'stiffness' | 'damping'>): number {
  const z = dampingRatio(s);
  if (z >= 1) return 0;
  return Math.exp((-z * Math.PI) / Math.sqrt(1 - z * z));
}

/**
 * Displacement from the target and velocity, `t` seconds after starting at displacement `x0` with velocity
 * `v0` (units per second). Closed form: frame-rate independent.
 */
export function springAt(
  s: Pick<Spring, 'stiffness' | 'damping'>,
  x0: number,
  v0: number,
  t: number,
): { x: number; v: number } {
  const w = Math.sqrt(s.stiffness);
  const z = s.damping / (2 * w);
  if (t <= 0) return { x: x0, v: v0 };
  if (Math.abs(z - 1) < 1e-6) {
    // x(t) = (A + Bt)e^{-wt}
    const a = x0;
    const b = v0 + w * x0;
    const e = Math.exp(-w * t);
    return { x: (a + b * t) * e, v: (b - w * (a + b * t)) * e };
  }
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z);
    const a = x0;
    const b = (v0 + z * w * x0) / wd;
    const e = Math.exp(-z * w * t);
    const c = Math.cos(wd * t);
    const sn = Math.sin(wd * t);
    const x = e * (a * c + b * sn);
    const v = e * (-z * w * (a * c + b * sn) + (-a * wd * sn + b * wd * c));
    return { x, v };
  }
  // Overdamped: two real roots.
  const r = w * Math.sqrt(z * z - 1);
  const r1 = -z * w + r;
  const r2 = -z * w - r;
  const c2 = (v0 - r1 * x0) / (r2 - r1);
  const c1 = x0 - c2;
  const e1 = Math.exp(r1 * t);
  const e2 = Math.exp(r2 * t);
  return { x: c1 * e1 + c2 * e2, v: c1 * r1 * e1 + c2 * r2 * e2 };
}

/** Progress (0 at the start, 1 at the target) of a move from rest, at `ms` into it. */
export const springProgress = (s: Pick<Spring, 'stiffness' | 'damping'>, ms: number): number =>
  1 - springAt(s, 1, 0, ms / 1000).x;

/**
 * The spring's progress curve as CSS linear(), sampled evenly over its settle time and ending exactly on 1,
 * for a WAAPI or CSS animation that lasts `settleMs`.
 */
export function springLinear(s: Spring, samples = 24): string {
  const pts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const p = i === samples ? 1 : springProgress(s, (s.settleMs * i) / samples);
    pts.push(String(round(p, 4)));
  }
  return `linear(${pts.join(', ')})`;
}

/**
 * A value that moves to its target on a spring and can be given a new target at any moment: it carries on
 * from where it is, at the speed it has (interruptible mid-flight). Time comes from the caller (ms).
 */
export class SpringValue {
  private from = 0;
  private vel = 0;
  private t0 = 0;
  target: number;

  constructor(
    value: number,
    private spring: Pick<Spring, 'stiffness' | 'damping'>,
  ) {
    this.target = value;
    this.from = 0;
  }

  /** The value and its speed (units per second) at `now`. */
  at(now: number): { value: number; velocity: number } {
    const { x, v } = springAt(this.spring, this.from, this.vel, (now - this.t0) / 1000);
    return { value: this.target + x, velocity: v };
  }

  /** Has it come to rest at `now` (within `eps` of the target and nearly still)? */
  settled(now: number, eps = 0.001): boolean {
    const { value, velocity } = this.at(now);
    return Math.abs(value - this.target) <= eps && Math.abs(velocity) <= eps * 10;
  }

  /** Move to `target` from wherever the value is at `now`, keeping its speed. A new spring may be given. */
  set(target: number, now: number, spring?: Pick<Spring, 'stiffness' | 'damping'>): void {
    const cur = this.at(now);
    if (spring) this.spring = spring;
    this.target = target;
    this.from = cur.value - target;
    this.vel = cur.velocity;
    this.t0 = now;
  }

  /** Jump to `value` and stop (Reduced motion, Still). */
  jump(value: number, now: number): void {
    this.target = value;
    this.from = 0;
    this.vel = 0;
    this.t0 = now;
  }
}
