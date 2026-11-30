/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted
 *  Ref      |  ROADMAP TC4 · guard rail GR23 · NB2 · docs/notebooks.md
 *           |  (Restoring)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What was deleted lately waits 30 days: notebooks, notes,
 *           |  sources and threads. This reads them, puts them back,
 *           |  and removes them for good when asked.
 *  How      |  GET /trash is the one list. A thread is restored with
 *           |  the bulk action, so it keeps its Undo like the rest; the
 *           |  other kinds use POST /trash/:kind/:id/restore, whose
 *           |  answer says what came back and what could not. Removing
 *           |  for good has no way back, so the view asks first and
 *           |  this sends the confirm. useTrash and /threads/trash stay
 *           |  for the palette, which only needs to know which threads
 *           |  are in there.
 * ------------------------------------------------------------------
 */

import type {
  EmptyTrashResult,
  RecentlyDeletedList,
  RemovedForGood,
  RestoreResult,
  TrashEntry,
  TrashKind,
  TrashList,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { keys } from './data';
import { queryClient } from './query';
import { bulkWithUndo } from './threads';

/** The threads in the Trash, for what only needs their ids (the palette). */
export function useTrash(enabled = true) {
  return useQuery({
    queryKey: keys.trash,
    enabled,
    queryFn: () => api.get<TrashList>('/threads/trash'),
  });
}

/** Everything in Recently deleted: notebooks, notes, sources and threads, newest first. */
export function useRecentlyDeleted(enabled = true) {
  return useQuery({
    queryKey: keys.recentlyDeleted,
    enabled,
    queryFn: () => api.get<RecentlyDeletedList>('/trash'),
  });
}

/** Whole days left before the daily pass removes an item (never below 0). */
export function daysLeft(item: Pick<TrashEntry, 'purge_at'>, now = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(item.purge_at) - now) / 86_400_000));
}

/** What a row says about when it goes: "Removed for good in 27 days." */
export function goesIn(item: Pick<TrashEntry, 'purge_at'>, now = Date.now()): string {
  const n = daysLeft(item, now);
  if (n === 0) return 'Removed for good today.';
  return `Removed for good in ${n} ${n === 1 ? 'day' : 'days'}.`;
}

/** Refetch everything a delete, a restore or a purge can change. */
export function refreshRecentlyDeleted() {
  for (const key of [keys.recentlyDeleted, keys.trash, keys.threads, keys.notebooks, keys.archived])
    void queryClient.invalidateQueries({ queryKey: key });
  void queryClient.invalidateQueries({ queryKey: ['sources'] });
  void queryClient.invalidateQueries({ queryKey: ['notes'] });
  void queryClient.invalidateQueries({ queryKey: ['storage'] });
}

export function restoreThreads(ids: string[], title?: string) {
  return bulkWithUndo(
    { action: 'restore', ids },
    {
      title: (n) =>
        n === 1 ? 'Restored from Recently deleted' : `Restored ${n} threads from Recently deleted`,
      ...(title && { body: title }),
      none: 'Nothing was restored',
    },
  );
}

/** The notice after a restore: what came back, and in plain words what did not. */
export function restoreNotice(r: RestoreResult): { title: string; body?: string } {
  const title = r.renamed_to ? `Restored as “${r.renamed_to}”` : `Restored “${r.restored.title}”`;
  const lines = [
    ...(r.renamed_to ? ['Another notebook already had that name. Rename it from its menu.'] : []),
    ...r.left_behind.map((l) => l.text),
  ];
  return { title, ...(lines.length && { body: lines.join(' ') }) };
}

function failed(error: unknown, what: string) {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : what,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Nothing was changed. Check that NVX Ancile is running, then try again.',
  });
}

/** Put one item back. A thread keeps its Undo; the others say what came back. Null: it was not restored. */
export async function restoreEntry(
  e: Pick<TrashEntry, 'kind' | 'id' | 'title'>,
): Promise<RestoreResult | null> {
  if (e.kind === 'thread') {
    await restoreThreads([e.id], e.title);
    refreshRecentlyDeleted();
    return null;
  }
  try {
    const r = await api.post<RestoreResult>(`/trash/${e.kind}/${encodeURIComponent(e.id)}/restore`);
    notify({ level: r.left_behind.length ? 'warn' : 'success', ...restoreNotice(r) });
    return r;
  } catch (error) {
    failed(error, `“${e.title}” was not restored`);
    return null;
  } finally {
    refreshRecentlyDeleted();
  }
}

/**
 * Bring one item back without a notice of its own: the Undo on a delete (lib/undoDelete.ts) says what it did.
 * True when it is back. Core keeps a deleted source or notebook in Recently deleted, so this works after
 * the ten seconds too.
 */
export async function restoreQuietly(e: Pick<TrashEntry, 'kind' | 'id'>): Promise<boolean> {
  try {
    await api.post<RestoreResult>(`/trash/${e.kind}/${encodeURIComponent(e.id)}/restore`);
    return true;
  } catch {
    return false;
  } finally {
    refreshRecentlyDeleted();
  }
}

/** Remove one item for good. Call it only after the person has confirmed. */
export async function deleteNow(
  e: Pick<TrashEntry, 'kind' | 'id' | 'title'>,
): Promise<RemovedForGood | null> {
  try {
    const r = await api.post<RemovedForGood>(`/trash/${e.kind}/${encodeURIComponent(e.id)}/delete`, {
      confirm: true,
    });
    notify({
      level: 'success',
      title: r.kept ? `“${e.title}” stayed` : `“${e.title}” was removed for good`,
      ...(r.kept && { body: 'It is answering. Try again when it has finished.' }),
    });
    return r;
  } catch (error) {
    failed(error, `“${e.title}” was not removed`);
    return null;
  } finally {
    refreshRecentlyDeleted();
  }
}

/** Remove everything of these kinds for good (all when none given). Call it only after the person has confirmed. */
export async function deleteAllNow(kinds?: TrashKind[]): Promise<RemovedForGood | null> {
  try {
    const r = await api.post<RemovedForGood>('/trash/empty', { confirm: true, ...(kinds && { kinds }) });
    notify({
      level: 'success',
      title: 'Removed for good',
      body:
        r.kept > 0
          ? `${r.purged} removed. ${r.kept} stayed because they are answering.`
          : `${r.purged} ${r.purged === 1 ? 'item' : 'items'} removed.`,
    });
    return r;
  } catch (error) {
    failed(error, 'Nothing was removed');
    return null;
  } finally {
    refreshRecentlyDeleted();
  }
}

/** Remove everything in the thread Trash for good (the old route, kept working). */
export async function emptyTrash(): Promise<EmptyTrashResult | null> {
  try {
    const r = await api.post<EmptyTrashResult>('/threads/trash/empty', { confirm: true });
    notify({
      level: 'success',
      title: 'Removed for good',
      body:
        r.kept > 0
          ? `${r.purged} removed for good. ${r.kept} stayed because they are answering.`
          : `${r.purged} ${r.purged === 1 ? 'thread' : 'threads'} removed for good.`,
    });
    return r;
  } catch (error) {
    failed(error, 'Nothing was removed');
    return null;
  } finally {
    refreshRecentlyDeleted();
  }
}
