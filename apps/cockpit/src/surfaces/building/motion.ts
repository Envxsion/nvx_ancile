/**
 * ------------------------------------------------------------------
 *  Title    |  How the wireframe moves, in each setting
 *  Ref      |  GEN1 · D11 (motion) · DX4 · docs/motion.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide how much of the loop to play (the level) from
 *           |  the page's own motion setting, and play it.
 *  How      |  buildLevel() reads Aperture's motion context:
 *           |    full   Beautiful: shapes roll in and settle, then
 *           |           every part draws, grows or opens in turn.
 *           |    light  Balanced (or the frame governor's lite step):
 *           |           the shapes slide, nothing rotates, and only
 *           |           outlines and text draw; the rest fades in.
 *           |    pulse  Performance: a still wireframe whose opacity
 *           |           breathes slowly.
 *           |    fade   Reduced motion: no travel, parts fade in one
 *           |           after another.
 *           |    still  Still: the finished wireframe, nothing moves.
 *           |  playLoop() runs the Web Animations API on transform,
 *           |  opacity and stroke offset of the drawing's parts, all
 *           |  on one clock, so the loop ends where it began and
 *           |  repeats with no seam. Without WAAPI (jsdom) it plays
 *           |  nothing and the finished wireframe stands.
 *  Note     |  Nothing here is generated: the timings are constants.
 *           |  A drawing that is off screen or in a hidden tab is
 *           |  paused, so it costs nothing nobody can see.
 * ------------------------------------------------------------------
 */

import type { MotionContext } from '@nvx/aperture';
import { lastBeat, type Skeleton } from './skeletons';

export type BuildLevel = 'full' | 'light' | 'pulse' | 'fade' | 'still';

export function buildLevel(ctx: Pick<MotionContext, 'motion' | 'fidelity' | 'effects'>): BuildLevel {
  if (ctx.motion === 'still') return 'still';
  if (ctx.motion === 'reduced') return 'fade';
  if (ctx.fidelity === 'performance') return 'pulse';
  if (ctx.fidelity === 'balanced' || ctx.effects === 'lite') return 'light';
  return 'full';
}

/** Seconds: the shapes roll in, the wireframe starts, one beat, one part. */
export const SHAPES_AT = 0.2;
export const BUILD_AT = 1.9;
export const BEAT = 0.26;
export const PART_S = 0.5;
export const HOLD_S = 1.3;
export const LEAVE_S = 0.7;

/** How long one loop is for a drawing. */
export const loopSeconds = (s: Skeleton): number =>
  Math.round((BUILD_AT + lastBeat(s) * BEAT + PART_S + HOLD_S + LEAVE_S) * 100) / 100;

const OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SNUG = 'cubic-bezier(0.3, 1.25, 0.4, 1)';

interface Pose {
  opacity?: number;
  transform?: string;
  strokeDashoffset?: number;
}

/** What a part does as it arrives. */
type Act = 'draw' | 'grow-x' | 'grow-y' | 'drop' | 'slide' | 'fade';

/** The act for a part type at a level: movement the level does not allow becomes a fade. */
export function actFor(type: string, level: BuildLevel): Act {
  const natural: Act =
    type === 'box' || type === 'ring' || type === 'path'
      ? 'draw'
      : type === 'line'
        ? 'grow-x'
        : type === 'bar'
          ? 'grow-y'
          : type === 'panel'
            ? 'drop'
            : type === 'knob'
              ? 'slide'
              : 'fade';
  if (level === 'full') return natural;
  if (level === 'light') return natural === 'draw' || natural === 'grow-x' ? natural : 'fade';
  return 'fade';
}

const HIDDEN: Record<Act, Pose> = {
  draw: { strokeDashoffset: 1, opacity: 0 },
  'grow-x': { transform: 'scaleX(0)', opacity: 0 },
  'grow-y': { transform: 'scaleY(0)', opacity: 0 },
  drop: { transform: 'scaleY(0)', opacity: 0 },
  slide: { transform: 'translateX(-12px)', opacity: 0 },
  fade: { opacity: 0 },
};
const SHOWN: Record<Act, Pose> = {
  draw: { strokeDashoffset: 0, opacity: 1 },
  'grow-x': { transform: 'scaleX(1)', opacity: 1 },
  'grow-y': { transform: 'scaleY(1)', opacity: 1 },
  drop: { transform: 'scaleY(1)', opacity: 1 },
  slide: { transform: 'translateX(0)', opacity: 1 },
  fade: { opacity: 1 },
};

export interface Track {
  keyframes: Keyframe[];
  duration: number;
  /** For the tests: what this track is. */
  act: Act | 'roll' | 'all' | 'frame';
  part?: number;
}

/** Keyframes for one part that arrives at `startS` seconds and takes `durS`: hidden, in, held (the group's fade hides it). */
export function partTrackAt(act: Act, startS: number, durS: number, loop: number): Keyframe[] {
  const start = startS / loop;
  const end = Math.min(0.98, (startS + durS) / loop);
  return [
    { offset: 0, ...HIDDEN[act] },
    { offset: start, ...HIDDEN[act], easing: act === 'draw' || act === 'fade' ? 'ease-out' : OUT },
    { offset: end, ...SHOWN[act] },
    { offset: 1, ...SHOWN[act] },
  ];
}

/** The same, for the part drawn on beat `at`. */
export const partTrack = (act: Act, at: number, loop: number): Keyframe[] =>
  partTrackAt(act, BUILD_AT + at * BEAT, PART_S, loop);

/** The rolling shapes: in from the left, turning as they come, settling snugly into the slot. */
export function rollTrack(i: number, loop: number, level: BuildLevel): Keyframe[] {
  const s = (SHAPES_AT + i * 0.3) / loop;
  const e = (SHAPES_AT + i * 0.3 + 1.1) / loop;
  if (level === 'fade')
    return [
      { offset: 0, opacity: 0 },
      { offset: s, opacity: 0 },
      { offset: e, opacity: 1 },
      { offset: 1, opacity: 1 },
    ];
  const turn = level === 'full' ? [-540, -200, -360][i % 3] : 0;
  const from = `translate(${-150 - i * 24}px, ${i === 1 ? -10 : 0}px) rotate(${turn}deg)`;
  const rest = 'translate(0px, 0px) rotate(0deg)';
  return [
    { offset: 0, transform: from, opacity: 0 },
    { offset: s, transform: from, opacity: 0 },
    { offset: s + (e - s) * 0.12, transform: from, opacity: 1, easing: SNUG },
    { offset: e, transform: rest, opacity: 1 },
    { offset: 1, transform: rest, opacity: 1 },
  ];
}

/** The whole drawing: in at the start, out at the end, so every part can be hidden again unseen. */
export function allTrack(loop: number): Keyframe[] {
  const leave = (loop - LEAVE_S) / loop;
  return [
    { offset: 0, opacity: 0 },
    { offset: 0.015, opacity: 1 },
    { offset: leave, opacity: 1, easing: 'ease-in' },
    { offset: 1, opacity: 0 },
  ];
}

/** Performance: nothing moves; the finished wireframe's opacity breathes. */
export const PULSE: Keyframe[] = [{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }];
export const PULSE_MS = 2800;

const has = (el: Element): el is Element & { animate: Element['animate'] } =>
  typeof (el as { animate?: unknown }).animate === 'function';

/**
 * Play the loop on a drawing. Returns what to call to stop it. Parts are found by data attributes:
 * [data-part] (with data-t and data-at), [data-roll] (with data-i) and the drawing's own root.
 */
export function playLoop(
  root: SVGSVGElement,
  level: BuildLevel,
  loopS: number,
): { stop: () => void; tracks: Track[] } {
  const tracks: Track[] = [];
  const running: Animation[] = [];
  if (level === 'still' || !has(root)) return { stop: () => undefined, tracks };
  const run = (
    el: Element,
    keyframes: Keyframe[],
    duration: number,
    track: Omit<Track, 'keyframes' | 'duration'>,
  ) => {
    if (!has(el)) return;
    tracks.push({ keyframes, duration, ...track });
    running.push(
      el.animate(keyframes, {
        duration,
        iterations: Number.POSITIVE_INFINITY,
        fill: 'both',
        easing: 'linear',
      }),
    );
  };
  const ms = Math.round(loopS * 1000);
  if (level === 'pulse') {
    run(root, PULSE, PULSE_MS, { act: 'all' });
  } else {
    const group = root.querySelector('[data-all]');
    if (group) run(group, allTrack(loopS), ms, { act: 'all' });
    root.querySelectorAll('[data-part]').forEach((el, n) => {
      const act = actFor((el as SVGElement).dataset.t ?? 'line', level);
      const at = Number((el as SVGElement).dataset.at ?? 0);
      run(el, partTrack(act, at, loopS), ms, { act, part: n });
    });
    root.querySelectorAll('[data-roll]').forEach((el) => {
      run(el, rollTrack(Number((el as SVGElement).dataset.i ?? 0), loopS, level), ms, { act: 'roll' });
    });
    const frame = root.querySelector('[data-frame]');
    if (frame)
      run(frame, partTrackAt(level === 'fade' ? 'fade' : 'draw', 0.05, 0.7, loopS), ms, { act: 'frame' });
  }
  // A drawing nobody can see costs nothing: paused off screen and in a hidden tab.
  const pause = (on: boolean) => {
    for (const a of running) {
      try {
        if (on) a.pause();
        else a.play();
      } catch {
        /* an animation that has gone is not worth a fault */
      }
    }
  };
  let visible = true;
  const sync = () => pause(!(visible && (typeof document === 'undefined' || !document.hidden)));
  const io =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((list) => {
          visible = list.some((e) => e.isIntersecting);
          sync();
        })
      : null;
  io?.observe(root);
  document.addEventListener('visibilitychange', sync);
  return {
    tracks,
    stop: () => {
      io?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      for (const a of running) {
        try {
          a.cancel();
        } catch {
          /* already gone */
        }
      }
    },
  };
}
