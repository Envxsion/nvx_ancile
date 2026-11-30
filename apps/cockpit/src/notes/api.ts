/**
 * ------------------------------------------------------------------
 *  Title    |  Reviewing an agent's changes to notes: the calls
 *  Ref      |  NK2a · services/core/src/notes/routes.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read what waits beside a note (suggestions, comments,
 *           |  who changed it, what links to it) and do what you
 *           |  decide about it: accept or reject a suggestion, file
 *           |  or keep an Inbox note, send comments to an agent,
 *           |  restore an earlier version, take back one change.
 *  How      |  TanStack Query for reads, kept fresh every few seconds
 *           |  only while a note is open (an agent may be writing
 *           |  beside you); plain calls for decisions, which refresh
 *           |  what they change and say what went wrong in Core's own
 *           |  words. Accepting never happens on its own: each call
 *           |  here is something you chose, from this window.
 *  Note     |  Nothing in demo data: there is no Core to ask.
 * ------------------------------------------------------------------
 */

import type {
  DecideRunResult,
  Note,
  NoteAgentEdits,
  NoteBriefing,
  NoteContext,
  NoteHistoryEntry,
  NoteMemoryProposalReply,
  NoteRunActivity,
  NoteSuggestion,
  NoteSuggestionView,
  NotesStorage,
  NoteVersionText,
  SentComments,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { ApiCallError, api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';

const enc = encodeURIComponent;

/** Open note panels re-read every few seconds, so an agent's suggestion shows up beside you. */
export const WATCH_MS = 5000;

export const noteKeys = {
  suggestions: (id: string) => ['note-suggestions', id] as const,
  briefing: (id: string) => ['note-briefing', id] as const,
  history: (id: string) => ['note-history', id] as const,
  inbox: (notebookId: string) => ['notes-inbox', notebookId] as const,
  settings: (notebookId: string) => ['note-settings', notebookId] as const,
  context: (notebookId: string) => ['note-context', notebookId] as const,
  storage: ['notes-storage'] as const,
  activity: (runId: string) => ['note-run-activity', runId] as const,
  version: (id: string, v: string) => ['note-version', id, v] as const,
};

function report(error: unknown, what: string): void {
  if (error instanceof ApiCallError)
    notify({ level: 'error', title: error.body.error.title, body: error.body.error.hint });
  else
    notify({
      level: 'error',
      title: `${what} didn't reach Core`,
      body: 'Check that NVX Ancile is running, then try again.',
    });
}

/** Everything that shows a note and what waits beside it, read again. */
export async function refreshNote(noteId: string, notebookId: string): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: noteKeys.suggestions(noteId) }),
    queryClient.invalidateQueries({ queryKey: noteKeys.briefing(noteId) }),
    queryClient.invalidateQueries({ queryKey: noteKeys.history(noteId) }),
    queryClient.invalidateQueries({ queryKey: noteKeys.inbox(notebookId) }),
    queryClient.invalidateQueries({ queryKey: keys.notes(notebookId) }),
  ]);
}

/* ---- Reads ------------------------------------------------------------------------------------------- */

export function useNoteSuggestions(noteId: string) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.suggestions(noteId),
    enabled: !demo,
    queryFn: async () =>
      (await api.get<{ items: NoteSuggestionView[] }>(`/notes/${enc(noteId)}/suggestions`))?.items ?? [],
    refetchInterval: WATCH_MS,
    retry: false,
  });
}

export function useNoteBriefing(noteId: string, enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.briefing(noteId),
    enabled: enabled && !demo,
    queryFn: async () => (await api.get<NoteBriefing>(`/notes/${enc(noteId)}/briefing`)) ?? null,
    refetchInterval: WATCH_MS,
    retry: false,
  });
}

export function useNoteHistory(noteId: string, enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.history(noteId),
    enabled: enabled && !demo,
    queryFn: async () =>
      (await api.get<{ items: NoteHistoryEntry[] }>(`/notes/${enc(noteId)}/history?limit=100`))?.items ?? [],
    retry: false,
  });
}

export function useNoteInbox(notebookId: string | null) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.inbox(notebookId ?? 'none'),
    enabled: !!notebookId && !demo,
    queryFn: async () =>
      (await api.get<{ note_ids: string[] }>(`/notes/inbox?notebook_id=${enc(notebookId ?? '')}`))
        ?.note_ids ?? [],
    refetchInterval: WATCH_MS,
    retry: false,
  });
}

export function useAgentEdits(notebookId: string, enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.settings(notebookId),
    enabled: enabled && !demo,
    queryFn: async () =>
      (await api.get<{ agent_edits: NoteAgentEdits }>(`/notebooks/${enc(notebookId)}/note-settings`))
        ?.agent_edits ?? 'suggest',
    retry: false,
  });
}

/** NK2b: which turns may read this notebook's notes as a source (the notebook's own, by default). */
export function useNoteContext(notebookId: string, enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.context(notebookId),
    enabled: enabled && !demo,
    queryFn: async () =>
      (await api.get<{ context?: NoteContext }>(`/notebooks/${enc(notebookId)}/note-settings`))?.context ??
      'own',
    retry: false,
  });
}

export function useNotesStorage(enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.storage,
    enabled: enabled && !demo,
    queryFn: async () => (await api.get<NotesStorage>('/notes/storage')) ?? null,
    retry: false,
    staleTime: 60_000,
  });
}

export function useRunActivity(runId: string, enabled = true) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.activity(runId),
    enabled: enabled && !demo,
    queryFn: async () => (await api.get<NoteRunActivity>(`/notes/runs/${enc(runId)}/activity`)) ?? null,
    retry: false,
  });
}

export function useNoteVersion(noteId: string, version: string | null) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: noteKeys.version(noteId, version ?? ''),
    enabled: !!version && !demo,
    queryFn: async () =>
      (await api.get<NoteVersionText>(`/notes/${enc(noteId)}/versions/${enc(version ?? '')}`)) ?? null,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/* ---- Decisions --------------------------------------------------------------------------------------- */

/**
 * Accept or dismiss one suggestion. A suggestion that conflicts is accepted with the text you put together and the
 * revision you put it together against. Returns the note as saved when it was accepted.
 */
export async function decideSuggestion(
  note: Pick<Note, 'id' | 'notebook_id'>,
  suggestionId: string,
  accept: boolean,
  resolved?: { text: string; revision: number },
): Promise<{ ok: boolean; note?: Note }> {
  try {
    const r = await api.post<{ suggestion: NoteSuggestion; note?: Note }>(
      `/notes/suggestions/${enc(suggestionId)}/decide`,
      resolved ? { accept, resolved_text: resolved.text, base_revision: resolved.revision } : { accept },
    );
    await refreshNote(note.id, note.notebook_id);
    return { ok: true, ...(r?.note && { note: r.note }) };
  } catch (error) {
    report(error, accept ? 'Accepting the suggestion' : 'Rejecting the suggestion');
    await refreshNote(note.id, note.notebook_id);
    return { ok: false };
  }
}

/** Accept or dismiss everything one run suggested for this note. What conflicts is left for you. */
export async function decideRun(
  note: Pick<Note, 'id' | 'notebook_id'>,
  runId: string,
  accept: boolean,
): Promise<DecideRunResult | null> {
  try {
    const r = await api.post<DecideRunResult>(`/notes/runs/${enc(runId)}/decide`, {
      accept,
      note_id: note.id,
    });
    await refreshNote(note.id, note.notebook_id);
    if (r?.left.length)
      notify({
        level: 'info',
        title: `${r.left.length} ${r.left.length === 1 ? 'change was' : 'changes were'} left for you`,
        body: 'The note changed in those lines since. Review them one by one.',
      });
    return r ?? null;
  } catch (error) {
    report(error, accept ? 'Accepting the changes' : 'Rejecting the changes');
    return null;
  }
}

/** Keep an Inbox note where it is. */
export async function keepNote(note: Pick<Note, 'id' | 'notebook_id'>): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/keep`);
    await refreshNote(note.id, note.notebook_id);
    return true;
  } catch (error) {
    report(error, 'Keeping the note');
    return false;
  }
}

/** File an Inbox note in another notebook. */
export async function fileNote(
  note: Pick<Note, 'id' | 'notebook_id'>,
  toNotebookId: string,
): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/move`, { to_notebook_id: toNotebookId });
    await refreshNote(note.id, note.notebook_id);
    await queryClient.invalidateQueries({ queryKey: keys.notes(toNotebookId) });
    return true;
  } catch (error) {
    report(error, 'Filing the note');
    return false;
  }
}

export async function addComment(
  note: Pick<Note, 'id' | 'notebook_id'>,
  body: string,
  anchor: string | null,
): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/comments`, { body, anchor: anchor?.slice(0, 500) ?? null });
    await refreshNote(note.id, note.notebook_id);
    return true;
  } catch (error) {
    report(error, 'The comment');
    return false;
  }
}

export async function resolveComment(
  note: Pick<Note, 'id' | 'notebook_id'>,
  commentId: string,
): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/comments/${enc(commentId)}/resolve`);
    await refreshNote(note.id, note.notebook_id);
    return true;
  } catch (error) {
    report(error, 'Resolving the comment');
    return false;
  }
}

/** Send open comments to an agent as one run. */
export async function sendComments(
  note: Pick<Note, 'id' | 'notebook_id'>,
  opts: { commentIds?: string[]; model?: string | null } = {},
): Promise<SentComments | null> {
  try {
    const r = await api.post<SentComments>(`/notes/${enc(note.id)}/comments/send`, {
      ...(opts.commentIds && { comment_ids: opts.commentIds }),
      ...(opts.model !== undefined && { model: opts.model }),
    });
    await refreshNote(note.id, note.notebook_id);
    await queryClient.invalidateQueries({ queryKey: keys.threads });
    return r ?? null;
  } catch (error) {
    report(error, 'Sending the comments');
    return null;
  }
}

/**
 * NK2b: add your own words at the end of a note (from the bar). They go straight in, as your own edit, built on
 * the note as it is now; an agent's edits are the ones that arrive as suggestions.
 */
export async function appendToNote(
  note: Pick<Note, 'id' | 'notebook_id' | 'title'>,
  text: string,
): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/append`, { text });
    await refreshNote(note.id, note.notebook_id);
    notify({
      level: 'success',
      title: `Added to ${note.title || 'the note'}`,
      action: { label: 'Open', run: () => useUi.getState().openNote(note.id) },
    });
    return true;
  } catch (error) {
    report(error, 'Adding to the note');
    return false;
  }
}

/**
 * NK2b: propose words from this note for Memory. Core reads them from the note itself and only makes a proposal:
 * nothing is remembered until you say yes in Memory.
 */
export async function proposeAsMemory(
  note: Pick<Note, 'id'>,
  passage: { selection: string } | { paragraph: number },
): Promise<boolean> {
  try {
    const r = await api.post<NoteMemoryProposalReply>(`/notes/${enc(note.id)}/memory`, passage);
    if (r?.result === 'none')
      notify({
        level: 'info',
        title: 'Nothing was proposed',
        body: 'Memory learning is off, or this is already remembered.',
      });
    else
      notify({
        level: 'success',
        title: 'Proposed for Memory',
        body: 'It waits for your yes in Memory. Nothing is remembered yet.',
      });
    return true;
  } catch (error) {
    report(error, 'Proposing it for Memory');
    return false;
  }
}

/** Put the note back as it was at a version: a new entry in its history, nothing rewritten. */
export async function restoreVersion(
  note: Pick<Note, 'id' | 'notebook_id'>,
  version: string,
): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/restore`, { version });
    await refreshNote(note.id, note.notebook_id);
    return true;
  } catch (error) {
    report(error, 'Restoring the version');
    return false;
  }
}

/** Take back one change; later changes stay where their lines do not overlap. */
export async function undoChange(note: Pick<Note, 'id' | 'notebook_id'>, version: string): Promise<boolean> {
  try {
    await api.post(`/notes/${enc(note.id)}/undo`, { version });
    await refreshNote(note.id, note.notebook_id);
    return true;
  } catch (error) {
    report(error, 'Taking the change back');
    return false;
  }
}

/** NK2b: change which turns may read this notebook's notes as a source. Yours to say, from this window. */
export async function setNoteContext(notebookId: string, level: NoteContext): Promise<boolean> {
  try {
    await api.put(`/notebooks/${enc(notebookId)}/note-settings`, { context: level });
    await queryClient.invalidateQueries({ queryKey: noteKeys.context(notebookId) });
    return true;
  } catch (error) {
    report(error, 'Saving the setting');
    return false;
  }
}

export async function setAgentEdits(notebookId: string, mode: NoteAgentEdits): Promise<boolean> {
  try {
    await api.put(`/notebooks/${enc(notebookId)}/note-settings`, { agent_edits: mode });
    await queryClient.invalidateQueries({ queryKey: noteKeys.settings(notebookId) });
    return true;
  } catch (error) {
    report(error, 'Saving the setting');
    return false;
  }
}
