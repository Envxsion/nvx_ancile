/**
 * ------------------------------------------------------------------
 *  Title    |  Answer bookmarks
 *  Ref      |  ROADMAP W2 · contracts/tags.ts · migration 0062
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep a bookmark on one answer, so Ctrl+K can take you
 *           |  back to it: with the thread's title, the answer's
 *           |  opening words and your own note.
 *  How      |  BookmarkStore is the interface; PgBookmarkStore is the
 *           |  real one, MemoryBookmarkStore backs tests (over the
 *           |  memory thread repo). One bookmark per answer: a second
 *           |  add returns the first. A bookmark whose answer was
 *           |  deleted, or whose thread is in the Trash, is left out
 *           |  of every list (it comes back with a restore), and goes
 *           |  for good with the thread (purge-plan.ts).
 *  Note     |  Not the question rail's "kept as a note" mark, which is
 *           |  a note made from an answer.
 * ------------------------------------------------------------------
 */

import { type AnswerBookmark, BOOKMARKS_PAGE, excerptOf } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import type { MemoryThreadRepo } from './repo';
import { textOf } from './repo';

export interface BookmarkQuery {
  q?: string;
  threadId?: string;
  limit?: number;
}

export interface NewBookmark {
  thread_id: string;
  message_id: string;
  note: string | null;
}

export interface BookmarkStore {
  list(workspaceId: string, q?: BookmarkQuery): Promise<AnswerBookmark[]>;
  /** Bookmark an answer; the existing bookmark when it already has one. */
  add(workspaceId: string, b: NewBookmark): Promise<{ bookmark: AnswerBookmark; created: boolean }>;
  /** Change a bookmark's note. Null: no such bookmark here. */
  setNote(workspaceId: string, id: string, note: string | null): Promise<AnswerBookmark | null>;
  remove(workspaceId: string, id: string): Promise<boolean>;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

interface Row {
  id: string;
  thread_id: string;
  message_id: string;
  note: string | null;
  created_at: Date;
  title: string;
  notebook_id: string | null;
  model_id: string | null;
  text: string;
}

const out = (r: Row): AnswerBookmark => ({
  id: r.id,
  thread_id: r.thread_id,
  message_id: r.message_id,
  note: r.note,
  title: r.title,
  excerpt: excerptOf(r.text ?? ''),
  model_id: r.model_id,
  notebook_id: r.notebook_id,
  created_at: r.created_at.toISOString(),
});

export class PgBookmarkStore implements BookmarkStore {
  constructor(private readonly sql: Sql) {}

  private async rows(workspaceId: string, q: BookmarkQuery & { id?: string; messageId?: string }) {
    const sql = this.sql;
    const text = q.q?.trim();
    const rows = await sql<Row[]>`
      select b.id, b.thread_id, b.message_id, b.note, b.created_at, t.title, t.notebook_id, m.model_id,
        left(m.search_text, 2000) as text
      from core.answer_bookmarks b
      join core.threads t on t.id = b.thread_id and t.deleted_at is null
      join core.messages m on m.id = b.message_id and m.deleted_at is null
      where b.workspace_id = ${workspaceId}
        ${q.id ? sql`and b.id = ${q.id}` : sql``}
        ${q.messageId ? sql`and b.message_id = ${q.messageId}` : sql``}
        ${q.threadId ? sql`and b.thread_id = ${q.threadId}` : sql``}
        ${text ? sql`and (b.note ilike ${like(text)} or t.title ilike ${like(text)} or m.search_text ilike ${like(text)})` : sql``}
      order by b.created_at desc, b.id desc
      limit ${Math.min(q.limit ?? BOOKMARKS_PAGE, BOOKMARKS_PAGE)}`;
    return rows.map(out);
  }

  list(workspaceId: string, q: BookmarkQuery = {}) {
    return this.rows(workspaceId, q);
  }

  async add(workspaceId: string, b: NewBookmark) {
    const inserted = await this.sql<{ id: string }[]>`
      insert into core.answer_bookmarks (id, workspace_id, thread_id, message_id, note)
      values (${`bmk_${ulid()}`}, ${workspaceId}, ${b.thread_id}, ${b.message_id}, ${b.note})
      on conflict (message_id) do nothing returning id`;
    const [bookmark] = await this.rows(workspaceId, { messageId: b.message_id, limit: 1 });
    if (!bookmark) throw new Error('the bookmark was not found after it was written');
    return { bookmark, created: inserted.length > 0 };
  }

  async setNote(workspaceId: string, id: string, note: string | null) {
    const done = await this.sql`
      update core.answer_bookmarks set note = ${note} where id = ${id} and workspace_id = ${workspaceId}
      returning id`;
    if (!done.length) return null;
    return (await this.rows(workspaceId, { id, limit: 1 }))[0] ?? null;
  }

  async remove(workspaceId: string, id: string) {
    const done = await this.sql`
      delete from core.answer_bookmarks where id = ${id} and workspace_id = ${workspaceId} returning id`;
    return done.length > 0;
  }
}

interface Kept {
  id: string;
  workspace_id: string;
  thread_id: string;
  message_id: string;
  note: string | null;
  created_at: string;
}

export class MemoryBookmarkStore implements BookmarkStore {
  readonly rows = new Map<string, Kept>();
  private tick = 0;
  constructor(private readonly repo: MemoryThreadRepo) {}

  private view(k: Kept): AnswerBookmark | null {
    const t = this.repo.threads.get(k.thread_id);
    const m = this.repo.msgs.get(k.message_id);
    if (!t || t.deleted_at || !m || m.deleted_at) return null;
    return {
      id: k.id,
      thread_id: k.thread_id,
      message_id: k.message_id,
      note: k.note,
      title: t.title,
      excerpt: excerptOf(textOf(m.parts)),
      model_id: m.model_id ?? null,
      notebook_id: t.notebook_id,
      created_at: k.created_at,
    };
  }

  async list(workspaceId: string, q: BookmarkQuery = {}) {
    const text = q.q?.trim().toLowerCase();
    return [...this.rows.values()]
      .filter((k) => k.workspace_id === workspaceId && (!q.threadId || k.thread_id === q.threadId))
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
      .flatMap((k) => {
        const v = this.view(k);
        if (!v) return [];
        if (text) {
          const m = this.repo.msgs.get(k.message_id);
          const hay = [k.note ?? '', v.title, m ? textOf(m.parts) : ''].join('\n').toLowerCase();
          if (!hay.includes(text)) return [];
        }
        return [v];
      })
      .slice(0, Math.min(q.limit ?? BOOKMARKS_PAGE, BOOKMARKS_PAGE));
  }

  async add(workspaceId: string, b: NewBookmark) {
    const had = [...this.rows.values()].find((k) => k.message_id === b.message_id);
    if (had) {
      const v = this.view(had);
      if (!v) throw new Error('the bookmark was not found after it was written');
      return { bookmark: v, created: false };
    }
    const k: Kept = {
      id: `bmk_${String(this.tick).padStart(6, '0')}`,
      workspace_id: workspaceId,
      created_at: new Date(Date.UTC(2026, 10, 1, 12, 0, 0, this.tick++)).toISOString(),
      ...b,
    };
    this.rows.set(k.id, k);
    const v = this.view(k);
    if (!v) throw new Error('the bookmark was not found after it was written');
    return { bookmark: v, created: true };
  }

  async setNote(workspaceId: string, id: string, note: string | null) {
    const k = this.rows.get(id);
    if (!k || k.workspace_id !== workspaceId) return null;
    k.note = note;
    return this.view(k);
  }

  async remove(workspaceId: string, id: string) {
    const k = this.rows.get(id);
    if (!k || k.workspace_id !== workspaceId) return false;
    return this.rows.delete(id);
  }

  /** The purge removed a thread for good (the table's foreign key does this in Postgres). */
  dropThread(threadId: string): void {
    for (const [id, k] of this.rows) if (k.thread_id === threadId) this.rows.delete(id);
  }
}
