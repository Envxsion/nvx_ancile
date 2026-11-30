/**
 * ------------------------------------------------------------------
 *  Title    |  The composer's height
 *  Ref      |  DESIGN.md §13 (the thread)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Grow the box with the text up to 40% of the window, and
 *           |  never more than the text needs.
 *  How      |  Measured when the text changes and again when the box's
 *           |  width changes. An empty box is measured with its
 *           |  placeholder taken off for the moment, because Chromium
 *           |  counts the placeholder in scrollHeight.
 *  Note     |  Seen 24 Nov: a thread opened in a pane measured the
 *           |  empty box while the pane was still a few pixels wide, so
 *           |  the placeholder wrapped to a word a line and the box
 *           |  stayed at the 40% cap, half the screen, until you typed.
 * ------------------------------------------------------------------
 */

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** Set the box's height for its text: at most 40% of the window, scrolling only past that. */
export function fitComposerHeight(el: HTMLTextAreaElement): void {
  const placeholder = el.value ? null : el.getAttribute('placeholder');
  if (placeholder !== null) el.removeAttribute('placeholder');
  el.style.height = 'auto';
  // scrollHeight is rounded down while the line height is fractional, so a one-line box came out a pixel short and
  // showed scroll arrows. Scroll only once the box reaches its cap.
  const max = window.innerHeight * 0.4;
  const want = el.scrollHeight + 2;
  if (placeholder !== null) el.setAttribute('placeholder', placeholder);
  el.style.height = `${Math.min(want, max)}px`;
  el.style.overflowY = want > max ? 'auto' : 'hidden';
}

/** Keep `ref`'s height fitted to its text, and refit when its width changes (a pane opened, moved or resized). */
export function useComposerHeight(ref: RefObject<HTMLTextAreaElement | null>, text: string): void {
  const refit = useCallback(() => {
    if (ref.current) fitComposerHeight(ref.current);
  }, [ref]);
  // Measuring reads scrollHeight, which makes the browser lay the whole page out first: once for the text it
  // has, not again for the same text (a development build runs every effect twice; a thread opening mounts
  // the box more than once). A new width is the observer's job, below.
  const fitted = useRef<{ el: HTMLTextAreaElement | null; text: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
  useLayoutEffect(() => {
    if (fitted.current?.el === ref.current && fitted.current?.text === text) return;
    fitted.current = { el: ref.current, text };
    refit();
  }, [refit, text]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      // The box's own height changes when it is fitted: only a new width needs a new measure.
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      refit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [refit, ref]);
}
