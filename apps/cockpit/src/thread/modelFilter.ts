/**
 * ------------------------------------------------------------------
 *  Title    |  Show only one model's answers
 *  Ref      |  MI1 (spec SB4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which model's answers a thread is showing, when the
 *           |  person chose "Show only <model>" on a seam line.
 *  How      |  A small Zustand store keyed by thread id. In memory:
 *           |  a reload shows everything again, and nothing in the
 *           |  thread changes. Imports nothing else from the app.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

interface ModelFilter {
  byThread: Record<string, string>;
  only: (threadId: string, modelId: string | null) => void;
}

export const useModelFilter = create<ModelFilter>((set) => ({
  byThread: {},
  only: (threadId, modelId) =>
    set((s) => {
      const { [threadId]: _gone, ...rest } = s.byThread;
      return { byThread: modelId ? { ...rest, [threadId]: modelId } : rest };
    }),
}));
