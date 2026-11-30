/**
 * ------------------------------------------------------------------
 *  Title    |  Notes in the changes timeline
 *  Ref      |  CX1 §4 (spec CX1) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A line in the changes timeline for something that
 *           |  changed without you changing a setting: today, a pin
 *           |  whose action was removed, so it left your menu. The
 *           |  line says what happened and has no Undo, because there
 *           |  is nothing to undo.
 *  How      |  `addChangeNote(key, text)` adds a line once: a key it
 *           |  has seen before (kept on this computer) adds nothing,
 *           |  so a pin that stays gone is not announced every time
 *           |  a menu opens. The Changes sheet lists the notes among
 *           |  the changes, by time.
 *  Note     |  Small and kept to the latest 50.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface ChangeNote {
  /** Why it was written, so it is written once. */
  key: string;
  at: string;
  text: string;
}

const KEEP = 50;

interface NotesState {
  notes: ChangeNote[];
  add: (n: ChangeNote) => boolean;
  clear: () => void;
}

export const useChangeNotes = create<NotesState>()(
  persist(
    (set, get) => ({
      notes: [],
      add: (n) => {
        if (get().notes.some((x) => x.key === n.key)) return false;
        set((s) => ({ notes: [n, ...s.notes].slice(0, KEEP) }));
        return true;
      },
      clear: () => set({ notes: [] }),
    }),
    {
      name: 'nvx.ancile.setting-change-notes',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ notes: s.notes }),
    },
  ),
);

/** Add a line to the timeline, once per `key`. Returns whether it was added. */
export function addChangeNote(key: string, text: string, at: Date = new Date()): boolean {
  return useChangeNotes.getState().add({ key, text, at: at.toISOString() });
}
