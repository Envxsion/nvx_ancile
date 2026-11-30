/**
 * ------------------------------------------------------------------
 *  Title    |  Editors: which one is open
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The scope editor, the instructions and persona editor,
 *           |  and "New Claude Code thread in a folder" open from many
 *           |  places (the rail's menus, a notebook's menu, the thread
 *           |  header's chip, the palette, the model picker). One small
 *           |  store says which is open; EditorsHost draws it.
 *  How      |  openEditor({ kind, … }) / closeEditor(). One at a time.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';
import type { PromptRef } from '../prompts/refs';

export type Editor =
  | { kind: 'scope'; level: 'notebook' | 'thread'; id: string }
  | { kind: 'instructions'; level: 'notebook' | 'thread'; id: string }
  | { kind: 'new-claude-code'; notebookId: string | null; cwd: string | null }
  /** The folder a notebook works in (projectfolder/ProjectFolderDialog.tsx). */
  | { kind: 'project-folder'; notebookId: string }
  /** Context links of a thread or notebook (docs/notebooks.md). */
  | { kind: 'links'; level: 'notebook' | 'thread'; id: string; title: string; notebookId: string | null }
  /** Attach or detach context packs, or make one from this thread (Pro; the free build explains). */
  | { kind: 'packs'; level: 'notebook' | 'thread'; id: string; title: string }
  /** A notebook's default thinking effort, and Auto (Pro; the free build explains). */
  | { kind: 'effort'; id: string; title: string }
  /** Merge another notebook into this one, optionally with it chosen already. */
  | { kind: 'merge'; into: { id: string; title: string }; from: string | null }
  /** The composer's /init: draft an AGENTS.md for a repository (lab/InitDialog.tsx). */
  | { kind: 'init-agents'; repoId: string; repoName: string }
  /** W3: fill a saved prompt's {{variables}} (prompts/PromptForm.tsx); the filled text goes to onDone. */
  | { kind: 'prompt-use'; prompt: PromptRef; first: string; onDone: (text: string) => void }
  /** W3: choose a persona for a thread (prompts/PersonaPicker.tsx). */
  | { kind: 'personas'; threadId: string; notebookId: string | null; query: string }
  /** W3: your saved prompts, personas and transformations (prompts/Library.tsx). */
  | { kind: 'library'; notebookId: string | null; tab: 'prompts' | 'personas' | 'transformations' }
  /** CC5: write, read and start from a thread's handoff packs (handoff/HandoffDialog.tsx). */
  | { kind: 'handoff'; threadId: string; title: string; notebookId: string | null };

interface EditorsState {
  open: Editor | null;
  show: (e: Editor) => void;
  close: () => void;
}

export const useEditors = create<EditorsState>((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));

export const openEditor = (e: Editor) => useEditors.getState().show(e);
export const closeEditor = () => useEditors.getState().close();
