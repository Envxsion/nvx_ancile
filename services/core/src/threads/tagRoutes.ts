/**
 * ------------------------------------------------------------------
 *  Title    |  Tag and bookmark routes
 *  Ref      |  ROADMAP W2 · contracts/tags.ts · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Put tags on a thread, list the tags in use, and keep
 *           |  bookmarks on single answers, for Ctrl+K and the thread
 *           |  list's bulk tagging (which is the bulk route's "tag").
 *  How      |  PUT /threads/:id/tags sets the tags whole, cleaned by
 *           |  contracts/tags.ts; it never touches updated_at, so the
 *           |  rail keeps its order. GET /tags counts tags on threads
 *           |  that are not in the Trash. Bookmarks: GET /bookmarks,
 *           |  POST /threads/:id/bookmarks, PATCH and DELETE
 *           |  /bookmarks/:id. Only an answer (an assistant message)
 *           |  takes a bookmark.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  BookmarkListQuery,
  CreateBookmarkRequest,
  cleanTags,
  type TagCount,
  THREAD_TAGS_MAX,
  ThreadTagsRequest,
  tagKey,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest, notFound } from '../obs/errors';
import type { BookmarkStore } from './bookmarks';
import type { MemoryThreadRepo, ThreadRepo } from './repo';

/** Which tags are in use, and on how many threads. */
export interface TagIndex {
  counts(workspaceId: string): Promise<TagCount[]>;
}

const sortCounts = (m: Map<string, TagCount>) =>
  [...m.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'en-GB'));

/** Counts in Postgres: one spelling per tag (the most used one), threads in the Trash left out. */
export function pgTagIndex(sql: Sql): TagIndex {
  return {
    async counts(workspaceId) {
      const rows = await sql<{ tag: string; count: number }[]>`
        select x as tag, count(*)::int as count
        from core.threads t, unnest(t.tags) x
        where t.workspace_id = ${workspaceId} and t.deleted_at is null
        group by x`;
      const by = new Map<string, TagCount>();
      for (const r of rows) {
        const k = tagKey(r.tag);
        const cur = by.get(k);
        if (cur) by.set(k, { tag: cur.count >= r.count ? cur.tag : r.tag, count: cur.count + r.count });
        else by.set(k, { tag: r.tag, count: r.count });
      }
      return sortCounts(by);
    },
  };
}

export function memoryTagIndex(repo: MemoryThreadRepo): TagIndex {
  return {
    async counts(workspaceId) {
      const by = new Map<string, TagCount>();
      for (const t of repo.threads.values()) {
        if (t.workspace_id !== workspaceId || t.deleted_at) continue;
        for (const tag of t.tags ?? []) {
          const k = tagKey(tag);
          const cur = by.get(k);
          by.set(k, cur ? { ...cur, count: cur.count + 1 } : { tag, count: 1 });
        }
      }
      return sortCounts(by);
    },
  };
}

export function tooManyTags(n: number): AncileError {
  return new AncileError({
    code: 'tags.too_many',
    title: `A thread can carry ${THREAD_TAGS_MAX} tags, and this would give it ${n}`,
    hint: 'Take some tags off first, or join two that mean the same.',
    status: 400,
    errorClass: 'permanent',
  });
}

export function notAnAnswer(): AncileError {
  return new AncileError({
    code: 'bookmark.not_an_answer',
    title: 'Only an answer can be bookmarked',
    hint: 'Bookmark the answer below your question instead.',
    status: 400,
    errorClass: 'permanent',
  });
}

const NotePatch = z.object({ note: z.string().max(200).nullable() }).strict();

export interface TagRouteDeps {
  workspaceId: string;
  repo: Pick<ThreadRepo, 'getThread' | 'getMessage' | 'setFields'>;
  bookmarks: BookmarkStore;
  tags: TagIndex;
}

export function tagRoutes(deps: TagRouteDeps) {
  const r = new Hono<AppEnv>();
  const { repo, bookmarks, workspaceId } = deps;

  const thread = async (id: string) => {
    const t = await repo.getThread(id);
    if (!t || t.workspace_id !== workspaceId) throw notFound('That thread');
    return t;
  };

  r.put('/threads/:id/tags', async (c) => {
    const t = await thread(c.req.param('id'));
    const req = await body(c, ThreadTagsRequest);
    const tags = cleanTags(req.tags);
    if (tags.length > THREAD_TAGS_MAX) throw tooManyTags(tags.length);
    await repo.setFields(workspaceId, t.id, { tags });
    return c.json({ tags });
  });

  r.get('/tags', async (c) => c.json({ items: await deps.tags.counts(workspaceId) }));

  r.get('/bookmarks', async (c) => {
    const q = BookmarkListQuery.safeParse(c.req.query());
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'The query is not valid');
    return c.json({
      items: await bookmarks.list(workspaceId, {
        ...(q.data.q && { q: q.data.q }),
        ...(q.data.thread && { threadId: q.data.thread }),
        ...(q.data.limit && { limit: q.data.limit }),
      }),
    });
  });

  r.post('/threads/:id/bookmarks', async (c) => {
    const t = await thread(c.req.param('id'));
    const req = await body(c, CreateBookmarkRequest);
    const m = await repo.getMessage(req.message_id);
    if (!m || m.deleted_at || m.thread_id !== t.id) throw notFound('That answer');
    if (m.role !== 'assistant') throw notAnAnswer();
    const note = req.note?.trim() || null;
    const { bookmark, created } = await bookmarks.add(workspaceId, {
      thread_id: t.id,
      message_id: m.id,
      note,
    });
    return c.json(bookmark, created ? 201 : 200);
  });

  r.patch('/bookmarks/:id', async (c) => {
    const req = await body(c, NotePatch);
    const b = await bookmarks.setNote(workspaceId, c.req.param('id'), req.note?.trim() || null);
    if (!b) throw notFound('That bookmark');
    return c.json(b);
  });

  r.delete('/bookmarks/:id', async (c) => {
    if (!(await bookmarks.remove(workspaceId, c.req.param('id')))) throw notFound('That bookmark');
    return c.body(null, 204);
  });

  return r;
}
