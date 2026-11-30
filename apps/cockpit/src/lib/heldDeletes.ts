/**
 * ------------------------------------------------------------------
 *  Title    |  Deleted, and held for Undo
 *  Ref      |  CX1 §1 (undo-first) · CX1b (spec CX1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which sources and notebooks have been deleted and are
 *           |  still inside their Undo window. Lists hide them at
 *           |  once; the delete itself runs when the window ends
 *           |  (lib/undoDelete.ts).
 *  How      |  A small store of the held ids by kind. `useHeldIds`
 *           |  is a string, so a list's `select` is re-run only when
 *           |  the held set really changes, and `dropHeld` hands back
 *           |  the same array when nothing is held. Nothing is kept
 *           |  across a reload: a delete that has not run yet is
 *           |  simply not done, so the item is still there.
 *  Note     |  In the first download (the lists read it), so it
 *           |  stays small.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

export type HeldKind = 'source' | 'notebook';

interface HeldState {
  held: Readonly<Record<HeldKind, readonly string[]>>;
  hold: (kind: HeldKind, id: string) => void;
  release: (kind: HeldKind, id: string) => void;
}

export const useHeldDeletes = create<HeldState>((set) => ({
  held: { source: [], notebook: [] },
  hold: (kind, id) =>
    set((s) => (s.held[kind].includes(id) ? s : { held: { ...s.held, [kind]: [...s.held[kind], id] } })),
  release: (kind, id) =>
    set((s) =>
      s.held[kind].includes(id) ? { held: { ...s.held, [kind]: s.held[kind].filter((x) => x !== id) } } : s,
    ),
}));

/** The held ids of a kind, as one string (a stable value for a list's `select`). */
export const useHeldIds = (kind: HeldKind): string => useHeldDeletes((s) => s.held[kind].join(','));

/** The list without the held items; the same array when none is held. */
export function dropHeld<T extends { id: string }>(list: T[], ids: string): T[] {
  if (!ids) return list;
  const gone = new Set(ids.split(','));
  return list.filter((x) => !gone.has(x.id));
}
