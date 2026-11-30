/**
 * ------------------------------------------------------------------
 *  Title    |  Morphs: one thing becoming another
 *  Ref      |  DX4 (shared elements; panes of different sizes, WS4)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  A chip into a panel, a list row into a page, a selection
 *           |  into a claim card: the new element grows out of the old
 *           |  one's place, on the Transform intent, never a swap.
 *  How      |  planMorph() is pure: from the two boxes (screen
 *           |  coordinates, so they may sit in different panes) it
 *           |  works out the poses. Close in size: a full morph, the
 *           |  new element scaled from the old box (origin top left)
 *           |  while the old one cross-fades into the new box. Very
 *           |  different in size or shape (a 28 px chip into a 600 px
 *           |  pane): a clamped morph, centre to centre with one
 *           |  scale held to 3x at most, so text is never stretched
 *           |  past reading. Reduced motion and Still: a cross-fade.
 *           |  morph() measures two elements and plays the plan.
 *  Note     |  Transform and opacity only. The caller has already put
 *           |  the new element in its final place in the layout.
 * ------------------------------------------------------------------
 */

import { type MotionContext, readMotionContext } from './context';
import { type Frame, type MotionHandle, playIntent } from './play';
import { type ResolvedIntent, resolveIntent } from './resolve';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Past this ratio in either direction a morph is clamped (centre to centre, one scale). */
export const MORPH_MAX_SCALE = 3;

export interface MorphPlan {
  kind: 'morph' | 'clamped' | 'fade' | 'none';
  /** transform-origin for both elements while it plays. */
  origin: 'top left' | 'center';
  /** The new element, from the old place to its own. */
  enter: { from: Frame; to: Frame };
  /** The old element (if it is still drawn), from its place into the new one, fading out. */
  exit: { from: Frame; to: Frame };
  resolved: ResolvedIntent;
}

const REST: Frame = { x: 0, y: 0, scale: 1, opacity: 1 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const usable = (b: Box | null | undefined): b is Box =>
  !!b && [b.left, b.top, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;

export function planMorph(
  from: Box | null | undefined,
  to: Box | null | undefined,
  ctx: MotionContext = readMotionContext(),
): MorphPlan {
  const r = resolveIntent('transform', ctx);
  const fade: MorphPlan = {
    kind: 'fade',
    origin: 'center',
    enter: { from: { opacity: 0 }, to: { opacity: 1 } },
    exit: { from: { opacity: 1 }, to: { opacity: 0 } },
    resolved: r,
  };
  if (!usable(to)) return { ...fade, kind: 'none', enter: { from: REST, to: REST } };
  if (!usable(from) || !r.moves) return fade;

  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const spread = Math.max(sx, 1 / sx, sy, 1 / sy);
  if (spread <= MORPH_MAX_SCALE)
    return {
      kind: 'morph',
      origin: 'top left',
      enter: {
        from: { x: from.left - to.left, y: from.top - to.top, scaleX: sx, scaleY: sy, opacity: 0 },
        to: { ...REST, scaleX: 1, scaleY: 1 },
      },
      exit: {
        from: { ...REST, scaleX: 1, scaleY: 1 },
        to: {
          x: to.left - from.left,
          y: to.top - from.top,
          scaleX: 1 / sx,
          scaleY: 1 / sy,
          opacity: 0,
        },
      },
      resolved: r,
    };
  // Very different sizes: centre to centre on one scale, held to MORPH_MAX_SCALE.
  const s = clamp(Math.sqrt(sx * sy), 1 / MORPH_MAX_SCALE, MORPH_MAX_SCALE);
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  return {
    kind: 'clamped',
    origin: 'center',
    enter: { from: { x: dx, y: dy, scale: s, opacity: 0 }, to: REST },
    exit: { from: REST, to: { x: -dx, y: -dy, scale: 1 / s, opacity: 0 } },
    resolved: r,
  };
}

const boxOf = (el: Element): Box => {
  const b = el.getBoundingClientRect();
  return { left: b.left, top: b.top, width: b.width, height: b.height };
};

export interface MorphHandle {
  plan: MorphPlan;
  finished: Promise<void>;
  cancel(): void;
}

/**
 * Morph `from` (an element still drawn, or the box it had) into `to`, which is already in its final place.
 * The old element fades into the new box and is left as it ends (`hold`): remove it when `finished`.
 */
export function morph(
  from: Element | Box | null,
  to: Element,
  opts: { ctx?: MotionContext } = {},
): MorphHandle {
  const ctx = opts.ctx ?? readMotionContext();
  const fromEl = from instanceof Element ? from : null;
  const plan = planMorph(fromEl ? boxOf(fromEl) : (from as Box | null), boxOf(to), ctx);
  const handles: MotionHandle[] = [];
  if (plan.kind !== 'none') {
    for (const el of fromEl ? [to, fromEl] : [to]) (el as HTMLElement).style.transformOrigin = plan.origin;
    handles.push(playIntent(to, 'transform', plan.enter, { ctx }));
    if (fromEl) handles.push(playIntent(fromEl, 'transform', plan.exit, { ctx, hold: true }));
  }
  return {
    plan,
    finished: Promise.all(handles.map((h) => h.finished)).then(() => undefined),
    cancel: () => {
      for (const h of handles) h.cancel();
    },
  };
}
