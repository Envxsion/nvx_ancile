/**
 * ------------------------------------------------------------------
 *  Title    |  A notebook's project folder
 *  Ref      |  docs/notebooks.md (Project folder) · WS3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one place the Cockpit reads and changes the folder a
 *           |  notebook works in, and the one place its wording lives,
 *           |  so the menu, the dialog, the header line and a later
 *           |  pane's folder chip all say the same thing.
 *  How      |  GET /notebooks/:id/folder (useProjectFolder), PUT to set
 *           |  it, DELETE to remove it. A change shows the toast
 *           |  "Project folder is now <name>" with Undo, which puts the
 *           |  previous folder back, or none. `project_folder.changed`
 *           |  refreshes the query, here or in another window; no pane
 *           |  keeps its own copy of the path.
 *  Note     |  The path is device-only and never leaves this computer.
 *           |  Wording is plain and British; no hype.
 * ------------------------------------------------------------------
 */

import type {
  ProjectFolder,
  ProjectFolderState,
  ProjectFolderView,
  RecentFolder,
  SetProjectFolderRequest,
} from '@nvx/contracts/projectfolder';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { ApiCallError, api, OfflineError } from './api';
import { queryClient } from './query';

export type { ProjectFolder, ProjectFolderState, ProjectFolderView, RecentFolder };

export const PROJECT_FOLDER_KEYS = {
  all: ['project-folder'] as const,
  notebook: (notebookId: string) => ['project-folder', notebookId] as const,
};

export function useProjectFolder(notebookId: string | null | undefined) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: PROJECT_FOLDER_KEYS.notebook(notebookId ?? ''),
    queryFn: () => api.get<ProjectFolderView>(`/notebooks/${notebookId}/folder`),
    enabled: !!notebookId && !demo,
    staleTime: 30_000,
    retry: false,
  });
}

/** `project_folder.changed` (here or in another window): read the folder again. */
export function onProjectFolderChanged(e: { notebook_id: string }, qc: QueryClient = queryClient): void {
  void qc.invalidateQueries({ queryKey: PROJECT_FOLDER_KEYS.notebook(e.notebook_id) });
}

function put(notebookId: string, view: ProjectFolderView): void {
  queryClient.setQueryData(PROJECT_FOLDER_KEYS.notebook(notebookId), view);
}

/** Set the folder. Throws the ApiCallError Core refused with; the caller shows it. */
export async function setProjectFolder(
  notebookId: string,
  req: SetProjectFolderRequest,
): Promise<ProjectFolderView> {
  const view = await api.put<ProjectFolderView>(`/notebooks/${notebookId}/folder`, req);
  put(notebookId, view);
  return view;
}

/** Remove the folder. The notebook goes back to how it was before one was set. */
export async function removeProjectFolder(notebookId: string): Promise<void> {
  await api.del(`/notebooks/${notebookId}/folder`);
  const before = queryClient.getQueryData<ProjectFolderView>(PROJECT_FOLDER_KEYS.notebook(notebookId));
  if (before) put(notebookId, { ...before, folder: null });
  void queryClient.invalidateQueries({ queryKey: PROJECT_FOLDER_KEYS.notebook(notebookId) });
}

export interface FolderFail {
  code: string;
  title: string;
  hint: string;
}

/** What went wrong, in Core's own words; a call that never reached Core says so. */
export function failOf(error: unknown): FolderFail {
  if (error instanceof ApiCallError)
    return { code: error.body.error.code, title: error.body.error.title, hint: error.body.error.hint };
  return {
    code: error instanceof OfflineError ? 'cockpit.offline' : 'cockpit.load_failed',
    title: "This didn't reach Core",
    hint: 'Check that NVX Ancile is running, then try again.',
  };
}

/**
 * Set or remove the folder and, when it worked, say so with an Undo that
 * puts the previous folder back (or none). Throws on a refusal.
 */
export async function changeProjectFolder(
  notebookId: string,
  next: { path: string; allow_in_scope?: boolean } | null,
  previous: string | null,
): Promise<void> {
  if (next) {
    const view = await setProjectFolder(notebookId, {
      path: next.path,
      ...(next.allow_in_scope && { allow_in_scope: true }),
    });
    if (view.folder && previous && samePath(view.folder.path, previous)) return;
    notify({
      level: 'success',
      title: changedTitle(view.folder?.path ?? next.path),
      undo: () => void undoFolder(notebookId, previous),
    });
    return;
  }
  await removeProjectFolder(notebookId);
  notify({
    level: 'success',
    title: removedTitle,
    undo: previous ? () => void undoFolder(notebookId, previous) : undefined,
  });
}

async function undoFolder(notebookId: string, previous: string | null): Promise<void> {
  try {
    if (previous) await setProjectFolder(notebookId, { path: previous });
    else await removeProjectFolder(notebookId);
  } catch (error) {
    const f = failOf(error);
    notify({ level: 'error', title: f.title, body: f.hint });
  }
}

// --- Wording ----------------------------------------------------------------

export const emptyCopy =
  'No project folder yet. Choose the folder this notebook works in. The lab, Claude Code threads and file tools will start there.';
export const privateLine = 'Claude Code threads are not available in a private notebook.';
export const checkingLine = 'Checking the folder';
export const notSetLabel = 'Not set';
export const removedTitle = 'Project folder removed';

export const changedTitle = (path: string) => `Project folder is now ${folderName(path)}`;

/** Both slash directions; a drive root ("C:\") has no name of its own, so it is shown whole. */
export function folderName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const name = trimmed.split(/[\\/]/).pop() ?? '';
  return name && !/^[a-z]:$/i.test(name) ? name : path;
}

/** The same folder, ignoring slash direction and a trailing slash (the real check is Core's). */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  return norm(a) === norm(b);
}

/**
 * Why the folder cannot be used right now, or null when it is fine. The
 * header line shows this; nothing is shown while the folder is ready.
 */
export function folderProblem(state: ProjectFolderState): string | null {
  switch (state) {
    case 'ready':
      return null;
    case 'missing':
      return 'The project folder is not there. Choose another folder.';
    case 'not_a_folder':
      return 'The project folder is now a file. Choose another folder.';
    case 'unreadable':
      return 'NVX Ancile cannot open the project folder. Check its permissions or choose another folder.';
    case 'unreachable':
      return 'The project folder did not answer. If it is on a network drive, check the connection, or choose another folder.';
    case 'outside_scope':
      return "Outside this notebook's allowed folders. Choose another folder.";
    case 'excluded':
      return 'The project folder is one NVX Ancile keeps out of reach. Choose another folder.';
  }
}

/** "src", "src and docs", "src, docs and tests". */
export function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The parts of the folder the scope allows, named relative to it where they sit inside it. */
export function allowedNames(folderPath: string, allowed: string[]): string[] {
  const base = folderPath.replace(/[\\/]+$/, '');
  return allowed.map((p) => {
    const rel = p.startsWith(base) && /^[\\/]/.test(p.slice(base.length)) ? p.slice(base.length + 1) : null;
    return (rel ?? folderName(p)).replace(/\\/g, '/');
  });
}

/** Saved, but the scope is narrower than the folder: what the consumers can reach. */
export function scopeLimitedNote(
  folder: Pick<ProjectFolder, 'path' | 'reach' | 'allowed_inside'>,
): string | null {
  if (folder.reach !== 'limited' || folder.allowed_inside.length === 0) return null;
  const names = allowedNames(folder.path, folder.allowed_inside);
  return `This notebook allows only ${listOf(names)} inside it, so that is all the lab and file tools can reach.`;
}

/** "Also used by Garden notes." */
export function sharedNote(shared: ProjectFolder['shared_with']): string | null {
  if (shared.length === 0) return null;
  return `Also used by ${listOf(shared.map((s) => s.title))}.`;
}

/** Title and hint as two sentences, without doubling a full stop Core already put there. */
export function errorText(f: Pick<FolderFail, 'title' | 'hint'>): { title: string; hint: string } {
  const stop = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
  return { title: stop(f.title), hint: f.hint.trim() };
}

/**
 * The part of a path to keep whole when it is too long for its box: the last
 * folder, or the last characters of a name without a break. The rest is the
 * head, which the box cuts with an ellipsis.
 */
export function splitMiddle(path: string, tailChars = 18): { head: string; tail: string } {
  const trimmed = path.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const last = trimmed.slice(cut + 1);
  const keep =
    last.length > 0 && last.length <= 24 ? path.length - cut - 1 : Math.min(tailChars, path.length);
  return { head: path.slice(0, path.length - keep), tail: path.slice(path.length - keep) };
}

export type Verdict = { kind: 'info' | 'bad'; text: string } | null;

/**
 * What can be said about a typed path before Core is asked: a path that
 * cannot work wherever it is, and a folder already known to be gone. Core's
 * own check runs when "Use this folder" is chosen.
 */
export function localVerdict(path: string, recent: RecentFolder[]): Verdict {
  const p = path.trim();
  if (!p) return null;
  const known = recent.find((r) => samePath(r.path, p));
  if (known && !known.exists)
    return { kind: 'bad', text: 'Not found. Choose another folder, or reconnect the drive it is on.' };
  const absolute = /^([a-z]:[\\/]|\\\\|\/|~([\\/]|$))/i.test(p);
  if (!absolute)
    return { kind: 'bad', text: 'Use the full path, such as ~/code/my-app or C:\\code\\my-app.' };
  return null;
}
