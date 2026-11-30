/**
 * ------------------------------------------------------------------
 *  Title    |  What the light falls on
 *  Ref      |  ST1 §13 (ST1e) · DX1 (layers)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The light cycle draws on the edges of the app's tiles
 *           |  (rims and casts), tints its bars, and keeps a dial by
 *           |  the clock. It has to know which elements those are
 *           |  without reaching into the screens.
 *  How      |  A component asks for a ref: useLightTarget('tile') on a
 *           |  tile the light falls on, 'bar' on a bar that sits on the
 *           |  ground (the title bar, the sidebar, the status bar),
 *           |  'dial' on the sky dial. The registry is a few lines and
 *           |  lives in the first download; the engine that reads it is
 *           |  a lazy chunk and is told when the list changes.
 *  Note     |  A bar's own background is given up while the light
 *           |  cycle runs (it draws the ground itself, tinted), so text
 *           |  on a bar keeps the theme's own contrast.
 * ------------------------------------------------------------------
 */

import { useCallback, useRef } from 'react';

export type TargetKind = 'tile' | 'bar' | 'dial';

const items = new Map<HTMLElement, TargetKind>();
const watchers = new Set<() => void>();

const changed = () => {
  for (const w of [...watchers]) w();
};

/** The registered elements of a kind. */
export const targetsOf = (kind: TargetKind): HTMLElement[] =>
  [...items].filter(([, k]) => k === kind).map(([el]) => el);

/** Hear when an element is added or taken away. Returns the way to stop. */
export function watchTargets(fn: () => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

/** Register an element directly (a story, a test). Returns the way to take it away. */
export function addTarget(el: HTMLElement, kind: TargetKind): () => void {
  items.set(el, kind);
  changed();
  return () => {
    if (items.delete(el)) changed();
  };
}

/** A callback ref that registers the element it is given. */
export function useLightTarget(kind: TargetKind): (el: HTMLElement | null) => void {
  const held = useRef<HTMLElement | null>(null);
  return useCallback(
    (el: HTMLElement | null) => {
      if (held.current && held.current !== el && items.delete(held.current)) changed();
      held.current = el;
      if (el) {
        items.set(el, kind);
        changed();
      }
    },
    [kind],
  );
}
