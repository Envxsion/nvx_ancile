/**
 * ------------------------------------------------------------------
 *  Title    |  The four-beat stagger
 *  Ref      |  D11, DX4 (many elements at once, long lists) · DX1 §15
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  How a list arrives: a steady four-beat stagger, then
 *           |  everything else at once. Never a slow cascade, and no
 *           |  per-row springs on a long list.
 *  How      |  staggerPlan(count) is pure. Rows 0 to 3 arrive one beat
 *           |  apart, each on the Arrive intent. Every row after them
 *           |  arrives together on the fourth beat: in a short list it
 *           |  fades (no travel), and in a long one it is not animated
 *           |  row by row at all: the caller fades their group once.
 *           |  The whole list has landed by beats x 4 plus one Arrive.
 *           |  Reduced motion and Still keep no beats: one fade, or
 *           |  nothing.
 * ------------------------------------------------------------------
 */

import { type MotionContext, readMotionContext } from './context';
import { resolveIntent } from './resolve';

/** Rows that get a beat of their own. */
export const STAGGER_BEATS = 4;
/** Above this many rows a list is long: rows after the beats are one group, never animated one by one. */
export const LONG_LIST = 24;
/** One beat, in ms, by world. */
export const BEAT_MS = { day: 40, night: 50 } as const;

export type RowMotion =
  /** Its own Arrive, after `delay` ms. */
  | { kind: 'arrive'; delay: number }
  /** A fade only, after `delay` ms (rows after the beats in a short list). */
  | { kind: 'fade'; delay: number }
  /** Not animated by itself: part of the group that fades once, after `delay` ms. */
  | { kind: 'group'; delay: number }
  /** No movement at all (Still, or nothing to stagger). */
  | { kind: 'none'; delay: 0 };

export interface StaggerPlan {
  rows: (i: number) => RowMotion;
  /** How many rows have an animation of their own (never more than the beats plus a short list). */
  animatedRows: number;
  /** Rows after the beats are one group the caller fades together. */
  grouped: boolean;
  /** When the last row has landed, in ms. */
  totalMs: number;
  beatMs: number;
}

export function staggerPlan(
  count: number,
  ctx: MotionContext = readMotionContext(),
  opts: { beats?: number; longList?: number } = {},
): StaggerPlan {
  const beats = Math.max(0, Math.floor(opts.beats ?? STAGGER_BEATS));
  const long = opts.longList ?? LONG_LIST;
  const n = Math.max(0, Math.floor(count));
  const arrive = resolveIntent('arrive', ctx);
  if (ctx.motion !== 'full' || n === 0) {
    // One fade for everything (Reduced), or nothing (Still's arrive is a quick fade with no beats).
    const kind = arrive.ms === 0 || n === 0 ? 'none' : 'fade';
    return {
      rows: () => (kind === 'none' ? { kind: 'none', delay: 0 } : { kind: 'fade', delay: 0 }),
      animatedRows: kind === 'none' ? 0 : n,
      grouped: false,
      totalMs: kind === 'none' ? 0 : arrive.ms,
      beatMs: 0,
    };
  }
  const beat = ctx.world === 'day' ? BEAT_MS.day : BEAT_MS.night;
  const grouped = n > long;
  const rest = Math.min(n, beats) * beat;
  return {
    rows: (i) => {
      if (i < beats) return { kind: 'arrive', delay: i * beat };
      return grouped ? { kind: 'group', delay: rest } : { kind: 'fade', delay: rest };
    },
    animatedRows: grouped ? Math.min(n, beats) : n,
    grouped,
    totalMs: (n > beats ? rest : Math.max(0, n - 1) * beat) + arrive.ms,
    beatMs: beat,
  };
}
