/**
 * ------------------------------------------------------------------
 *  Title    |  Playing an intent on an element
 *  Ref      |  D11, DX4 · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Move a DOM element by intent, on the compositor, for
 *           |  code that is not a Motion component (CSS-styled panels,
 *           |  menus, the lift-drag primitive, the gallery's board).
 *  How      |  A Frame can only name transform and opacity, so nothing
 *           |  but compositor properties can be asked for. playIntent()
 *           |  resolves the intent where the element is drawn and runs
 *           |  WAAPI: transforms on the intent's spring (written as CSS
 *           |  linear()), opacity on its curve. Reduced motion drops
 *           |  the transforms and keeps a short fade; Still keeps only
 *           |  a quick fade or nothing.
 *  Note     |  Interruptible: a new intent on an element that is still
 *           |  moving starts from where it is on screen, read from the
 *           |  running animation, never from the far end. Without WAAPI
 *           |  (jsdom) nothing animates and `finished` resolves at once.
 * ------------------------------------------------------------------
 */

import { type MotionContext, readMotionContext } from './context';
import type { IntentName } from './intents';
import { intentTiming, type ResolvedIntent, resolveIntent } from './resolve';

/** A pose made of compositor properties only. */
export interface Frame {
  x?: number;
  y?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
}

export interface Frames {
  from?: Frame;
  to?: Frame;
}

export interface PlayOptions {
  /** Where it is drawn; read from <html> when absent. */
  ctx?: MotionContext;
  /** The depth layer (DX1 §05): nearer moves faster. */
  layer?: number;
  /** Start this many ms from now (a stagger beat). The `from` pose holds until then. */
  delay?: number;
  /** Keep the end pose once finished (an exit about to be removed). */
  hold?: boolean;
}

export interface MotionHandle {
  readonly resolved: ResolvedIntent;
  /** Something is actually moving (false: an instant change, or no WAAPI); `finished` has then settled. */
  readonly animating: boolean;
  /** Settles when the move is over, cancelled or interrupted. Never rejects. */
  readonly finished: Promise<void>;
  cancel(): void;
}

const REST: Required<Frame> = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1 };
const running = new WeakMap<Element, Animation[]>();

/** A transform string for a pose. */
export function toTransform(f: Frame): string {
  const x = f.x ?? 0;
  const y = f.y ?? 0;
  const sx = (f.scaleX ?? 1) * (f.scale ?? 1);
  const sy = (f.scaleY ?? 1) * (f.scale ?? 1);
  const parts: string[] = [];
  if (x || y) parts.push(`translate(${round(x)}px, ${round(y)}px)`);
  if (sx !== 1 || sy !== 1)
    parts.push(sx === sy ? `scale(${round(sx)})` : `scale(${round(sx)}, ${round(sy)})`);
  return parts.length ? parts.join(' ') : 'none';
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** The same move, the other way: Esc reverses the way a layer came. */
export const reverseOf = (f: Frames): Frames => ({ from: f.to, to: f.from });

/** The default poses for an intent: leaving goes from rest to its travel; everything else comes from it. */
export function defaultFrames(r: ResolvedIntent): Required<Frames> {
  const away: Frame = { x: r.travel.x, y: r.travel.y, scale: r.travel.scale, opacity: 0 };
  return r.name === 'withdraw' ? { from: { ...REST }, to: away } : { from: away, to: { ...REST } };
}

/** Has this element a move by intent still running? */
export const isMoving = (el: Element): boolean => (running.get(el)?.length ?? 0) > 0;

/** Stop whatever intent is moving this element, leaving it where it is on screen. Returns that pose. */
export function interrupt(el: Element): { transform: string; opacity: string } | null {
  const prev = running.get(el);
  if (!prev?.length) return null;
  const cs = getComputedStyle(el);
  const now = { transform: cs.transform || 'none', opacity: cs.opacity || '1' };
  for (const a of prev) a.cancel();
  running.delete(el);
  return now;
}

/** Move an element by intent. See the header for the rules. */
export function playIntent(
  el: Element,
  name: IntentName,
  frames: Frames = {},
  opts: PlayOptions = {},
): MotionHandle {
  const r = resolveIntent(name, opts.ctx ?? readMotionContext(), { layer: opts.layer });
  const d = defaultFrames(r);
  const from: Frame = { ...d.from, ...frames.from };
  const to: Frame = { ...d.to, ...frames.to };
  const canAnimate = typeof (el as HTMLElement).animate === 'function';
  const was = canAnimate ? interrupt(el) : null;
  const done: MotionHandle = { resolved: r, animating: false, finished: Promise.resolve(), cancel: () => {} };
  if (!canAnimate || r.ms === 0) return done;

  const t = intentTiming(r);
  const fill: FillMode = opts.hold ? 'both' : 'backwards';
  const delay = Math.max(0, opts.delay ?? 0);
  const anims: Animation[] = [];
  const startTransform = was?.transform ?? toTransform(from);
  const endTransform = toTransform(to);
  if (r.moves && startTransform !== endTransform)
    anims.push(
      el.animate([{ transform: startTransform }, { transform: endTransform }], {
        duration: t.duration,
        easing: t.easing,
        delay,
        fill,
      }),
    );
  const startOpacity = was ? Number(was.opacity) : (from.opacity ?? 1);
  const endOpacity = to.opacity ?? 1;
  if (startOpacity !== endOpacity)
    anims.push(
      el.animate([{ opacity: startOpacity }, { opacity: endOpacity }], {
        duration: r.moves ? t.fadeDuration : t.duration,
        easing: t.fadeEasing,
        delay,
        fill,
      }),
    );
  if (!anims.length) return done;
  running.set(el, anims);
  const finished = Promise.all(anims.map((a) => a.finished)).then(
    () => undefined,
    () => undefined,
  );
  void finished.then(() => {
    if (running.get(el) === anims) running.delete(el);
  });
  return {
    resolved: r,
    animating: true,
    finished,
    cancel: () => {
      for (const a of anims) a.cancel();
      if (running.get(el) === anims) running.delete(el);
    },
  };
}
