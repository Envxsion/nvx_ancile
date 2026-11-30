/**
 * ------------------------------------------------------------------
 *  Title    |  Hold a line where it is while something opens
 *  Ref      |  design note: calm thread · thread/ToolSteps.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Press a line that opens (a folded turn's one line) and
 *           |  the line you pressed stays under your finger. The page
 *           |  grows below it; it does not slide away above it.
 *  How      |  holdPosition(el) notes where `el` is on screen now and,
 *           |  for the next few frames, puts the nearest scrolling
 *           |  ancestor back by however far `el` has moved: from the
 *           |  browser's own scroll anchoring, the thread following
 *           |  the end, or a row above settling to its real height.
 *           |  The reader taking over (wheel, touch, a key) ends it.
 *  Note     |  Call it from the press, before the browser opens the
 *           |  disclosure, so the first position is the one you saw.
 *           |  It moves nothing when nothing moved.
 * ------------------------------------------------------------------
 */

/** The frames it keeps watch: about a third of a second, enough for the rows to land. */
export const HOLD_FRAMES = 20;

/** The nearest ancestor that scrolls: the thread's own scroller, or any box that scrolls on its own. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  const marked = el.closest<HTMLElement>('[data-scrollable]');
  if (marked) return marked;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** How far to scroll to bring a line that is `now` px from the top of the window back to where it was. */
export const correction = (was: number, now: number): number => (Math.abs(now - was) < 0.5 ? 0 : now - was);

/** Keep `el` where it is on screen. Returns a function that stops holding (also ends by itself). */
export function holdPosition(el: HTMLElement, frames = HOLD_FRAMES): () => void {
  const scroller = scrollParent(el);
  if (!scroller) return () => undefined;
  const was = el.getBoundingClientRect().top;
  let raf = 0;
  let left = frames;
  const stop = () => {
    cancelAnimationFrame(raf);
    for (const e of ['wheel', 'touchstart', 'keydown'] as const) scroller.removeEventListener(e, stop);
  };
  const tick = () => {
    const by = correction(was, el.getBoundingClientRect().top);
    if (by) scroller.scrollTop += by;
    if (--left > 0) raf = requestAnimationFrame(tick);
    else stop();
  };
  for (const e of ['wheel', 'touchstart', 'keydown'] as const)
    scroller.addEventListener(e, stop, { passive: true, once: true });
  raf = requestAnimationFrame(tick);
  return stop;
}
