/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: two stacks of blocks
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A group's blocks in one stack, or two side by side when
 *           |  the panel is wide, with no hole under a short block
 *           |  (25 Nov: World sat beside Schedule with a blank gap
 *           |  under it, because a grid row is as tall as its tallest).
 *  How      |  Two real columns: the first n blocks, then the rest, so
 *           |  the reading and Tab order are the same in one column or
 *           |  two. Narrow, the columns are `display: contents` and the
 *           |  blocks are one list (settings.css). Wide, n is chosen
 *           |  from the blocks' measured heights so the two end near
 *           |  each other, and chosen again only when the width
 *           |  changes: opening a section never moves it to the other
 *           |  column under the pointer.
 *  Note     |  CSS columns were tried first: Chrome made a third,
 *           |  overflow column past the panel's right edge.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

/** Where to cut a list of heights so the taller of the two halves is as short as it can be (both halves non-empty). */
export function bestSplit(heights: readonly number[]): number {
  const n = heights.length;
  if (n < 2) return n;
  const total = heights.reduce((a, h) => a + h, 0);
  let best = 1;
  let bestTall = Number.POSITIVE_INFINITY;
  let first = 0;
  for (let k = 1; k < n; k++) {
    first += heights[k - 1] ?? 0;
    const tall = Math.max(first, total - first);
    if (tall < bestTall) {
      bestTall = tall;
      best = k;
    }
  }
  return best;
}

export function TwoColumns({ children }: { children: ReactNode[] }) {
  const root = useRef<HTMLDivElement>(null);
  const n = children.length;
  const [split, setSplit] = useState(() => Math.ceil(n / 2));
  const at = Math.min(Math.max(split, 0), n);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a block more or fewer is a reason to measure again
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let width = -1;
    const measure = () => {
      const w = el.clientWidth;
      if (w === width) return;
      width = w;
      const first = el.firstElementChild;
      // One column: the blocks are one list and there is nothing to balance.
      if (!first || getComputedStyle(first).display === 'contents') return;
      const heights = [...el.querySelectorAll<HTMLElement>(':scope > .st-col > *')].map(
        (b) => b.getBoundingClientRect().height,
      );
      setSplit(bestSplit(heights));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [n]);

  return (
    <div ref={root} className="ap-sections st-sections">
      <div className="st-col">{children.slice(0, at)}</div>
      <div className="st-col">{children.slice(at)}</div>
    </div>
  );
}
