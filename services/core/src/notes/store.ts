/**
 * ------------------------------------------------------------------
 *  Title    |  The notes index: what Postgres keeps beside the files
 *  Ref      |  NK1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The files are the notes. This is the index over them,
 *           |  and the few things that are not in a file: where each
 *           |  file is and what it held when last read (its hash and
 *           |  last commit), every link (one edge table), comments,
 *           |  suggestions, and whether the move from rows to files
 *           |  has happened. Search reads the notes' own rows
 *           |  (core.notes keeps title and text for the list and the
 *           |  editor); nothing here is the only copy of a note.
 *  How      |  NoteIndex is the interface; PgNoteIndex (pg.ts) is
 *           |  real, MemoryNoteIndex backs tests. The whole index can
 *           |  be rebuilt from the files (NotesService.rebuild).
 *  Note     |  Comments and suggestions are not committed to the notes
 *           |  repository: they are conversation about a note, not
 *           |  part of it. A suggestion never changes the note until
 *           |  it is accepted.
 * ------------------------------------------------------------------
 */

import type {
  NoteAgentEdits,
  NoteComment,
  NoteContext,
  NoteLinkKind,
  NoteSearchHit,
  NoteSuggestion,
} from '@nvx/contracts';

export interface FileRow {
  note_id: string;
  notebook_id: string;
  /** Relative to the notes folder, forward slashes. */
  path: string;
  /** Hash of the file's bytes when it was last read or written by NVX Ancile. */
  hash: string;
  /** The last commit that touched the file. */
  commit: string;
  tags: string[];
  /** In the notebook's Inbox: an agent made it and you have not filed or kept it (NK2a; also in the front matter). */
  inbox: boolean;
}

export interface EdgeRow {
  from_note_id: string;
  from_notebook_id: string;
  kind: NoteLinkKind;
  /** What it points at; null for a title that matches no note (yet). */
  to_id: string | null;
  /** What was written between the brackets. */
  text: string;
  /** A short line around the link. */
  excerpt: string;
}

export type EdgeIn = Omit<EdgeRow, 'from_note_id' | 'from_notebook_id'>;

export interface SearchQuery {
  /** Only these notebooks; the caller has already left out any the reader may not see. */
  notebookIds: string[];
  query: string;
  limit: number;
}

export interface NoteIndex {
  file(noteId: string): Promise<FileRow | undefined>;
  files(): Promise<FileRow[]>;
  putFile(row: FileRow): Promise<void>;
  /** Forget where every file is (the notes went back to the database). Links, comments and suggestions stay. */
  dropFiles(): Promise<void>;
  /** Everything the index holds about a note: its file row, links, comments and suggestions. */
  dropNote(noteId: string): Promise<void>;
  /** The note changed notebook: its rows follow. */
  moveNote(noteId: string, toNotebookId: string): Promise<void>;
  /** Everything about a notebook's notes (the notebook was purged). */
  dropNotebook(notebookId: string): Promise<void>;

  /** The one write path for links: all of a note's edges at once. */
  replaceEdges(noteId: string, notebookId: string, edges: EdgeIn[]): Promise<void>;
  outgoing(noteId: string): Promise<EdgeRow[]>;
  /** Links that point at a note, from any notebook: the caller filters by who may see them. */
  incoming(noteId: string): Promise<EdgeRow[]>;
  /** A note was given this title: `[[Title]]` links in the same notebook that matched nothing now match it. */
  resolveTitle(notebookId: string, title: string, noteId: string): Promise<void>;

  addComment(c: NoteComment, notebookId: string): Promise<void>;
  comments(noteId: string, state?: 'open' | 'resolved'): Promise<NoteComment[]>;
  resolveComment(id: string, noteId: string): Promise<NoteComment | undefined>;
  addSuggestion(s: NoteSuggestion, notebookId: string): Promise<void>;
  suggestions(noteId: string, state?: NoteSuggestion['state']): Promise<NoteSuggestion[]>;
  getSuggestion(id: string): Promise<NoteSuggestion | undefined>;
  decideSuggestion(id: string, state: 'accepted' | 'dismissed'): Promise<NoteSuggestion | undefined>;

  /* ---- NK2a: reviewing an agent's changes ------------------------------------------------------------ */

  /** The notes in a notebook's Inbox, newest file first. */
  inbox(notebookId: string): Promise<string[]>;
  /** How agents' edits to a notebook's notes arrive. Suggestions until the notebook says otherwise. */
  agentEdits(notebookId: string): Promise<NoteAgentEdits>;
  setAgentEdits(notebookId: string, mode: NoteAgentEdits): Promise<void>;
  /** NK2b: which turns may read the notebook's notes as a source. `own` until the notebook says otherwise. */
  noteContext(notebookId: string): Promise<NoteContext>;
  setNoteContext(notebookId: string, level: NoteContext): Promise<void>;
  /** Everything one run suggested, or only what is still pending. */
  suggestionsByRun(runId: string, state?: NoteSuggestion['state']): Promise<NoteSuggestion[]>;
  commentsByRun(runId: string): Promise<NoteComment[]>;
  /** Comments sent to a run: marked with it. Returns the ones that were open and are now sent. */
  markCommentsSent(noteId: string, ids: string[], runId: string): Promise<NoteComment[]>;

  /** Full-text search over the notes' title and text. */
  search(q: SearchQuery): Promise<NoteSearchHit[]>;

  storage(): Promise<{ mode: 'rows' | 'files'; moved_at: string | null } | null>;
  setStorage(mode: 'rows' | 'files'): Promise<void>;
}

/** The words of a query, lower case: what both search implementations look for. */
export const queryTerms = (q: string): string[] =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])].slice(0, 12);

/** A short piece of the text around the first of the terms. */
export function snippetOf(text: string, terms: string[], width = 160): string {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), Number.POSITIVE_INFINITY);
  const from = Number.isFinite(at) ? Math.max(0, at - 40) : 0;
  return text
    .slice(from, from + width)
    .replace(/\s+/g, ' ')
    .trim();
}

/* ---- Memory (unit tests) -------------------------------------------------- */

export interface NoteText {
  id: string;
  notebook_id: string;
  title: string;
  content_md: string;
}

export class MemoryNoteIndex implements NoteIndex {
  private readonly fileRows = new Map<string, FileRow>();
  private edgeRows: EdgeRow[] = [];
  private readonly commentRows = new Map<string, NoteComment & { notebook_id: string }>();
  private readonly suggestionRows = new Map<string, NoteSuggestion & { notebook_id: string }>();
  private mode: { mode: 'rows' | 'files'; moved_at: string | null } | null = null;

  /** `rows` answers the notes' own title and text, which search reads (core.notes in Postgres). */
  constructor(private readonly rows: () => Promise<NoteText[]> = async () => []) {}

  async file(noteId: string) {
    return this.fileRows.get(noteId);
  }
  async files() {
    return [...this.fileRows.values()];
  }
  async putFile(row: FileRow) {
    this.fileRows.set(row.note_id, { ...row });
  }
  async dropFiles() {
    this.fileRows.clear();
  }
  async dropNote(noteId: string) {
    this.fileRows.delete(noteId);
    this.edgeRows = this.edgeRows.filter((e) => e.from_note_id !== noteId);
    for (const [id, c] of this.commentRows) if (c.note_id === noteId) this.commentRows.delete(id);
    for (const [id, s] of this.suggestionRows) if (s.note_id === noteId) this.suggestionRows.delete(id);
  }
  async moveNote(noteId: string, toNotebookId: string) {
    const f = this.fileRows.get(noteId);
    if (f) f.notebook_id = toNotebookId;
    for (const e of this.edgeRows) if (e.from_note_id === noteId) e.from_notebook_id = toNotebookId;
    for (const c of this.commentRows.values()) if (c.note_id === noteId) c.notebook_id = toNotebookId;
    for (const s of this.suggestionRows.values()) if (s.note_id === noteId) s.notebook_id = toNotebookId;
  }
  async dropNotebook(notebookId: string) {
    for (const f of [...this.fileRows.values()])
      if (f.notebook_id === notebookId) await this.dropNote(f.note_id);
    this.agentEditRows.delete(notebookId);
  }

  async replaceEdges(noteId: string, notebookId: string, edges: EdgeIn[]) {
    this.edgeRows = [
      ...this.edgeRows.filter((e) => e.from_note_id !== noteId),
      ...edges.map((e) => ({ ...e, from_note_id: noteId, from_notebook_id: notebookId })),
    ];
  }
  async outgoing(noteId: string) {
    return this.edgeRows.filter((e) => e.from_note_id === noteId);
  }
  async incoming(noteId: string) {
    return this.edgeRows.filter((e) => e.to_id === noteId && e.from_note_id !== noteId);
  }
  async resolveTitle(notebookId: string, title: string, noteId: string) {
    for (const e of this.edgeRows)
      if (
        e.kind === 'note' &&
        e.to_id === null &&
        e.from_notebook_id === notebookId &&
        e.text.toLowerCase() === title.toLowerCase()
      )
        e.to_id = noteId;
  }

  async addComment(c: NoteComment, notebookId: string) {
    this.commentRows.set(c.id, { ...c, notebook_id: notebookId });
  }
  async comments(noteId: string, state?: 'open' | 'resolved') {
    return [...this.commentRows.values()]
      .filter((c) => c.note_id === noteId && (!state || c.state === state))
      .map(({ notebook_id: _n, ...c }) => c)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async resolveComment(id: string, noteId: string) {
    const c = this.commentRows.get(id);
    if (!c || c.note_id !== noteId) return undefined;
    c.state = 'resolved';
    c.resolved_at = new Date().toISOString();
    const { notebook_id: _n, ...out } = c;
    return out;
  }
  async addSuggestion(s: NoteSuggestion, notebookId: string) {
    this.suggestionRows.set(s.id, { ...s, notebook_id: notebookId });
  }
  async suggestions(noteId: string, state?: NoteSuggestion['state']) {
    return [...this.suggestionRows.values()]
      .filter((s) => s.note_id === noteId && (!state || s.state === state))
      .map(({ notebook_id: _n, ...s }) => s)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async getSuggestion(id: string) {
    const s = this.suggestionRows.get(id);
    if (!s) return undefined;
    const { notebook_id: _n, ...out } = s;
    return out;
  }
  async decideSuggestion(id: string, state: 'accepted' | 'dismissed') {
    const s = this.suggestionRows.get(id);
    if (s?.state !== 'pending') return undefined;
    s.state = state;
    s.decided_at = new Date().toISOString();
    const { notebook_id: _n, ...out } = s;
    return out;
  }

  private readonly agentEditRows = new Map<string, NoteAgentEdits>();

  async inbox(notebookId: string) {
    return [...this.fileRows.values()]
      .filter((f) => f.notebook_id === notebookId && f.inbox)
      .map((f) => f.note_id);
  }
  async agentEdits(notebookId: string) {
    return this.agentEditRows.get(notebookId) ?? 'suggest';
  }
  async setAgentEdits(notebookId: string, mode: NoteAgentEdits) {
    this.agentEditRows.set(notebookId, mode);
  }
  private readonly contextRows = new Map<string, NoteContext>();
  async noteContext(notebookId: string) {
    return this.contextRows.get(notebookId) ?? 'own';
  }
  async setNoteContext(notebookId: string, level: NoteContext) {
    this.contextRows.set(notebookId, level);
  }
  async suggestionsByRun(runId: string, state?: NoteSuggestion['state']) {
    return [...this.suggestionRows.values()]
      .filter((s) => s.author.kind === 'agent' && s.author.run_id === runId && (!state || s.state === state))
      .map(({ notebook_id: _n, ...s }) => s)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async commentsByRun(runId: string) {
    return [...this.commentRows.values()]
      .filter((c) => c.run_id === runId || (c.author.kind === 'agent' && c.author.run_id === runId))
      .map(({ notebook_id: _n, ...c }) => c)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async markCommentsSent(noteId: string, ids: string[], runId: string) {
    const out: NoteComment[] = [];
    for (const id of ids) {
      const c = this.commentRows.get(id);
      if (!c || c.note_id !== noteId || c.state !== 'open' || c.sent_at) continue;
      c.run_id = runId;
      c.sent_at = new Date().toISOString();
      const { notebook_id: _n, ...rest } = c;
      out.push(rest);
    }
    return out;
  }

  async search(q: SearchQuery) {
    const terms = queryTerms(q.query);
    if (!terms.length) return [];
    const hits: NoteSearchHit[] = [];
    for (const n of await this.rows()) {
      if (!q.notebookIds.includes(n.notebook_id)) continue;
      const title = n.title.toLowerCase();
      const body = n.content_md.toLowerCase();
      let score = 0;
      // Every word must be there, as Postgres full text does it.
      const all = terms.every((t) => title.includes(t) || body.includes(t));
      for (const t of terms) {
        if (title.includes(t)) score += 3;
        const count = body.split(t).length - 1;
        if (count > 0) score += 1 + Math.log(count);
      }
      if (all && score > 0)
        hits.push({
          note_id: n.id,
          notebook_id: n.notebook_id,
          title: n.title,
          snippet: snippetOf(n.content_md || n.title, terms),
          score: Math.round(score * 1000) / 1000,
        });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, q.limit);
  }

  async storage() {
    return this.mode;
  }
  async setStorage(mode: 'rows' | 'files') {
    this.mode = { mode, moved_at: new Date().toISOString() };
  }
}
