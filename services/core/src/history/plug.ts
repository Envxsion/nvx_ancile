/**
 * ------------------------------------------------------------------
 *  Title    |  History: kinds that plug themselves in
 *  Ref      |  HI1 section 6 · undo/historyAdapter.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A kind whose storage lives in another module (Undo's
 *           |  checkpoints) hands its adapter here when that module is
 *           |  wired, and `createHistory` adds it to the service. So
 *           |  main.ts, which is at its line limit, needs no new line
 *           |  for each kind.
 *  How      |  `plugHistory` replaces an adapter of the same kind.
 *           |  `pluggedHistory` is read once, when the history service
 *           |  is built (after every module has been wired).
 * ------------------------------------------------------------------
 */

import type { HistoryAdapter } from './types';

const plugged = new Map<string, HistoryAdapter>();

export function plugHistory(adapter: HistoryAdapter): void {
  plugged.set(adapter.kind, adapter);
}

export const pluggedHistory = (): HistoryAdapter[] => [...plugged.values()];
