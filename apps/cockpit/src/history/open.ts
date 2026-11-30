/**
 * ------------------------------------------------------------------
 *  Title    |  Which history the sheet shows
 *  Ref      |  HI1 section 2 (where it opens)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One place that says "open the history of this", so a
 *           |  menu, a history link and the storage view all open the
 *           |  same side sheet.
 *  How      |  A tiny store with no value imports, so the first
 *           |  download stays small; the sheet loads on first use.
 *           |  history/link.ts opens it from a link.
 *  Note     |  TODO(phase-5): a tile back (PX1) and its own tile
 *           |  (WS5) open the same view; they do not exist yet.
 * ------------------------------------------------------------------
 */

import type { HistoryKind } from '@nvx/contracts';
import { create } from 'zustand';

export interface HistoryTarget {
  kind: HistoryKind;
  id: string;
  /** A link opened it: this version starts selected. */
  version?: string | null;
}

interface OpenState {
  target: HistoryTarget | null;
  open: (t: HistoryTarget) => void;
  close: () => void;
}

export const useHistorySheet = create<OpenState>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

export const openHistory = (t: HistoryTarget): void => useHistorySheet.getState().open(t);
