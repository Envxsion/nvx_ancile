/**
 * ------------------------------------------------------------------
 *  Title    |  The phases of the day
 *  Ref      |  ST1 §13 "A character for every phase"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When each phase is, what each is like, and how far the
 *           |  surfaces have moved across a handover at a given time.
 *           |  The eleven keyframes run from before dawn by Day to the
 *           |  small hours by Night; between them every track is a
 *           |  monotone cubic, so the light never jumps.
 *  How      |  A keyframe is one number per track (how cloudy, how
 *           |  long the cast, how strong the rim). anchorsFor() places
 *           |  the keyframes on the day: Day from `s` to `e`, with the
 *           |  handover windows centred on those two times, and
 *           |  buildTracks() draws the curves. phiAt() is the surfaces'
 *           |  progress: 0 the Day theme's, 1 the Night theme's.
 *  Note     |  Times are hours on the 24-hour local clock. The Day
 *           |  keyframes are by the sun in the sky; with one theme all
 *           |  day the night keyframes are that theme's own lamp-lit
 *           |  evening (see engine.ts). Ported from the approved light prototype with
 *           |  its numbers unchanged.
 * ------------------------------------------------------------------
 */

import { ease01, pchip } from './curves';

export type Mode = 'two' | 'day' | 'night';

/** What the light cycle needs of the choice. */
export interface LightPlan {
  mode: Mode;
  /** Day starts (the flip at dawn), in hours. */
  s: number;
  /** Day ends (the flip at dusk), in hours. */
  e: number;
  /** The transition length in minutes: the window is this long, centred on each flip. */
  tr: number;
}

/** Index: 0 before dawn (Day), 1 morning, 2 late morning, 3 noon, 4 afternoon, 5 golden hour, 6 dusk, 7 evening, 8 midnight, 9 small hours, 10 before dawn (Night). */
export const PHASE_NAMES = [
  'Before dawn',
  'Cloudy morning',
  'Late morning',
  'Noon',
  'Afternoon',
  'Golden hour',
  'Dusk',
  'Evening',
  'Midnight',
  'Small hours',
  'Before dawn',
] as const;

/** One number per phase, in the order of PHASE_NAMES. */
export const TRACKS = {
  cloud: [0.16, 0.9, 0.34, 0, 0.08, 0.18, 0.2, 0.16, 0.12, 0.12, 0.2],
  /** cool grey cloud, warm cloud, moonlit haze */
  cwA: [1, 1, 1, 1, 0.7, 0, 0, 0, 0, 0, 0],
  cwB: [0, 0, 0, 0, 0.3, 1, 0.5, 0, 0, 0, 0],
  cwN: [0, 0, 0, 0, 0, 0, 0.5, 1, 1, 1, 1],
  pools: [0, 0.1, 1, 0.1, 0, 0, 0, 0, 0, 0, 0],
  rim: [0.85, 0.85, 0.9, 1, 1, 1, 1, 0.8, 0.7, 0.6, 0.8],
  /** Faint stars: Beautiful only. */
  stars: [0, 0, 0, 0, 0, 0, 0, 0.14, 0.55, 0.42, 0.12],
  /** Dust in golden light: Beautiful only. */
  motes: [0, 0, 0, 0, 0, 1, 0.3, 0, 0, 0, 0],
  texD: [1, 1, 1, 1, 1, 1, 0.62, 0, 0, 0, 0],
  texN: [0, 0, 0, 0, 0, 0, 0.38, 1, 0.78, 0.66, 0.88],
  /** The tiles' own casts, in the gutters: they follow the sun. Short and beneath at noon, long and soft at golden hour. */
  castX: [6, 14, 9, 0, -14, -46, -36, -8, 0, 0, 5],
  castY: [4, 6, 7, 7, 10, 13, 14, 12, 12, 12, 12],
  castO: [0.5, 0.55, 0.8, 1, 1, 0.95, 0.55, 0.3, 0.3, 0.3, 0.35],
  castSoft: [0.9, 0.8, 0.5, 0, 0.3, 0.85, 1, 1, 1, 1, 0.9],
  /** How strongly the bars take the colour of the light. */
  barA: [0.55, 0.5, 0.55, 0.38, 0.55, 0.7, 0.65, 0.55, 0.5, 0.45, 0.55],
  /** Seconds per breath of a live rim by Night: slower in the small hours. */
  breath: [3.6, 3.6, 3.6, 3.6, 3.6, 3.6, 3.6, 3.6, 4.8, 6.8, 4.2],
} as const satisfies Record<string, readonly number[]>;
export type TrackName = keyof typeof TRACKS;

/** With one Day theme all day: how far the night phases are drawn as a soft lamp-lit evening. */
export const LAMP_LEVEL = [0.7, 0, 0, 0, 0, 0, 0.55, 0.62, 1, 0.92, 0.72] as const;

export interface Anchor {
  /** The phase (an index into TRACKS' arrays). */
  k: number;
  /** The time it is at its keyframe, in hours; rising, and not past one period. */
  t: number;
}

const wrap24 = (t: number) => ((t % 24) + 24) % 24;
/** The signed distance between two times on the 24-hour clock, -12 to 12. */
export const signedDist = (a: number, b: number): number => ((a - b + 36) % 24) - 12;

/** Where each phase's keyframe falls on the day. With two themes the handover windows are the dawn and dusk phases. */
export function anchorsFor(plan: LightPlan): Anchor[] {
  const { s } = plan;
  const e = plan.e < plan.s ? plan.e + 24 : plan.e;
  const h = plan.tr / 120;
  const D = e - s;
  const N = 24 - D;
  const raw: [number, number][] =
    plan.mode === 'two'
      ? [
          [10, s - h],
          [1, s + h],
          [2, s + 0.3 * D],
          [3, s + 0.5 * D],
          [4, s + 0.72 * D],
          [5, e - 0.1 * D],
          [6, e],
          [7, e + h],
          [8, e + 0.45 * N],
          [9, e + 0.75 * N],
        ]
      : [
          [0, s - 1.2],
          [1, s + 0.06 * D],
          [2, s + 0.3 * D],
          [3, s + 0.5 * D],
          [4, s + 0.72 * D],
          [5, e - 0.1 * D],
          [6, e + 0.04 * N],
          [7, e + 0.15 * N],
          [8, e + 0.45 * N],
          [9, e + 0.75 * N],
        ];
  return raw.map(([k, t]) => ({ k, t }));
}

export interface Curves {
  anchors: Anchor[];
  /** The phase index as a real number: its integer part is the keyframe before the time, its fraction how far toward the next. */
  progress: (t: number) => number;
  track: (name: TrackName, t: number) => number;
  n: number;
}

/** The curves for one plan: the progress through the keyframes, and every track. */
export function buildCurves(plan: LightPlan): Curves {
  const anchors = anchorsFor(plan);
  const n = anchors.length;
  const ts = anchors.map((a) => a.t);
  for (let i = 1; i < n; i++) while ((ts[i] ?? 0) <= (ts[i - 1] ?? 0)) ts[i] = (ts[i] ?? 0) + 24;
  const progress = pchip(
    ts,
    ts.map((_, i) => i),
    24,
    n,
  );
  const fns = {} as Record<TrackName, (t: number) => number>;
  for (const name of Object.keys(TRACKS) as TrackName[])
    fns[name] = pchip(
      ts,
      anchors.map((a) => TRACKS[name][a.k] ?? 0),
    );
  return { anchors, progress, track: (name, t) => fns[name](t), n };
}

/** The name of the phase it is at hour `t` (a handover window is named for what it is). */
export function phaseName(plan: LightPlan, curves: Curves, t: number): string {
  const tt = wrap24(t);
  const h = plan.tr / 120;
  if (plan.mode === 'two' && Math.abs(signedDist(tt, plan.e)) <= h) return 'Dusk';
  if (plan.mode === 'two' && Math.abs(signedDist(tt, plan.s)) <= h) return 'Dawn';
  const p = curves.progress(tt);
  const n = curves.n;
  const i = ((Math.floor(p) % n) + n) % n;
  const x = p - Math.floor(p);
  const k = curves.anchors[x < 0.5 ? i : (i + 1) % n]?.k ?? 0;
  return PHASE_NAMES[k] ?? '';
}

/** The surfaces' progress at hour `t`: 0 the Day theme's, 1 the Night theme's. Eased across each window. */
export function phiAt(plan: LightPlan, t: number): number {
  const tt = wrap24(t);
  if (plan.mode === 'night') return 1;
  if (plan.mode === 'day') return 0;
  const h = plan.tr / 120;
  const dd = signedDist(tt, plan.e);
  const ds = signedDist(tt, plan.s);
  if (Math.abs(dd) <= h) return ease01((dd + h) / (2 * h));
  if (Math.abs(ds) <= h) return 1 - ease01((ds + h) / (2 * h));
  return daySide(plan, tt) ? 0 : 1;
}

/** Whether `t` is in Day (true) or Night (false) outside the windows. */
export function daySide(plan: LightPlan, t: number): boolean {
  const tt = wrap24(t);
  if (plan.mode === 'night') return false;
  if (plan.mode === 'day') return true;
  return plan.s <= plan.e ? tt >= plan.s && tt < plan.e : tt >= plan.s || tt < plan.e;
}

/** Whether `t` is inside either handover window. */
export function inWindow(plan: LightPlan, t: number): boolean {
  if (plan.mode !== 'two') return false;
  const h = plan.tr / 120 + 1e-9;
  return Math.abs(signedDist(t, plan.e)) <= h || Math.abs(signedDist(t, plan.s)) <= h;
}
