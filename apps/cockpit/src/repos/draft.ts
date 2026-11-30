/**
 * ------------------------------------------------------------------
 *  Title    |  The commit message being written
 *  Ref      |  DESIGN.md §17 · RP1a item 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The commit box's text, kept per repository so that
 *           |  something outside the box can put words in it: undoing
 *           |  the last commit sends that commit's message back here.
 *  How      |  A small store, memory only. Nothing is saved to disk
 *           |  and nothing is sent anywhere.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

interface Drafts {
  drafts: Record<string, string>;
  set: (repoId: string, text: string) => void;
}

export const useCommitDrafts = create<Drafts>((set) => ({
  drafts: {},
  set: (repoId, text) => set((s) => ({ drafts: { ...s.drafts, [repoId]: text } })),
}));

export const useCommitDraft = (repoId: string): [string, (text: string) => void] => {
  const text = useCommitDrafts((s) => s.drafts[repoId] ?? '');
  const set = useCommitDrafts((s) => s.set);
  return [text, (t) => set(repoId, t)];
};
