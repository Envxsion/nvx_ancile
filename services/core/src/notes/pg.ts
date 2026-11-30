/**
 * ------------------------------------------------------------------
 *  Title    |  The notes index on Postgres
 *  Ref      |  NK1a · migrations/0084_notes_files.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The real NoteIndex: file rows, the edge table,
 *           |  comments, suggestions, the storage mode, and full-text
 *           |  search over core.notes.
 *  How      |  Search uses Postgres full text (the `simple` config, so
 *           |  no language is assumed): a title match weighs more
 *           |  than a match in the text, and the snippet is the part
 *           |  of the text around the match. Meaning-based search is
 *           |  a later row (TODO(phase-5): embeddings in note search).
 *  Note     |  Nothing here is the only copy of a note.
 * ------------------------------------------------------------------
 */

import type {
  NoteActor,
  NoteAgentEdits,
  NoteComment,
  NoteContext,
  NoteSearchHit,
  NoteSuggestion,
} from '@nvx/contracts';
import type { Sql, TransactionSql } from 'postgres';
import {
  type EdgeIn,
  type EdgeRow,
  type FileRow,
  type NoteIndex,
  queryTerms,
  type SearchQuery,
  snippetOf,
} from './store';

interface FileDb {
  note_id: string;
  notebook_id: string;
  path: string;
  hash: string;
  commit_sha: string;
  tags: string[];
  inbox: boolean;
}

interface EdgeDb {
  from_note_id: string;
  notebook_id: string;
  kind: EdgeRow['kind'];
  to_id: string | null;
  text: string;
  excerpt: string;
}

interface CommentDb {
  id: string;
  note_id: string;
  author: NoteActor;
  body: string;
  anchor: string | null;
  state: 'open' | 'resolved';
  created_at: Date;
  resolved_at: Date | null;
  run_id: string | null;
  sent_at: Date | null;
}

interface SuggestionDb {
  id: string;
  note_id: string;
  author: NoteActor;
  find: string;
  replace: string;
  reason: string;
  base_revision: number;
  state: NoteSuggestion['state'];
  created_at: Date;
  decided_at: Date | null;
  base_version: string | null;
  field: 'body' | 'title';
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const fileOf = (r: FileDb): FileRow => ({
  note_id: r.note_id,
  notebook_id: r.notebook_id,
  path: r.path,
  hash: r.hash,
  commit: r.commit_sha,
  tags: r.tags,
  inbox: r.inbox,
});
const edgeOf = (r: EdgeDb): EdgeRow => ({
  from_note_id: r.from_note_id,
  from_notebook_id: r.notebook_id,
  kind: r.kind,
  to_id: r.to_id,
  text: r.text,
  excerpt: r.excerpt,
});
const commentOf = (r: CommentDb): NoteComment => ({
  id: r.id,
  note_id: r.note_id,
  author: r.author,
  body: r.body,
  anchor: r.anchor,
  state: r.state,
  created_at: r.created_at.toISOString(),
  resolved_at: iso(r.resolved_at),
  run_id: r.run_id,
  sent_at: iso(r.sent_at),
});
const suggestionOf = (r: SuggestionDb): NoteSuggestion => ({
  id: r.id,
  note_id: r.note_id,
  author: r.author,
  find: r.find,
  replace: r.replace,
  reason: r.reason,
  base_revision: r.base_revision,
  state: r.state,
  created_at: r.created_at.toISOString(),
  decided_at: iso(r.decided_at),
  base_version: r.base_version,
  field: r.field,
});

/**
 * Notes moved from one notebook to another by a notebook merge (or its undo), inside that merge's transaction:
 * the index follows (the files' folders follow the next time each note is touched).
 */
export async function followNotes(
  tx: Sql | TransactionSql,
  noteIds: string[],
  toNotebookId: string,
): Promise<void> {
  if (!noteIds.length) return;
  await tx`update core.note_files set notebook_id = ${toNotebookId} where note_id = any(${noteIds})`;
  await tx`update core.note_edges set notebook_id = ${toNotebookId} where from_note_id = any(${noteIds})`;
  await tx`update core.note_comments set notebook_id = ${toNotebookId} where note_id = any(${noteIds})`;
  await tx`update core.note_suggestions set notebook_id = ${toNotebookId} where note_id = any(${noteIds})`;
}

export class PgNoteIndex implements NoteIndex {
  constructor(private readonly sql: Sql) {}

  async file(noteId: string) {
    const [r] = await this.sql<FileDb[]>`select * from core.note_files where note_id = ${noteId}`;
    return r ? fileOf(r) : undefined;
  }

  async files() {
    return (await this.sql<FileDb[]>`select * from core.note_files order by path`).map(fileOf);
  }

  async putFile(f: FileRow) {
    await this.sql`
      insert into core.note_files (note_id, notebook_id, path, hash, commit_sha, tags, inbox)
      values (${f.note_id}, ${f.notebook_id}, ${f.path}, ${f.hash}, ${f.commit}, ${f.tags}, ${f.inbox})
      on conflict (note_id) do update set notebook_id = excluded.notebook_id, path = excluded.path,
        hash = excluded.hash, commit_sha = excluded.commit_sha, tags = excluded.tags, inbox = excluded.inbox,
        indexed_at = now()`;
  }

  async dropFiles() {
    await this.sql`delete from core.note_files`;
  }

  async dropNote(noteId: string) {
    await this.sql`delete from core.note_files where note_id = ${noteId}`;
    await this.sql`delete from core.note_edges where from_note_id = ${noteId}`;
    await this.sql`delete from core.note_comments where note_id = ${noteId}`;
    await this.sql`delete from core.note_suggestions where note_id = ${noteId}`;
  }

  async moveNote(noteId: string, toNotebookId: string) {
    await this.sql`update core.note_files set notebook_id = ${toNotebookId} where note_id = ${noteId}`;
    await this.sql`update core.note_edges set notebook_id = ${toNotebookId} where from_note_id = ${noteId}`;
    await this.sql`update core.note_comments set notebook_id = ${toNotebookId} where note_id = ${noteId}`;
    await this.sql`update core.note_suggestions set notebook_id = ${toNotebookId} where note_id = ${noteId}`;
  }

  async dropNotebook(notebookId: string) {
    await this.sql`delete from core.note_files where notebook_id = ${notebookId}`;
    await this.sql`delete from core.note_edges where notebook_id = ${notebookId}`;
    await this.sql`delete from core.note_comments where notebook_id = ${notebookId}`;
    await this.sql`delete from core.note_suggestions where notebook_id = ${notebookId}`;
    await this.sql`delete from core.note_settings where notebook_id = ${notebookId}`;
  }

  async replaceEdges(noteId: string, notebookId: string, edges: EdgeIn[]) {
    await this.sql.begin(async (t) => {
      await t`delete from core.note_edges where from_note_id = ${noteId}`;
      for (const e of edges)
        await t`
          insert into core.note_edges (from_note_id, notebook_id, kind, to_id, text, excerpt)
          values (${noteId}, ${notebookId}, ${e.kind}, ${e.to_id}, ${e.text}, ${e.excerpt})`;
    });
  }

  async outgoing(noteId: string) {
    return (
      await this.sql<EdgeDb[]>`select * from core.note_edges where from_note_id = ${noteId} order by id`
    ).map(edgeOf);
  }

  async incoming(noteId: string) {
    return (
      await this.sql<EdgeDb[]>`
        select * from core.note_edges where to_id = ${noteId} and from_note_id <> ${noteId} order by id`
    ).map(edgeOf);
  }

  async resolveTitle(notebookId: string, title: string, noteId: string) {
    await this.sql`
      update core.note_edges set to_id = ${noteId}
      where kind = 'note' and to_id is null and notebook_id = ${notebookId} and lower(text) = ${title.toLowerCase()}`;
  }

  async addComment(c: NoteComment, notebookId: string) {
    await this.sql`
      insert into core.note_comments (id, note_id, notebook_id, author, body, anchor, state, created_at)
      values (${c.id}, ${c.note_id}, ${notebookId}, ${this.sql.json(c.author as never)}, ${c.body}, ${c.anchor},
        ${c.state}, ${c.created_at})`;
  }

  async comments(noteId: string, state?: 'open' | 'resolved') {
    const rows = await this.sql<CommentDb[]>`
      select * from core.note_comments
      where note_id = ${noteId} and (${state ?? null}::text is null or state = ${state ?? null})
      order by created_at, id`;
    return rows.map(commentOf);
  }

  async resolveComment(id: string, noteId: string) {
    const [r] = await this.sql<CommentDb[]>`
      update core.note_comments set state = 'resolved', resolved_at = now()
      where id = ${id} and note_id = ${noteId} returning *`;
    return r ? commentOf(r) : undefined;
  }

  async addSuggestion(s: NoteSuggestion, notebookId: string) {
    await this.sql`
      insert into core.note_suggestions
        (id, note_id, notebook_id, author, find, replace, reason, base_revision, state, created_at, base_version, field)
      values (${s.id}, ${s.note_id}, ${notebookId}, ${this.sql.json(s.author as never)}, ${s.find}, ${s.replace},
        ${s.reason}, ${s.base_revision}, ${s.state}, ${s.created_at}, ${s.base_version}, ${s.field})`;
  }

  async suggestions(noteId: string, state?: NoteSuggestion['state']) {
    const rows = await this.sql<SuggestionDb[]>`
      select * from core.note_suggestions
      where note_id = ${noteId} and (${state ?? null}::text is null or state = ${state ?? null})
      order by created_at, id`;
    return rows.map(suggestionOf);
  }

  async getSuggestion(id: string) {
    const [r] = await this.sql<SuggestionDb[]>`select * from core.note_suggestions where id = ${id}`;
    return r ? suggestionOf(r) : undefined;
  }

  async decideSuggestion(id: string, state: 'accepted' | 'dismissed') {
    const [r] = await this.sql<SuggestionDb[]>`
      update core.note_suggestions set state = ${state}, decided_at = now()
      where id = ${id} and state = 'pending' returning *`;
    return r ? suggestionOf(r) : undefined;
  }

  /* ---- NK2a: reviewing an agent's changes ------------------------------------------------------------ */

  async inbox(notebookId: string) {
    const rows = await this.sql<{ note_id: string }[]>`
      select note_id from core.note_files where notebook_id = ${notebookId} and inbox order by indexed_at desc, note_id`;
    return rows.map((r) => r.note_id);
  }

  async agentEdits(notebookId: string): Promise<NoteAgentEdits> {
    const [r] = await this.sql<{ agent_edits: NoteAgentEdits }[]>`
      select agent_edits from core.note_settings where notebook_id = ${notebookId}`;
    return r?.agent_edits ?? 'suggest';
  }

  async setAgentEdits(notebookId: string, mode: NoteAgentEdits) {
    await this.sql`
      insert into core.note_settings (notebook_id, agent_edits) values (${notebookId}, ${mode})
      on conflict (notebook_id) do update set agent_edits = excluded.agent_edits, updated_at = now()`;
  }

  async noteContext(notebookId: string): Promise<NoteContext> {
    const [r] = await this.sql<{ context: NoteContext }[]>`
      select context from core.note_settings where notebook_id = ${notebookId}`;
    return r?.context ?? 'own';
  }

  async setNoteContext(notebookId: string, level: NoteContext) {
    await this.sql`
      insert into core.note_settings (notebook_id, context) values (${notebookId}, ${level})
      on conflict (notebook_id) do update set context = excluded.context, updated_at = now()`;
  }

  async suggestionsByRun(runId: string, state?: NoteSuggestion['state']) {
    const rows = await this.sql<SuggestionDb[]>`
      select * from core.note_suggestions
      where author ->> 'run_id' = ${runId} and (${state ?? null}::text is null or state = ${state ?? null})
      order by created_at, id`;
    return rows.map(suggestionOf);
  }

  async commentsByRun(runId: string) {
    const rows = await this.sql<CommentDb[]>`
      select * from core.note_comments where run_id = ${runId} or author ->> 'run_id' = ${runId}
      order by created_at, id`;
    return rows.map(commentOf);
  }

  async markCommentsSent(noteId: string, ids: string[], runId: string) {
    if (!ids.length) return [];
    const rows = await this.sql<CommentDb[]>`
      update core.note_comments set run_id = ${runId}, sent_at = now()
      where note_id = ${noteId} and id = any(${ids}) and state = 'open' and sent_at is null returning *`;
    return rows.map(commentOf);
  }

  async search(q: SearchQuery): Promise<NoteSearchHit[]> {
    const terms = queryTerms(q.query);
    if (!terms.length || !q.notebookIds.length) return [];
    // Every word must appear (and a word may be the start of a longer one), as people type.
    const tsq = terms.map((t) => `${t.replace(/[^\p{L}\p{N}_]/gu, '')}:*`).join(' & ');
    const rows = await this.sql<
      { id: string; notebook_id: string; title: string; content_md: string; score: number }[]
    >`
      select n.id, n.notebook_id, n.title, n.content_md,
        ts_rank_cd(setweight(to_tsvector('simple', n.title), 'A') || setweight(to_tsvector('simple', n.content_md), 'B'),
          to_tsquery('simple', ${tsq})) as score
      from core.notes n
      where n.deleted_at is null and n.notebook_id = any(${q.notebookIds})
        and to_tsvector('simple', n.title || ' ' || n.content_md) @@ to_tsquery('simple', ${tsq})
      order by score desc, n.updated_at desc
      limit ${q.limit}`;
    return rows.map((r) => ({
      note_id: r.id,
      notebook_id: r.notebook_id,
      title: r.title,
      snippet: snippetOf(r.content_md || r.title, terms),
      score: Math.round(Number(r.score) * 1000) / 1000,
    }));
  }

  async storage() {
    const [r] = await this.sql<{ mode: 'rows' | 'files'; moved_at: Date }[]>`
      select mode, moved_at from core.notes_storage where singleton`;
    return r ? { mode: r.mode, moved_at: r.moved_at.toISOString() } : null;
  }

  async setStorage(mode: 'rows' | 'files') {
    await this.sql`
      insert into core.notes_storage (singleton, mode) values (true, ${mode})
      on conflict (singleton) do update set mode = excluded.mode, moved_at = now()`;
  }
}
