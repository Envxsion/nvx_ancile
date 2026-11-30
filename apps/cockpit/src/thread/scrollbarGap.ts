/**
 * ------------------------------------------------------------------
 *  Title    |  The scrollbar's room, shared with the composer
 *  Ref      |  UX2 (spec UX2), item 3 · DESIGN §13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the thread's list and the composer under it one
 *           |  column: the same width and the same centre line, with
 *           |  a scrollbar that takes room or without.
 *  How      |  A classic scrollbar takes room from the list's box but
 *           |  not from the composer's, so the two columns were
 *           |  centred on lines half a scrollbar apart. This sets
 *           |  `--sb` (the scrollbar's width, 0 when it is an overlay
 *           |  or absent) on the scroller's parent, and thread.css
 *           |  gives the composer the same room on its end.
 *  Note     |  The scrollbar can appear or go as the answer grows
 *           |  without the scroller's own box changing, so the first
 *           |  child (the column) is watched too.
 * ------------------------------------------------------------------
 */

import { type RefObject, useLayoutEffect } from 'react';

export function useScrollbarGap(scroller: RefObject<HTMLElement | null>, ready: boolean): void {
  useLayoutEffect(() => {
    const el = scroller.current;
    const frame = el?.parentElement;
    if (!ready || !el || !frame) return;
    const set = () => frame.style.setProperty('--sb', `${Math.max(0, el.offsetWidth - el.clientWidth)}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return () => frame.style.removeProperty('--sb');
    const watch = new ResizeObserver(set);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => {
      watch.disconnect();
      frame.style.removeProperty('--sb');
    };
  }, [scroller, ready]);
}
