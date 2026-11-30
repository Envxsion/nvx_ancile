/**
 * ------------------------------------------------------------------
 *  Title    |  Private notebook open
 *  Ref      |  ST1 §5.7 (spec ST1) · PF1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Whether the last notebook or thread this window had
 *           |  open is private, so Settings can say what a private
 *           |  notebook changes about a row while one is in play
 *           |  ("a notice only says a private notebook needs you"),
 *           |  and which notebook it was, so the tool servers allowed
 *           |  for it can be named.
 *  How      |  The window title hook sets it whenever a notebook or a
 *           |  thread resolves to private or not; leaving for Settings
 *           |  leaves it as it was. Nothing is stored.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

export const usePrivateOpen = create<{
  open: boolean;
  /** The notebook it was, when known. */
  notebookId: string | null;
  set: (open: boolean, notebookId?: string | null) => void;
}>((set) => ({
  open: false,
  notebookId: null,
  set: (open, notebookId = null) =>
    set((s) => (s.open === open && s.notebookId === notebookId ? s : { open, notebookId })),
}));
