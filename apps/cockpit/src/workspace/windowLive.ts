/**
 * ------------------------------------------------------------------
 *  Title    |  The window held now
 *  Ref      |  WS5a ( item 2) · windowDrag.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where a window is drawn while the pointer holds it, and
 *           |  the guide lines to show. Held apart from the layout so
 *           |  a drag writes nothing (and makes no undo step) until the
 *           |  drop.
 *  How      |  A tiny store, in the core of the workspace so the entry
 *           |  can read it; the drag code that writes it is a chunk.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';
import type { Rect } from './geometry';
import type { Guide } from './snap';

/** The window held now, where it is drawn, and the guides to show; null when none is held. */
export interface WinLive {
  surface: string;
  rect: Rect;
  guides: Guide[];
}

export const useWinLive = create<{ live: WinLive | null }>()(() => ({ live: null }));
