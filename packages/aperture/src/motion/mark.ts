/**
 * ------------------------------------------------------------------
 *  Title    |  The mark's live states, by intent
 *  Ref      |  D11, DX4, LG1 (the Pearled mark) · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The Pearled mark tells you what the AI is doing from
 *           |  the corner of the eye. Its heart is a ring with pearls
 *           |  in its opening: while work runs the ring grows and
 *           |  takes up one pearl per step, and it always stops short
 *           |  of closing. This module says which intent each state
 *           |  moves on and how long the ring is, so LG1 draws it and
 *           |  never picks a timing of its own.
 *  How      |  Working (thinking, streaming) moves on Think: the ring
 *           |  grows a pearl at each completed step, on Think's step
 *           |  time and curve. With no step count it repeats a three
 *           |  rest cycle, only while work runs and only where the
 *           |  fidelity mode keeps loops. Waiting on you (ask) moves
 *           |  on Alert: one firm pulse of the pearl still to go, then
 *           |  it holds, lit, and never loops. Alarm is Alert too;
 *           |  offline is Withdraw (the mark dims and holds); idle is
 *           |  still. Reduced motion and Still: the ring holds at the
 *           |  length the work has reached, at full strength, with
 *           |  the pearls still to go, so working never reads as idle.
 *  Note     |  Angles are degrees round the ring from the top,
 *           |  clockwise, as in the study's drawing: 240 at rest, a
 *           |  pearl taken up every 40, and never 360.
 * ------------------------------------------------------------------
 */

import type { MarkState } from '../mark';
import { type MotionContext, readMotionContext } from './context';
import type { IntentName } from './intents';
import { type ResolvedIntent, resolveIntent } from './resolve';

/** What the mark is doing, in the two live states and the quiet ones. */
export type MarkLive = 'idle' | 'working' | 'waiting' | 'alarm' | 'offline';

/** The ring at rest, a pearl's worth of growth, and how many pearls sit in its opening. */
export const PEARL_RING = { rest: 240, step: 40, pearls: 2 } as const;

/** The repeating cycle while work runs and no step count is known (three rests: 240, 280, 320). */
export const MARK_LOOP_MS = 4800;

/** The mark's states (mark.tsx) as the live states it draws. */
export const MARK_LIVE: Readonly<Record<MarkState, MarkLive>> = {
  idle: 'idle',
  thinking: 'working',
  streaming: 'working',
  ask: 'waiting',
  alarm: 'alarm',
  offline: 'offline',
};

/** The intent each live state moves on; idle does not move. */
export const MARK_INTENT: Readonly<Record<MarkLive, IntentName | null>> = {
  idle: null,
  working: 'think',
  waiting: 'alert',
  alarm: 'alert',
  offline: 'withdraw',
};

export interface PearlRing {
  /** How far round the ring is drawn, in degrees. Never 360: it never closes. */
  sweep: number;
  /** Pearls taken up so far. */
  taken: number;
  /** Pearls still to go (drawn in the opening). */
  left: number;
}

/** The ring after `steps` completed steps. Past the last pearl it stops, still open. */
export function pearlRing(steps: number, pearls: number = PEARL_RING.pearls): PearlRing {
  const total = Math.max(0, Math.floor(pearls));
  const taken = Math.min(total, Math.max(0, Math.floor(Number.isFinite(steps) ? steps : 0)));
  const sweep = Math.min(PEARL_RING.rest + taken * PEARL_RING.step, 359);
  return { sweep, taken, left: total - taken };
}

export interface MarkMotion {
  live: MarkLive;
  intent: IntentName | null;
  /** The intent resolved where the mark is drawn, or null when idle. */
  resolved: ResolvedIntent | null;
  ring: PearlRing;
  /** The ring at full strength (any live state, and every quiet form of working). */
  strong: boolean;
  /** How long one step's growth takes, in ms (0: the ring jumps to its new length). */
  stepMs: number;
  /** One cycle of the repeating growth while work runs with no step count, or null: it does not loop here. */
  loopMs: number | null;
  /** Waiting and alarm: one pulse of `pulseMs`, then hold. 0: no pulse (Reduced, Still). */
  pulseMs: number;
}

/**
 * How the mark moves in a state. `steps` is the number of completed steps when the work reports them (a run's
 * steps, a model warming up); leave it out and working repeats its cycle where loops are drawn.
 */
export function markMotion(
  state: MarkState,
  opts: { steps?: number; pearls?: number; ctx?: MotionContext } = {},
): MarkMotion {
  const live = MARK_LIVE[state] ?? 'idle';
  const intent = MARK_INTENT[live];
  const resolved = intent ? resolveIntent(intent, opts.ctx ?? readMotionContext()) : null;
  const known = opts.steps !== undefined;
  const ring =
    live === 'working' && known ? pearlRing(opts.steps ?? 0, opts.pearls) : pearlRing(0, opts.pearls);
  const loops = live === 'working' && !known && !!resolved?.loopMs;
  return {
    live,
    intent,
    resolved,
    ring,
    strong: live !== 'idle' && live !== 'offline',
    stepMs: live === 'working' && resolved ? resolved.ms : 0,
    loopMs: loops ? MARK_LOOP_MS : null,
    // By Day the pulse is a scale, by Night a flicker of the edge: either way it is the full form only.
    pulseMs: (live === 'waiting' || live === 'alarm') && resolved?.form === 'full' ? resolved.ms : 0,
  };
}
