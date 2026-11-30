/**
 * ------------------------------------------------------------------
 *  Title    |  Adopt bare selects
 *  Ref      |  UX2 (spec UX2)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A part that comes from the Pro build draws its own
 *           |  <select class="input">. That class went with the old
 *           |  controls, so the list shows up as the browser's bare
 *           |  one. This gives every such select inside a section the
 *           |  Aperture Select's look, with the same value, the same
 *           |  options and the same change handler.
 *  How      |  A MutationObserver on the section adds the Aperture
 *           |  classes to a <select> that has none (only classes, so
 *           |  nothing React owns is replaced). It stops with the
 *           |  section.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { type RefObject, useEffect } from 'react';

const ADOPTED = ['ap-input', 'ap-input--select'];

/** Gives each bare <select> under `root` the Aperture Select's classes; returns how many it changed. */
export function adoptSelects(root: ParentNode): number {
  let n = 0;
  for (const el of root.querySelectorAll('select')) {
    if (el.classList.contains('ap-input')) continue;
    el.classList.remove('input');
    el.classList.add(...ADOPTED);
    n += 1;
  }
  return n;
}

export function useAdoptSelects(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    adoptSelects(root);
    const watch = new MutationObserver(() => adoptSelects(root));
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [ref]);
}
