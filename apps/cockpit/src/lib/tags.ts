/**
 * ------------------------------------------------------------------
 *  Title    |  Tags and answer bookmarks
 *  Ref      |  ROADMAP W2 · contracts/tags.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put tags on threads (one or many) and bookmarks on
 *           |  single answers, find them again from Ctrl+K, and undo
 *           |  a bulk tagging exactly.
 *  How      |  Tags are set whole for one thread (PUT .../tags) with
 *           |  the cached list changed first; many threads go through
 *           |  the bulk call, whose Undo puts every thread's tags back
 *           |  as they were. A bookmark is a pointer to one answer: it
 *           |  is not the question rail's "kept as a note".
 *  Note     |  Sync: TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  type AnswerBookmark,
  cleanTags,
  editTags,
  type TagCount,
  THREAD_TAGS_MAX,
  tagKey,
} from '@nvx/contracts';
import type { InfiniteData } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { keys } from './data';
import { queryClient } from './query';
import { bulkWithUndo } from './threads';
import type { ThreadSummary } from './types';

export const tagKeys = {
  counts: ['tags'] as const,
  bookmarks: (q: string, thread?: string) => ['bookmarks', q, thread ?? ''] as const,
  tagged: (tag: string) => ['threads', 'tagged', tag] as const,
};

/** What Core says when a change was refused, or a plain line when it never got there. */
function say(error: unknown, what: string): { title: string; body: string } {
  if (error instanceof ApiCallError) return { title: error.body.error.title, body: error.body.error.hint };
  return {
    title: `${what} didn't reach Core`,
    body: 'Nothing changed. Check that NVX Ancile is running, then try again.',
  };
}

type List = InfiniteData<{ items: ThreadSummary[]; next: string | null }, string | null>;

function mapTags(fn: (t: ThreadSummary) => string[] | undefined): void {
  queryClient.setQueryData<List>(keys.threads, (d) =>
    d
      ? {
          ...d,
          pages: d.pages.map((p) => ({
            ...p,
            items: p.items.map((t) => {
              const next = fn(t);
              return next === undefined ? t : { ...t, tags: next };
            }),
          })),
        }
      : d,
  );
}

const refreshTags = () => {
  void queryClient.invalidateQueries({ queryKey: keys.threads });
  void queryClient.invalidateQueries({ queryKey: tagKeys.counts });
  void queryClient.invalidateQueries({ queryKey: ['threads', 'tagged'] });
};

/** Every tag in use, most used first. */
export function useTagCounts(enabled = true) {
  return useQuery({
    queryKey: tagKeys.counts,
    enabled,
    staleTime: 10_000,
    queryFn: () => api.get<{ items: TagCount[] }>('/tags').then((r) => r.items),
  });
}

/** The words for a tag change that would not fit, or null when it fits. */
export function tooManyWords(have: readonly string[], add: readonly string[]): string | null {
  const next = editTags(have, add, []);
  return next.length > THREAD_TAGS_MAX
    ? `A thread can carry ${THREAD_TAGS_MAX} tags, and this would give it ${next.length}. Take some off first.`
    : null;
}

/** Set one thread's tags, whole. The list changes first; a refusal puts it back and says why. */
export async function setThreadTags(
  id: string,
  tags: readonly string[],
  before: readonly string[],
): Promise<boolean> {
  const clean = cleanTags(tags);
  const words = tooManyWords([], clean);
  if (words) {
    notify({ level: 'warn', title: 'Too many tags', body: words });
    return false;
  }
  mapTags((t) => (t.id === id ? clean : undefined));
  try {
    await api.put(`/threads/${encodeURIComponent(id)}/tags`, { tags: clean });
    return true;
  } catch (error) {
    mapTags((t) => (t.id === id ? [...before] : undefined));
    notify({ level: 'error', ...say(error, 'Tagging') });
    return false;
  } finally {
    refreshTags();
  }
}

/** Add and take off tags on many threads: one notice, one Undo that puts every thread's tags back. */
export async function tagThreads(ids: string[], add: string[], remove: string[]) {
  const a = cleanTags(add);
  const r = cleanTags(remove);
  if (!a.length && !r.length) return null;
  const done = await bulkWithUndo(
    { action: 'tag', ids, add: a, remove: r },
    {
      title: (n) => `Tagged ${n} ${n === 1 ? 'thread' : 'threads'}`,
      body: [
        a.length ? `Added ${a.map((t) => `#${t}`).join(' ')}.` : '',
        r.length ? `Took off ${r.map((t) => `#${t}`).join(' ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      none: 'Nothing was tagged',
    },
  );
  refreshTags();
  return done;
}

/** True when a thread carries a tag, ignoring case. */
export const hasTag = (tags: readonly string[] | undefined, tag: string): boolean =>
  (tags ?? []).some((t) => tagKey(t) === tagKey(tag));

/* ---- Bookmarks ----------------------------------------------------------- */

/** Bookmarks, newest first; `q` matches the note, the title and the answer. */
export function useBookmarks(q = '', opts: { thread?: string; enabled?: boolean } = {}) {
  const term = q.trim();
  return useQuery({
    queryKey: tagKeys.bookmarks(term, opts.thread),
    enabled: opts.enabled ?? true,
    staleTime: 5_000,
    queryFn: () => {
      const p = new URLSearchParams();
      if (term) p.set('q', term);
      if (opts.thread) p.set('thread', opts.thread);
      const qs = p.toString();
      return api.get<{ items: AnswerBookmark[] }>(`/bookmarks${qs ? `?${qs}` : ''}`).then((r) => r.items);
    },
  });
}

const refreshBookmarks = () => void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });

export async function addBookmark(
  threadId: string,
  messageId: string,
  note?: string,
): Promise<AnswerBookmark | null> {
  try {
    const b = await api.post<AnswerBookmark>(`/threads/${encodeURIComponent(threadId)}/bookmarks`, {
      message_id: messageId,
      ...(note?.trim() && { note: note.trim() }),
    });
    refreshBookmarks();
    return b;
  } catch (error) {
    notify({ level: 'error', ...say(error, 'Bookmarking') });
    return null;
  }
}

export async function removeBookmark(id: string): Promise<boolean> {
  try {
    await api.del(`/bookmarks/${encodeURIComponent(id)}`);
    return true;
  } catch (error) {
    notify({ level: 'error', ...say(error, 'Removing the bookmark') });
    return false;
  } finally {
    refreshBookmarks();
  }
}

export async function setBookmarkNote(id: string, note: string | null): Promise<boolean> {
  try {
    await api.patch(`/bookmarks/${encodeURIComponent(id)}`, { note: note?.trim() || null });
    return true;
  } catch (error) {
    notify({ level: 'error', ...say(error, 'Saving the note') });
    return false;
  } finally {
    refreshBookmarks();
  }
}

/**
 * Bookmark an answer, or take the bookmark off if it has one. The notice carries Undo, which
 * does the opposite exactly (the note comes back with it).
 */
export async function toggleBookmark(
  threadId: string,
  messageId: string,
  existing: AnswerBookmark | undefined,
) {
  if (existing) {
    if (!(await removeBookmark(existing.id))) return;
    notify({
      level: 'success',
      title: 'Bookmark removed',
      undo: () => void addBookmark(threadId, messageId, existing.note ?? undefined),
    });
    return;
  }
  const b = await addBookmark(threadId, messageId);
  if (b)
    notify({
      level: 'success',
      title: 'Bookmarked',
      body: 'Find it again from Ctrl+K.',
      undo: () => void removeBookmark(b.id),
    });
}
