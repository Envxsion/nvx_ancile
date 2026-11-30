/**
 * ------------------------------------------------------------------
 *  Title    |  Fold and unfold: a pane travels to its card and back
 *  Ref      |  PX1 · DESIGN §13.14 · WS4a (the fold model) · UX1a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A minimised pane folds into a card in the bottom bar
 *           |  and unfolds back into its place. The model (tree.ts
 *           |  fold and unfold) is WS4a's; this adds only the motion.
 *  How      |  Remember where the thing was, let the change happen,
 *           |  then play the "transform" intent on the element that
 *           |  appears: the card from the pane's box, or the pane
 *           |  from the card's box. planMorph (aperture) decides the
 *           |  form: a morph, a centre-to-centre move for a big
 *           |  change of size, or, under Reduced motion and in
 *           |  Performance, a fade of the new element only.
 *  Note     |  Panes are placed with an inline transform, so the
 *           |  move uses the independent translate and scale
 *           |  properties, which compose with it. Only transform-
 *           |  class properties and opacity change: no layout.
 * ------------------------------------------------------------------
 */

import { type Box, intentTiming, planMorph, readMotionContext } from '@nvx/aperture';

const boxOf = (el: Element): Box => {
  const b = el.getBoundingClientRect();
  return { left: b.left, top: b.top, width: b.width, height: b.height };
};

const surfaceEl = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.ws-surface[data-surface="${CSS.escape(id)}"]`);
const cardEl = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.ws-card[data-card="${CSS.escape(id)}"]`);

/** Wait (a few frames) for the change to be drawn, then hand over the element. */
function whenDrawn(find: () => HTMLElement | null, then: (el: HTMLElement) => void, tries = 8): void {
  const look = (left: number) => {
    const el = find();
    if (el && el.getBoundingClientRect().width > 0) return then(el);
    if (left > 0) requestAnimationFrame(() => look(left - 1));
  };
  requestAnimationFrame(() => look(tries));
}

/** Play the transform intent on `el`, coming from `from`. Returns false when there is nothing to play. */
export function flipFrom(el: HTMLElement, from: Box): boolean {
  if (typeof el.animate !== 'function') return false;
  const plan = planMorph(from, boxOf(el), readMotionContext());
  if (plan.kind === 'none') return false;
  const t = intentTiming(plan.resolved);
  const f = plan.enter.from;
  const moves = plan.kind === 'morph' || plan.kind === 'clamped';
  const start: Keyframe = { opacity: f.opacity ?? 0 };
  const end: Keyframe = { opacity: 1 };
  if (moves) {
    start.translate = `${f.x ?? 0}px ${f.y ?? 0}px`;
    start.scale = `${f.scaleX ?? f.scale ?? 1} ${f.scaleY ?? f.scale ?? 1}`;
    end.translate = '0px 0px';
    end.scale = '1 1';
    el.style.transformOrigin = plan.origin;
  }
  const done = () => {
    el.style.transformOrigin = '';
  };
  el.animate([start, end], {
    duration: moves ? t.duration : t.fadeDuration,
    easing: moves ? t.easing : t.fadeEasing,
    fill: 'backwards',
  }).finished.then(done, done);
  return true;
}

/** Fold a pane: where it is now, then the change, then the card arriving from there. */
export function foldWithMotion(surface: string, change: () => void): void {
  const from = surfaceEl(surface);
  const box = from ? boxOf(from) : null;
  change();
  if (box)
    whenDrawn(
      () => cardEl(surface),
      (card) => void flipFrom(card, box),
    );
}

/** Unfold a pane: where its card is now, then the change, then the pane arriving from there. */
export function unfoldWithMotion(card: Element | null, surface: string, change: () => void): void {
  const box = card ? boxOf(card) : null;
  change();
  if (box)
    whenDrawn(
      () => surfaceEl(surface),
      (pane) => void flipFrom(pane, box),
    );
}
