/**
 * ------------------------------------------------------------------
 *  Title    |  Protected layer
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Permission requests and the permission settings are
 *           |  shown where a person's own CSS cannot reach them: it
 *           |  could hide a request, cover it, or dress Allow up as
 *           |  Decline.
 *  How      |  Protected UI portals into one container of its own,
 *           |  above every other layer, and counts itself open with
 *           |  useProtect(): while anything protected is open the
 *           |  custom CSS is switched off (Runtime). A visibility
 *           |  check then confirms the request really can be seen and
 *           |  is not covered; until it can, its answers stay
 *           |  disabled.
 *           |  The check is given the whole request (the sentence and
 *           |  its answers together: the dialog, or a card), never
 *           |  only the row of buttons, because it asks two different
 *           |  things. Of the request: is it on screen and big enough
 *           |  to read (REQUEST_MIN)? Of each answer, which must carry
 *           |  data-protected-action: is it a real size (ANSWER_MIN)
 *           |  and the topmost thing at the middle of what can be
 *           |  seen of it? A cover, a transparent cover, or the other
 *           |  answer moved over it all fail that last test.
 *           |  A request drawn inside a scrolling area (a card on the
 *           |  agents board, a waiting request in a thread) passes
 *           |  { scrolls: true }: the part of it that is scrolled out
 *           |  of view is not shown, so there is nothing to cover and
 *           |  nothing to refuse until it is scrolled back. A dialog
 *           |  never scrolls away, so it keeps the plain rule.
 *  Note     |  Layout is unavailable in tests (jsdom): a check that
 *           |  cannot measure answers "visible" rather than block.
 *           |  30 Nov: the board's card was handed only its button row
 *           |  (about 28 px high) and refused it against REQUEST_MIN
 *           |  (60 px high), so Decline and Approve were paused "for
 *           |  something covering" when nothing was; and its buttons
 *           |  carried no mark, so a real cover would not have been
 *           |  found anyway. See test/approvalGeometry.test.tsx.
 * ------------------------------------------------------------------
 */

import { type RefObject, useEffect, useState } from 'react';
import { create } from 'zustand';

/** How many protected surfaces are open now. */
export const useProtected = create<{ open: number }>(() => ({ open: 0 }));

const LAYER_ID = 'ancile-protected';

/** The container protected UI portals into, made on first use. */
export function protectedLayer(): HTMLElement {
  const found = document.getElementById(LAYER_ID);
  if (found) return found;
  const el = document.createElement('div');
  el.id = LAYER_ID;
  el.dataset.protected = '';
  document.body.appendChild(el);
  return el;
}

/** While `on`, this surface counts as open: the custom CSS is off. */
export function useProtect(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    useProtected.setState((s) => ({ open: s.open + 1 }));
    return () => useProtected.setState((s) => ({ open: Math.max(0, s.open - 1) }));
  }, [on]);
}

export type HiddenReason = 'hidden' | 'off_screen' | 'too_small' | 'covered';

/**
 * The least a request is drawn, in px: wide and tall enough for its sentence to be read beside its answers.
 * It is judged on the whole request, which is always a card or a dialog of this size or more.
 */
export const REQUEST_MIN = { width: 120, height: 60 } as const;

/**
 * The least an answer button is drawn, in px, each way. Below this it is a speck, not a button. The smallest
 * real one (an Aperture extra-small button, 24 px) is 19 px at the smallest zoom (x 0.8), so every real answer
 * clears it with room to spare.
 */
export const ANSWER_MIN = 16;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Env {
  innerWidth: number;
  innerHeight: number;
  elementFromPoint?: (x: number, y: number) => Element | null;
  getComputedStyle: (
    el: Element,
  ) => Pick<CSSStyleDeclaration, 'display' | 'visibility' | 'opacity'> &
    Partial<Pick<CSSStyleDeclaration, 'overflowX' | 'overflowY' | 'position'>>;
}

export interface CheckOptions {
  /**
   * The request sits in a scrolling area (a card on a board, a message in a thread): the part scrolled out of
   * view is not shown, so it is not judged. Absent for a dialog, which cannot scroll away.
   */
  scrolls?: boolean;
}

const browserEnv = (): Env => ({
  innerWidth: window.innerWidth,
  innerHeight: window.innerHeight,
  elementFromPoint:
    typeof document.elementFromPoint === 'function' ? (x, y) => document.elementFromPoint(x, y) : undefined,
  getComputedStyle: (el) => window.getComputedStyle(el),
});

const meet = (a: Box, b: Box): Box | null => {
  const m = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return m.right > m.left && m.bottom > m.top ? m : null;
};

const CLIPPING = new Set(['hidden', 'scroll', 'auto', 'clip']);

/**
 * What of `el`'s box a person can see: inside the window, and inside every scrolling or clipping area it sits
 * in (a fixed element is not clipped by what it is written inside). Null when none of it is.
 */
function shown(el: Element, box: Box, env: Env): Box | null {
  let out = meet(box, { left: 0, top: 0, right: env.innerWidth, bottom: env.innerHeight });
  for (
    let n = el.parentElement;
    n && out && n !== document.body && n !== document.documentElement;
    n = n.parentElement
  ) {
    const cs = env.getComputedStyle(n);
    if (CLIPPING.has(cs.overflowX ?? '') || CLIPPING.has(cs.overflowY ?? ''))
      out = meet(out, n.getBoundingClientRect());
    if (cs.position === 'fixed') break;
  }
  return out;
}

/**
 * Why `el`, the whole request, cannot be seen and used, or null when it can. Each control inside it marked
 * data-protected-action must be a real size and the topmost thing at the middle of what can be seen of it.
 */
export function hiddenReason(
  el: HTMLElement,
  env: Env = browserEnv(),
  opts: CheckOptions = {},
): HiddenReason | null {
  const check = (el as HTMLElement & { checkVisibility?: (o: object) => boolean }).checkVisibility;
  if (typeof check === 'function') {
    if (!check.call(el, { opacityProperty: true, visibilityProperty: true })) return 'hidden';
  } else {
    // Older engines: walk up and look for what hides it.
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = env.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return 'hidden';
    }
  }
  const r = el.getBoundingClientRect();
  // No layout at all (jsdom): nothing to measure, nothing to refuse.
  if (r.width === 0 && r.height === 0 && !env.elementFromPoint) return null;
  // Scrolled out of its area: none of it is shown, so there is nothing to refuse until it is scrolled back.
  if (opts.scrolls && !shown(el, r, env)) return null;
  if (r.width < REQUEST_MIN.width || r.height < REQUEST_MIN.height) return 'too_small';
  if (r.bottom <= 0 || r.right <= 0 || r.top >= env.innerHeight || r.left >= env.innerWidth)
    return 'off_screen';
  if (!env.elementFromPoint) return null;
  for (const b of el.querySelectorAll<HTMLElement>('[data-protected-action]')) {
    const br = b.getBoundingClientRect();
    if (br.width === 0 || br.height === 0) continue;
    if (br.width < ANSWER_MIN || br.height < ANSWER_MIN) return 'too_small';
    // Where it is pressed is the middle of what can be seen of it.
    const seen = opts.scrolls ? shown(b, br, env) : br;
    if (!seen) continue;
    const hit = env.elementFromPoint((seen.left + seen.right) / 2, (seen.top + seen.bottom) / 2);
    if (!hit || !b.contains(hit)) return 'covered';
  }
  return null;
}

/**
 * Keeps checking that the request can be seen while `on`: right away, once
 * its entrance has settled, then every second and on resize. Answers true
 * while it can. `ref` is the whole request, not its row of buttons.
 */
export function useVisibilityCheck(
  ref: RefObject<HTMLElement | null>,
  on: boolean,
  opts: CheckOptions = {},
): boolean {
  const [visible, setVisible] = useState(true);
  const scrolls = opts.scrolls === true;
  useEffect(() => {
    if (!on) return;
    const run = () => {
      const el = ref.current;
      if (el) setVisible(hiddenReason(el, undefined, { scrolls }) === null);
    };
    const first = setTimeout(run, 250);
    const every = setInterval(run, 1000);
    window.addEventListener('resize', run);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      window.removeEventListener('resize', run);
    };
  }, [ref, on, scrolls]);
  return visible;
}
