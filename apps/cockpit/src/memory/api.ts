/**
 * ------------------------------------------------------------------
 *  Title    |  Memory data
 *  Ref      |  DESIGN.md §6, §4.1 (Memory routes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every read and write the Memory screens make, and what
 *           |  the global event stream does when memory changes on its
 *           |  own (a toast with Undo, or a nudge to the inbox).
 *  How      |  React Query over /api/v1/memory/*. Writes invalidate the
 *           |  whole ['memory'] family: files, entries and history all
 *           |  move together when one commit lands.
 *  Note     |  A small store remembers which tab and file are open, so
 *           |  a toast's "Review" lands on the inbox.
 * ------------------------------------------------------------------
 */

import {
  type CompareResponse,
  ENTRY_MAX_CHARS,
  type EntryChangeResponse,
  type HindsightResponse,
  type MemoryCommit,
  type MemoryConflictContext,
  type MemoryDiff,
  type MemoryEntryView,
  type MemoryFileContent,
  type MemoryFileList,
  type MemoryPreview,
  type MemoryProposal,
  type MemoryProposalList,
  type MemorySettings,
  type ProposalScope,
  type PutMemoryFileResponse,
} from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { settingsPath } from '../lib/settingsAt';
import { notify } from '../state/notify';

export const memoryKeys = {
  all: ['memory'] as const,
  files: ['memory', 'files'] as const,
  file: (path: string) => ['memory', 'file', path] as const,
  history: (path: string | null) => ['memory', 'history', path ?? '*'] as const,
  proposals: ['memory', 'proposals'] as const,
  settings: ['memory', 'settings'] as const,
  diff: (a: string, b: string, path: string | null) => ['memory', 'diff', a, b, path ?? '*'] as const,
};

const enc = (path: string) => path.split('/').map(encodeURIComponent).join('/');
export const refreshMemory = () => queryClient.invalidateQueries({ queryKey: memoryKeys.all });

export type MemoryTab = 'files' | 'inbox' | 'history' | 'move' | 'skills';

interface MemoryUi {
  tab: MemoryTab;
  path: string | null;
  setTab: (tab: MemoryTab) => void;
  open: (path: string | null) => void;
}

export const useMemoryUi = create<MemoryUi>((set) => ({
  tab: 'files',
  path: null,
  setTab: (tab) => set({ tab }),
  open: (path) => set({ path, tab: 'files' }),
}));

/* ---- Reads ------------------------------------------------------------------ */

export const useMemoryFiles = () =>
  useQuery({ queryKey: memoryKeys.files, queryFn: () => api.get<MemoryFileList>('/memory/files') });

export const useMemoryFile = (path: string | null) =>
  useQuery({
    queryKey: memoryKeys.file(path ?? ''),
    queryFn: () => api.get<MemoryFileContent>(`/memory/files/${enc(path as string)}`),
    enabled: !!path,
  });

export const useMemoryHistory = (path: string | null) =>
  useQuery({
    queryKey: memoryKeys.history(path),
    queryFn: async () =>
      (
        await api.get<{ items: MemoryCommit[] }>(
          path ? `/memory/history/${enc(path)}?limit=100` : '/memory/log?limit=100',
        )
      ).items,
  });

export const useProposals = () =>
  useQuery({
    queryKey: memoryKeys.proposals,
    queryFn: () => api.get<MemoryProposalList>('/memory/proposals'),
  });

export const usePendingProposals = () => useProposals().data?.pending ?? 0;

export const useMemorySettings = () =>
  useQuery({ queryKey: memoryKeys.settings, queryFn: () => api.get<MemorySettings>('/memory/settings') });

/** What one commit changed (b alone), or the difference between two. */
export const useMemoryDiff = (b: string | null, a: string | null = null, path: string | null = null) =>
  useQuery({
    queryKey: memoryKeys.diff(a ?? '', b ?? '', path),
    queryFn: () => {
      const q = new URLSearchParams({ b: b as string, ...(a && { a }), ...(path && { path }) });
      return api.get<MemoryDiff>(`/memory/diff?${q}`);
    },
    enabled: !!b,
    staleTime: Number.POSITIVE_INFINITY,
  });

export const fetchPreview = (q: { thread?: string; q?: string }) => {
  const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
  return api.get<MemoryPreview>(`/memory/preview?${p}`);
};

/* ---- Writes ----------------------------------------------------------------- */

export function failed(error: unknown, what: string) {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : `${what} failed`,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Check that NVX Ancile is running, then try again.',
  });
}

export function saveFile(path: string, content: string, base: string | null, message?: string) {
  return api.put<PutMemoryFileResponse>(`/memory/files/${enc(path)}`, {
    content,
    base_sha: base,
    ...(message?.trim() && { message: message.trim() }),
  });
}

/** Where to keep an approved suggestion (M1): for you, the notebook it came from, everywhere, or a file. */
export interface Keep {
  scope?: ProposalScope | undefined;
  path?: string | undefined;
}

export function useDecide() {
  return useMutation({
    mutationFn: (v: { id: string; decision: 'approve' | 'reject' | 'undo'; text?: string } & Keep) =>
      api.post<MemoryProposal>(`/memory/proposals/${v.id}`, {
        decision: v.decision,
        ...(v.text && { text: v.text }),
        ...(v.decision === 'approve' && v.path && { path: v.path }),
        ...(v.decision === 'approve' && !v.path && v.scope && { scope: v.scope }),
      }),
    onSuccess: () => void refreshMemory(),
    onError: (e) => failed(e, 'That'),
  });
}

/**
 * Decide many suggestions at once (the inbox's bulk bar): one request each, one notice, one Undo.
 * Core decides each on its own, so one that was already dealt with is left out and counted, never
 * stopping the rest. Undo reverses what this call did, newest first so memory commits revert cleanly.
 */
export async function decideMany(
  ids: string[],
  decision: 'approve' | 'reject',
): Promise<{ done: string[]; left: number }> {
  const done: string[] = [];
  let left = 0;
  const one = async (id: string) => {
    try {
      await api.post<MemoryProposal>(`/memory/proposals/${id}`, { decision });
      done.push(id);
    } catch {
      left++;
    }
  };
  // Keeping writes memory commits one after another; turning down writes nothing, so it can go in batches.
  if (decision === 'approve') for (const id of ids) await one(id);
  else for (let i = 0; i < ids.length; i += 10) await Promise.all(ids.slice(i, i + 10).map(one));
  void refreshMemory();
  const n = done.length;
  const noun = n === 1 ? 'suggestion' : 'suggestions';
  const rest = left ? ` ${left} could not be changed (already dealt with, or Core did not answer).` : '';
  if (n === 0) {
    notify({ level: 'warn', title: 'Nothing was changed', body: rest.trim() });
    return { done, left };
  }
  notify({
    level: left ? 'warn' : 'success',
    title: decision === 'approve' ? `Remembered ${n} ${noun}` : `Turned down ${n} ${noun}`,
    ...(rest.trim() && { body: rest.trim() }),
    ttlMs: 12_000,
    undo: () => {
      void (async () => {
        let stuck = 0;
        for (const id of [...done].reverse()) {
          try {
            await api.post<MemoryProposal>(`/memory/proposals/${id}`, { decision: 'undo' });
          } catch {
            stuck++;
          }
        }
        void refreshMemory();
        notify(
          stuck
            ? {
                level: 'warn',
                title: `Put back ${n - stuck} of ${n}`,
                body: `${stuck} could not be undone automatically. Open History to revert them.`,
              }
            : { level: 'success', title: `Put back ${n} ${noun}` },
        );
      })();
    },
  });
  return { done, left };
}

export function useRevert() {
  return useMutation({
    mutationFn: (sha: string) => api.post<{ version: string }>('/memory/revert', { sha }),
    onSuccess: () => {
      void refreshMemory();
      notify({
        level: 'success',
        title: 'Change undone',
        body: 'A new commit puts the file back as it was.',
      });
    },
    onError: (e) => failed(e, 'Undoing that change'),
  });
}

/** The files every answer is built around, and the folder's guides: Core refuses to delete them. */
export const isProtectedFile = (path: string) =>
  /^(agents|user)\.md$/i.test(path) || /(^|\/)(README|_template)\.md$/i.test(path);

/**
 * Delete a memory file. Core removes it in its own commit, so history
 * keeps it and Undo reverts that commit, putting the file back.
 */
export function useDeleteFile() {
  return useMutation({
    mutationFn: (path: string) => api.del<{ version: string }>(`/memory/files/${enc(path)}`),
    onSuccess: (r, path) => {
      const ui = useMemoryUi.getState();
      if (ui.path === path) ui.open(null);
      queryClient.removeQueries({ queryKey: memoryKeys.file(path) });
      void refreshMemory();
      notify({
        level: 'success',
        title: `Deleted ${path}`,
        body: 'History keeps it, so Undo brings it back.',
        undo: () =>
          void api
            .post<{ version: string }>('/memory/revert', { sha: r.version })
            .then(() => {
              void refreshMemory();
              useMemoryUi.getState().open(path);
            })
            .catch((e) => failed(e, 'Putting the file back')),
      });
    },
    onError: (e) => failed(e, 'Deleting the file'),
  });
}

/* ---- One entry, by hand (M6) ------------------------------------------------ */

/** What the person was looking at when they began a change to one entry. */
export interface EntryTarget {
  path: string;
  key: string;
  occurrence: number;
  base_sha: string | null;
  text_was: string;
}

export function entryTarget(
  file: Pick<MemoryFileContent, 'path' | 'version'>,
  e: Pick<MemoryEntryView, 'key' | 'occurrence' | 'text'>,
): EntryTarget {
  return {
    path: file.path,
    key: e.key,
    occurrence: e.occurrence,
    base_sha: file.version === 'uncommitted' ? null : file.version,
    text_was: e.text,
  };
}

/** The longest entry Core accepts (contracts ENTRY_MAX_CHARS). */
export { ENTRY_MAX_CHARS };

/** How a call on one entry ended, so the row can show the right thing. A toast already said anything not listed. */
export type EntryOutcome =
  | { kind: 'done'; result: EntryChangeResponse }
  /** The entry's own wording changed after the person looked: both wordings, the person chooses. */
  | { kind: 'clash'; entry: NonNullable<MemoryConflictContext['entry']> }
  /** Its key is not in the file any more. What the person typed is still theirs to keep. */
  | { kind: 'gone'; title: string; hint: string }
  /** The words cannot be kept as written. */
  | { kind: 'invalid'; title: string; hint: string }
  /** A private notebook's entry would be shared more widely: ask first. */
  | { kind: 'widens' }
  | { kind: 'failed' };

/** A file the way a person names it. */
export function fileLabel(path: string, files?: { path: string; title: string }[]): string {
  if (path === 'USER.md') return 'About you';
  if (path === 'AGENTS.md') return 'House rules';
  return files?.find((f) => f.path === path)?.title ?? path.replace(/\.md$/, '');
}

/** Undo one commit. When later changes block it, say so and offer History. */
export async function undoCommit(sha: string, then?: () => void): Promise<void> {
  try {
    await api.post<{ version: string }>('/memory/revert', { sha });
    void refreshMemory();
    then?.();
    notify({ level: 'success', title: 'Change undone', body: 'A new commit puts the file back as it was.' });
  } catch (e) {
    if (e instanceof ApiCallError && e.body.error.code === 'memory.revert_conflict')
      notify({
        level: 'warn',
        title: e.body.error.title,
        body: 'Something changed that entry since. Undo that change first, in History.',
        action: { label: 'Open History', run: () => useMemoryUi.getState().setTab('history') },
      });
    else failed(e, 'Undoing that change');
  }
}

/** Turn a failed entry call into an outcome; 409 conflicts about the entry carry both wordings. */
function entryFailure(e: unknown, what: string): EntryOutcome {
  if (e instanceof ApiCallError) {
    const err = e.body.error;
    if (err.code === 'memory.conflict') {
      const entry = (err.context as unknown as MemoryConflictContext | undefined)?.entry;
      if (entry) return { kind: 'clash', entry };
    }
    if (err.code === 'memory.entry_not_found') return { kind: 'gone', title: err.title, hint: err.hint };
    if (err.code === 'memory.invalid_entry') return { kind: 'invalid', title: err.title, hint: err.hint };
    if (err.code === 'memory.move_widens') return { kind: 'widens' };
  }
  failed(e, what);
  return { kind: 'failed' };
}

const NOTICE_MS = 12_000;

/** Save one entry's new wording. */
export async function saveEntry(t: EntryTarget, text: string): Promise<EntryOutcome> {
  try {
    const result = await api.patch<EntryChangeResponse>('/memory/entries', { ...t, text });
    void refreshMemory();
    if (result.changed)
      notify({
        level: 'success',
        title: 'Entry saved',
        body: result.merged ? 'A change made meanwhile was merged in.' : 'Committed. Undo takes it back.',
        ttlMs: NOTICE_MS,
        undo: () => void undoCommit(result.version),
      });
    return { kind: 'done', result };
  } catch (e) {
    return entryFailure(e, 'Saving the entry');
  }
}

/** Move one entry to another memory file, in one commit. */
export async function moveEntry(
  t: EntryTarget,
  to: { path: string; label: string },
  confirmWider = false,
): Promise<EntryOutcome> {
  try {
    const result = await api.post<EntryChangeResponse>('/memory/entries/move', {
      ...t,
      to_path: to.path,
      ...(confirmWider && { confirm_wider: true }),
    });
    void refreshMemory();
    notify({
      level: 'success',
      title: `Moved to ${to.label}`,
      body: 'Both files changed in one commit. Undo puts it back.',
      ttlMs: NOTICE_MS,
      undo: () => void undoCommit(result.version),
    });
    return { kind: 'done', result };
  } catch (e) {
    return entryFailure(e, 'Moving the entry');
  }
}

/** Take one entry out of its file; History keeps it, so Undo brings it back. */
export async function removeEntry(t: EntryTarget, from: string): Promise<EntryOutcome> {
  try {
    const result = await api.post<EntryChangeResponse>('/memory/entries/delete', t);
    void refreshMemory();
    notify({
      level: 'success',
      title: `Removed from ${from}`,
      body: 'History keeps it, so Undo brings it back.',
      ttlMs: NOTICE_MS,
      undo: () => void undoCommit(result.version),
    });
    return { kind: 'done', result };
  } catch (e) {
    return entryFailure(e, 'Removing the entry');
  }
}

/* ---- How sure, how current (M10) -------------------------------------------- */

/** What the person can say about an entry's state. */
export type SettleState = 'confirmed' | 'disputed' | 'stale' | 'refuted' | 'superseded';

const SETTLED: Record<SettleState, string> = {
  confirmed: 'Marked as confirmed',
  disputed: 'Marked as disputed',
  stale: 'Marked as out of date',
  refuted: 'Marked as not true',
  superseded: 'Replaced',
};

/** Confirm an entry, or say it is out of date, not true, or replaced. One commit; Undo takes it back. */
export async function setEntryState(
  t: EntryTarget,
  state: SettleState,
  against?: string,
): Promise<EntryOutcome> {
  try {
    const result = await api.post<EntryChangeResponse>('/memory/entries/state', {
      ...t,
      state,
      ...(against && { against }),
    });
    void refreshMemory();
    notify({
      level: 'success',
      title: SETTLED[state],
      body: 'Committed. Undo takes it back.',
      ttlMs: NOTICE_MS,
      undo: () => void undoCommit(result.version),
    });
    return { kind: 'done', result };
  } catch (e) {
    return entryFailure(e, 'Changing the entry');
  }
}

/** Two entries disagree and the person chose: `new` keeps this one, `old` keeps the other. */
export async function resolveEntry(
  t: EntryTarget,
  against: string,
  holds: 'new' | 'old',
): Promise<EntryOutcome> {
  try {
    const result = await api.post<EntryChangeResponse>('/memory/entries/resolve', { ...t, against, holds });
    void refreshMemory();
    notify({
      level: 'success',
      title: holds === 'new' ? 'Kept this one' : 'Kept the other one',
      body: 'The other is kept as an earlier belief in History. Undo takes it back.',
      ttlMs: NOTICE_MS,
      undo: () => void undoCommit(result.version),
    });
    return { kind: 'done', result };
  } catch (e) {
    return entryFailure(e, 'Choosing between the entries');
  }
}

/** Compare a message's work with a standard learned from an example. */
export function useCompare() {
  return useMutation({
    mutationFn: (messageId: string) =>
      api.post<CompareResponse>('/memory/compare', { message_id: messageId }),
    onError: (e) => failed(e, 'Comparing with a standard'),
  });
}

/** What memory did with an example the person showed: a standard waiting in Memory, or why not. */
export function onMemoryNote(e: {
  message_id: string;
  outcome: 'learned' | 'not_learned';
  title: string;
  body: string;
}) {
  notify({
    id: `memory-note-${e.message_id}`,
    level: e.outcome === 'learned' ? 'info' : 'warn',
    title: e.title,
    body: e.body,
  });
}

/**
 * Memory heard what sounded like a reversal and changed nothing: say so quietly, and offer
 * to save what the message said.
 */
export function onMemoryUnchanged(e: { message_id: string }) {
  notify({
    id: `memory-unchanged-${e.message_id}`,
    level: 'info',
    title: 'Nothing changed in memory',
    body: 'That sounded like a change, but nothing was clear enough to save.',
    action: {
      label: 'Update memory',
      run: () => {
        api
          .post<MemoryProposal>('/memory/update-from', { message_id: e.message_id })
          .then((p) => {
            void refreshMemory();
            notify({ level: 'success', title: 'Remembered', body: p.text });
          })
          .catch((err) => failed(err, 'Updating memory'));
      },
    },
  });
}

/* ---- Hindsight pass (M9) ---------------------------------------------------- */

/**
 * Review a thread for what it taught. It only proposes: the suggestions wait in the
 * inbox, each saying which turn it came from. "Nothing worth keeping" is an answer.
 */
export async function runHindsight(threadId: string, go: (to: string) => void): Promise<void> {
  notify({
    id: `hindsight-${threadId}`,
    level: 'info',
    title: 'Looking back over this thread',
    body: 'This takes a few seconds. Nothing is saved until you say yes.',
  });
  try {
    const r = await api.post<HindsightResponse>(`/threads/${threadId}/hindsight`, {});
    void refreshMemory();
    if (r.nothing_worth_keeping) {
      notify({
        id: `hindsight-${threadId}`,
        level: 'success',
        title: 'Nothing worth keeping',
        body: r.note,
      });
      return;
    }
    const n = r.proposals.length;
    notify({
      id: `hindsight-${threadId}`,
      level: 'success',
      title: n === 1 ? '1 thing to consider' : `${n} things to consider`,
      body: `${r.note}${r.summarised ? ' The thread was long, so quiet turns were left out.' : ''}`,
      action: {
        label: 'Review',
        run: () => {
          useMemoryUi.getState().setTab('inbox');
          go(settingsPath('knowledge', 'memory', { tab: 'inbox' }));
        },
      },
    });
  } catch (err) {
    failed(err, 'Looking back over the thread');
  }
}

/** M3: open the thread at the turn a suggestion was learned from. */
export function openTurn(
  source: { thread_id: string; message_id: string | null },
  go: (to: { threadId: string; hash?: string }) => void,
): void {
  // Opens the thread at that turn the way a search hit does (#message-id), without moving the
  // thread's current branch; the thread opens either way, even if the turn is gone.
  go({ threadId: source.thread_id, ...(source.message_id && { hash: source.message_id }) });
}

/** What was saved on its own from one of your messages (M2): the "Saved to memory" note under it. */
export function useSavedFrom(messageId: string, enabled = true) {
  return useQuery({
    queryKey: memoryKeys.proposals,
    queryFn: () => api.get<MemoryProposalList>('/memory/proposals'),
    enabled,
    staleTime: 30_000,
    select: (d) =>
      d.items.filter(
        (p) =>
          (p.status === 'auto_applied' || p.status === 'applied') &&
          p.provenance === 'user_message' &&
          p.evidence.some((e) => e.message_id === messageId),
      ),
  });
}

/* ---- From the event stream -------------------------------------------------- */

/** memory.proposal on /events: refresh, then a quiet toast with Undo, or a nudge to the inbox. */
export function onMemoryProposal(
  e: {
    proposal_id: string;
    auto_applied: boolean;
    text?: string | undefined;
    target_path: string;
    explicit?: boolean | undefined;
    watching?: boolean | undefined;
  },
  go: (to: string) => void,
) {
  void refreshMemory();
  // Seen once: it waits as a watch item in the inbox, without a nudge. Asked for by you: the
  // thread says "Saved to memory" under your message, with Undo, so no second notice.
  if (e.watching || (e.explicit && e.auto_applied)) return;
  const where = e.target_path === 'USER.md' ? 'about you' : e.target_path.replace(/\.md$/, '');
  if (e.auto_applied) {
    notify({
      id: `memory-${e.proposal_id}`,
      level: 'success',
      title: 'Remembered',
      body: e.text ? `${e.text} (${where})` : `Added to ${where}.`,
      undo: () => {
        api
          .post(`/memory/proposals/${e.proposal_id}`, { decision: 'undo' })
          .then(() => {
            void refreshMemory();
            notify({ level: 'info', title: 'Forgotten', body: 'That entry was taken out again.' });
          })
          .catch((err) => failed(err, 'Undo'));
      },
    });
    return;
  }
  notify({
    id: `memory-${e.proposal_id}`,
    level: 'info',
    title: 'Something to remember?',
    body: e.text ?? 'NVX Ancile has a suggestion for your memory.',
    action: {
      label: 'Review',
      run: () => {
        useMemoryUi.getState().setTab('inbox');
        go(settingsPath('knowledge', 'memory', { tab: 'inbox' }));
      },
    },
  });
}
