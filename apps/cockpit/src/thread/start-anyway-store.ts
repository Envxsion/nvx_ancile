/**
 * ------------------------------------------------------------------
 *  Title    |  Start anyway store
 *  Ref      |  docs/errors.md (guard.memory_critical) · 0.2.0 row QF14 item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Remembers, per thread, that a turn you started was refused
 *           |  because memory is very low, and how to send it once more.
 *  How      |  A send that fails with guard.memory_critical calls
 *           |  markStartAnyway(threadId, again). thread/StartAnywayNotice.tsx
 *           |  shows the row; only its button runs `again`.
 *  Note     |  In memory only. Nothing here resends on its own.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

interface StartAnywayStore {
  byThread: Record<string, { again: () => Promise<boolean> }>;
  set: (threadId: string, a: { again: () => Promise<boolean> } | null) => void;
}

export const useStartAnywayStore = create<StartAnywayStore>((set) => ({
  byThread: {},
  set: (threadId, a) =>
    set((s) => {
      const { [threadId]: _old, ...rest } = s.byThread;
      return { byThread: a ? { ...rest, [threadId]: a } : rest };
    }),
}));

export const isMemoryCritical = (code: string | undefined) => code === 'guard.memory_critical';

export function markStartAnyway(threadId: string, again: () => Promise<boolean>): void {
  useStartAnywayStore.getState().set(threadId, { again });
}

export function clearStartAnyway(threadId: string): void {
  useStartAnywayStore.getState().set(threadId, null);
}
