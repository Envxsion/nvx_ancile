/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook's menu
 *  Ref      |  CX1 §2 (Notebook)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a notebook can do, using the
 *           |  handlers its page already had: open it (in a new
 *           |  window), start a thread in it, pin it, colour it,
 *           |  rename it, merge another into it, its scope,
 *           |  instructions, project folder, context links and packs,
 *           |  thinking effort, a Claude Code session in its folder,
 *           |  and delete it.
 *  How      |  A pure function of the notebook and what the screen
 *           |  can do. The sidebar row and the page's header ask for
 *           |  the same menu; an action the screen cannot do (rename
 *           |  and delete are the page's own states) is not bound, so
 *           |  it is not drawn there.
 *  Note     |  Scope and project folder open their editors: the menu
 *           |  changes no permission and no folder by itself. Delete
 *           |  keeps the page's own dialog that says what happens to
 *           |  its threads, sources, notes and flows.
 * ------------------------------------------------------------------
 */

import { folderOf } from '../../claudecode/api';
import { openEditor } from '../../editors/store';
import { openInNewWindow } from '../../lib/newWindow';
import { patchNotebook } from '../../lib/notebooks';
import type { NotebookView } from '../../lib/types';
import { NOTEBOOK_HUES } from '../../shell/NewNotebook';
import type { Bindings, MenuTarget } from '../model';

export interface NotebookMenuCtx {
  open: () => void;
  newThread: () => void;
  /** The page's own states: not bound in the sidebar. */
  rename?: () => void;
  /** Delete it (Undo first). The page asks about a run going first; the sidebar does not offer it. */
  remove?: () => void;
  /** The same, with its threads and sources (Core does it whole). */
  removeAll?: () => void;
  /** The notebook's Claude Code folders, and what to do with one. */
  folders?: readonly string[];
  excludeFolder?: (cwd: string) => void;
  /** The project folder's name, or the words for "not set". */
  projectFolder?: string;
}

/** A notebook as the sidebar and the page hold it (the sidebar swaps the thread count for the threads). */
export type NotebookLike = Omit<NotebookView, 'threads'>;

export function notebookBindings(nb: NotebookLike, c: NotebookMenuCtx): Bindings {
  const folders = c.folders ?? [];
  return {
    open: c.open,
    'open-new-window': () => void openInNewWindow(`/n/${nb.id}`),
    'new-thread': c.newThread,
    ...(folders.length && {
      'new-claude-code-thread': () =>
        openEditor({
          kind: 'new-claude-code',
          notebookId: nb.id,
          cwd: folders.length === 1 ? (folders[0] ?? null) : null,
        }),
    }),
    pin: () => void patchNotebook(nb.id, { pinned: !nb.pinned }),
    colour: {
      run: () => {},
      choices: NOTEBOOK_HUES.map((h) => ({
        label: `${h[0]?.toUpperCase()}${h.slice(1)}`,
        checked: nb.color === h,
        run: () => void patchNotebook(nb.id, { color: h }),
      })),
    },
    ...(c.rename && { rename: c.rename }),
    'merge-into': () => openEditor({ kind: 'merge', into: { id: nb.id, title: nb.title }, from: null }),
    'thread-scope': () => openEditor({ kind: 'scope', level: 'notebook', id: nb.id }),
    instructions: () => openEditor({ kind: 'instructions', level: 'notebook', id: nb.id }),
    'project-folder': {
      run: () => openEditor({ kind: 'project-folder', notebookId: nb.id }),
      ...(c.projectFolder && { detail: c.projectFolder }),
    },
    'context-links': () =>
      openEditor({ kind: 'links', level: 'notebook', id: nb.id, title: nb.title, notebookId: nb.id }),
    'context-packs': () => openEditor({ kind: 'packs', level: 'notebook', id: nb.id, title: nb.title }),
    'thinking-effort': () => openEditor({ kind: 'effort', id: nb.id, title: nb.title }),
    ...(c.excludeFolder && folders.length
      ? {
          'exclude-folder': folders.map((cwd) => ({
            run: () => c.excludeFolder?.(cwd),
            // One folder reads "Don't bring in this folder"; several name theirs.
            label: folders.length > 1 ? folderOf(cwd) : 'this folder',
          })),
        }
      : {}),
    ...(c.remove && { 'delete-notebook': c.remove }),
    ...(c.removeAll && { 'delete-notebook-contents': c.removeAll }),
  };
}

export function notebookTarget(nb: NotebookLike, c: NotebookMenuCtx): MenuTarget {
  return {
    kind: 'notebook',
    id: nb.id,
    facts: [...(nb.pinned ? (['pinned'] as const) : []), ...(c.folders?.length ? (['folder'] as const) : [])],
    bindings: notebookBindings(nb, c),
  };
}
