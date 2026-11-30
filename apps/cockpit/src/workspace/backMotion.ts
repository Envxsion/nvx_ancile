/**
 * ------------------------------------------------------------------
 *  Title    |  The tile's back: the turn of the corner
 *  Ref      |  PX1 · DESIGN §13.14 · motion intents "lift" and "withdraw"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the corner turning over: the back is revealed by
 *           |  a circle growing out of the pane's top-right corner,
 *           |  with a hairline ring where the front folds away. Held
 *           |  by the pointer it follows the pointer; let go, it
 *           |  settles open or back.
 *  How      |  A layer registers its two elements; paintPeel() sets
 *           |  the radius straight on them (no React render per
 *           |  pointer move: one clip-path and one transform);
 *           |  settle() animates to open or closed on the "lift"
 *           |  intent's time and curve. Under Reduced motion or
 *           |  Performance (the intent does not move) the turn is a
 *           |  cut: the end state at once. Without the Web
 *           |  Animations API (tests) it is a cut as well.
 *  Note     |  Only clip-path and transform change; no layout. The
 *           |  frame cost is measured in the gallery (budgets.ts).
 * ------------------------------------------------------------------
 */

import { intentTiming, type MotionContext, readMotionContext, resolveIntent } from '@nvx/aperture';

export interface PeelPlan {
  /** The turn travels. False: a cut. */
  moves: boolean;
  ms: number;
  easing: string;
}

/** How the turn plays under this motion context. `withdraw` is the way back. */
export function peelPlan(direction: 'open' | 'closed', ctx: MotionContext = readMotionContext()): PeelPlan {
  const r = resolveIntent(direction === 'open' ? 'lift' : 'withdraw', ctx);
  // Performance draws every detail flat: the back turns by a cut, as the panes do (workspace.css).
  if (ctx.fidelity === 'performance' || !r.moves || r.ms === 0)
    return { moves: false, ms: 0, easing: 'linear' };
  const t = intentTiming(r);
  return { moves: true, ms: t.duration, easing: t.easing };
}

interface Registered {
  clip: HTMLElement;
  ring: HTMLElement | null;
  /** The pane's diagonal, the radius that covers it. */
  max: number;
}

const layers = new Map<string, Registered>();
const running = new Map<string, Animation[]>();

export function registerLayer(surface: string, r: Registered): () => void {
  layers.set(surface, r);
  return () => {
    if (layers.get(surface) === r) layers.delete(surface);
    stop(surface);
  };
}

const clipOf = (radius: number): string => `circle(${Math.round(radius * 10) / 10}px at 100% 0)`;
const ringScale = (radius: number, max: number): string =>
  `scale(${max > 0 ? Math.round((radius / max) * 1000) / 1000 : 0})`;

function stop(surface: string): void {
  for (const a of running.get(surface) ?? []) a.cancel();
  running.delete(surface);
}

/** Set the radius at once (a held corner, or a cut). */
export function paintPeel(surface: string, radius: number): void {
  const l = layers.get(surface);
  if (!l) return;
  stop(surface);
  const full = radius >= l.max;
  l.clip.style.clipPath = full ? 'none' : clipOf(radius);
  if (l.ring) {
    l.ring.style.transform = ringScale(radius, l.max);
    l.ring.style.opacity = radius <= 0 || full ? '0' : '1';
  }
}

/** Animate from `from` to open (the whole pane) or closed (nothing), then rest there. */
export function settle(
  surface: string,
  to: 'open' | 'closed',
  from: number,
  ctx: MotionContext = readMotionContext(),
): Promise<void> {
  const l = layers.get(surface);
  if (!l) return Promise.resolve();
  const end = to === 'open' ? l.max : 0;
  from = Math.min(from, l.max);
  const plan = peelPlan(to, ctx);
  const canAnimate = typeof l.clip.animate === 'function';
  if (!plan.moves || !canAnimate || from === end) {
    paintPeel(surface, end);
    return Promise.resolve();
  }
  stop(surface);
  const opts: KeyframeAnimationOptions = { duration: plan.ms, easing: plan.easing, fill: 'both' };
  const anims = [
    l.clip.animate([{ clipPath: clipOf(from) }, { clipPath: clipOf(end) }], opts),
    ...(l.ring
      ? [
          l.ring.animate(
            [
              { transform: ringScale(from, l.max), opacity: 1 },
              { transform: ringScale(end, l.max), opacity: to === 'open' ? 0.0 : 1 },
            ],
            opts,
          ),
        ]
      : []),
  ];
  running.set(surface, anims);
  return Promise.all(anims.map((a) => a.finished)).then(
    () => {
      if (running.get(surface) !== anims) return;
      running.delete(surface);
      for (const a of anims) a.cancel();
      paintPeel(surface, end);
    },
    () => undefined,
  );
}
