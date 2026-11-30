/**
 * ------------------------------------------------------------------
 *  Title    |  The notes module: the only writer of note files
 *  Ref      |  NK1a · DESIGN.md Notes
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A note is a markdown file in git. Every write to one
 *           |  goes through here, and each is one commit that names
 *           |  who made it. The database keeps the rows the list and
 *           |  the editor read, and an index over the files; both can
 *           |  be rebuilt from the files.
 *  How      |  create, patch, remove, restore, purge and move change
 *           |  the row first (its compare-and-set is the revision
 *           |  check, NB3) and then the file; a file that git refuses
 *           |  puts the row back. Before any change, the file is read
 *           |  and compared with what was last written: a file edited
 *           |  by another program is brought into the row and committed
 *           |  as "Changed outside NVX Ancile" first, so nothing is
 *           |  overwritten. A note with no file yet (one that was a
 *           |  row before the move) gets its file the first time it
 *           |  is touched; migrate() does that for every note at once.
 *  Note     |  Reads and the briefing are notes/reads.ts. Comments and
 *           |  suggestions are notes/conversation.ts. History keeps a
 *           |  deleted note's text until the notes folder is compacted
 *           |  (TODO(phase-3): compact on Delete now).
 * ------------------------------------------------------------------
 */

import type { NoteActor } from '@nvx/contracts';
import { ulid } from 'ulid';
import { staleRevision } from '../notebooks/note-edit';
import type { NotebookRepo, NotePatch, NoteRecord } from '../notebooks/repo';
import { logFor } from '../obs/logger';
import { notesFolderFailed } from './errors';
import { type NoteFront, parseNoteFile, renderNoteFile } from './format';
import { actorOf, type CommitInfo, type NotesGit, sha256 } from './git';
import { excerptAround, extractLinks } from './links';
import { folderName, idFromFileName, noteFileName } from './names';
import type { EdgeIn, FileRow, NoteIndex } from './store';

const log = logFor('notes');

export const PERSON: NoteActor = { kind: 'person' };
const SYSTEM = (why: 'migration' | 'outside' | 'restore'): NoteActor => ({ kind: 'system', why });

export interface NotesDeps {
  git: NotesGit;
  index: NoteIndex;
  /** The rows the list and the editor read (core.notes). */
  rows: NotebookRepo;
  workspaceId: string;
  isPrivate(notebookId: string): Promise<boolean>;
  newId?: (prefix: string) => string;
  /**
   * NK2b: a note was made or changed (by you, an agent, or a program outside), after its commit. The automations'
   * "a note in this notebook changed" event listens here. Never throws into the write; the move to files is not told.
   */
  onChanged?: (e: { note_id: string; notebook_id: string; actor: NoteActor }) => void;
}

export interface CreateNote {
  id?: string;
  notebook_id: string;
  title: string;
  content_md: string;
  kind?: 'human' | 'ai';
  from_message_id?: string | null;
  tags?: string[];
  /** In the notebook's Inbox until you file or keep it. An agent's notes default to it (NK2a). */
  inbox?: boolean;
}

export interface PatchOptions {
  op?: 'edit' | 'append' | 'accept' | 'rollback' | 'undo';
  /** The note's last commit the writer read; a note that has moved on is refused like a stale revision. */
  base_version?: string;
  summary?: string;
}

export interface Synced {
  row: NoteRecord | undefined;
  file: FileRow | undefined;
  /** This read found the file changed by another program. */
  changed: boolean;
}

export class NotesService {
  private mode: 'rows' | 'files' | null | undefined;

  constructor(readonly deps: NotesDeps) {}

  private get rows() {
    return this.deps.rows;
  }
  private get git() {
    return this.deps.git;
  }
  private get index() {
    return this.deps.index;
  }
  private newId = (prefix: string) => this.deps.newId?.(prefix) ?? `${prefix}_${ulid()}`;

  /** One change at a time: the notes folder is one git repository. */
  lock<T>(fn: () => Promise<T>): Promise<T> {
    return this.git.serial(fn);
  }

  /** Are notes kept as files now? (`rows`: the move has not happened, or was reversed.) */
  async filesMode(): Promise<boolean> {
    if (this.mode === undefined) this.mode = (await this.index.storage())?.mode ?? null;
    return this.mode !== 'rows';
  }

  /* ---- Paths and files ------------------------------------------------- */

  private async pathFor(row: NoteRecord): Promise<string> {
    const nb = await this.rows.get(row.notebook_id);
    return `${folderName(nb?.slug ?? '', row.notebook_id)}/${noteFileName(row.title, row.id)}`;
  }

  private frontOf(row: NoteRecord, prev?: NoteFront, tags?: string[], inbox?: boolean): NoteFront {
    // The file is named `title--id.md`, so Obsidian finds `[[Title]]` through an alias; the person's own aliases stay.
    const own = Array.isArray(prev?.extra.aliases) ? (prev.extra.aliases as unknown[]) : [];
    const aliases = [
      row.title,
      ...own.filter((a): a is string => typeof a === 'string' && a !== prev?.title && a !== row.title),
    ];
    return {
      id: row.id,
      title: row.title,
      tags: tags ?? prev?.tags ?? [],
      created: prev?.created ?? row.created_at,
      updated: row.updated_at,
      kind: row.kind,
      pinned: row.pinned,
      from_message: row.from_message_id,
      inbox: inbox ?? prev?.inbox ?? false,
      extra: { ...(prev?.extra ?? {}), aliases },
    };
  }

  /** Where a file went when someone moved or renamed it: found by the id in its name. */
  private async locate(id: string): Promise<string | null> {
    return (await this.git.files()).find((f) => idFromFileName(f.split('/').pop() ?? '') === id) ?? null;
  }

  /** Tell the listener a note changed. A fault in it never reaches the write, and the move to files is not a change. */
  private changed(row: NoteRecord, actor: NoteActor): void {
    if (actor.kind === 'system' && actor.why === 'migration') return;
    try {
      this.deps.onChanged?.({ note_id: row.id, notebook_id: row.notebook_id, actor });
    } catch (err) {
      log.warn({ err }, 'a note change could not be told to the listener');
    }
  }

  /** Write a note's file (it had none, or is being brought back) and index it. Inside the lock. */
  private async writeFresh(
    row: NoteRecord,
    actor: NoteActor,
    op: string,
    prev?: NoteFront,
    tags?: string[],
    inbox?: boolean,
  ): Promise<FileRow> {
    const path = await this.pathFor(row);
    const text = renderNoteFile(this.frontOf(row, prev, tags, inbox), row.content_md);
    const commit = await this.git.apply(
      { write: [{ path, text }] },
      { op, subject: row.title, actor, notes: [row.id] },
    );
    const file = await this.indexed(row, path, text, commit, tags ?? prev?.tags ?? []);
    this.changed(row, actor);
    return file;
  }

  /** Record what a file holds in the index (its hash and commit) and write its links. Inside the lock. */
  async indexed(
    row: NoteRecord,
    path: string,
    text: string,
    commit: string,
    tags: string[],
  ): Promise<FileRow> {
    const f: FileRow = {
      note_id: row.id,
      notebook_id: row.notebook_id,
      path,
      hash: sha256(text),
      commit,
      tags,
      inbox: parseNoteFile(text).front.inbox,
    };
    await this.index.putFile(f);
    await this.indexLinks(row);
    return f;
  }

  /** The one place links are written: every link of a note, from its text, to the edge table. */
  private async indexLinks(row: NoteRecord): Promise<void> {
    const siblings = await this.rows.notes(row.notebook_id);
    const edges: EdgeIn[] = extractLinks(row.content_md).map((l) => {
      const hit =
        l.kind === 'note' && l.id === null
          ? siblings.find((s) => s.id !== row.id && s.title.trim().toLowerCase() === l.text.toLowerCase())
          : undefined;
      return {
        kind: l.kind,
        to_id: l.id ?? hit?.id ?? null,
        text: l.text,
        excerpt: excerptAround(row.content_md, l.text),
      };
    });
    await this.index.replaceEdges(row.id, row.notebook_id, edges);
    await this.index.resolveTitle(row.notebook_id, row.title, row.id);
  }

  /* ---- Noticing a change made outside ---------------------------------- */

  /**
   * Bring the row and the index up to date with the file as it is now. A note with no file gets one; a file
   * changed by another program is committed as such and imported; a file deleted by another program deletes
   * the note (it stays in Recently deleted). Inside the lock.
   */
  async syncInner(id: string): Promise<Synced> {
    const row = await this.rows.getNote(id);
    if (!row) return { row: undefined, file: await this.index.file(id), changed: false };
    let f = await this.index.file(id);
    if (!f) return { row, file: await this.writeFresh(row, SYSTEM('migration'), 'migrate'), changed: false };
    let text = await this.git.read(f.path);
    let from: string | undefined;
    if (text === null) {
      const moved = await this.locate(id);
      if (moved) {
        from = f.path;
        f = { ...f, path: moved };
        text = await this.git.read(moved);
      }
    }
    if (text === null) {
      await this.rows.removeNote(id);
      const commit = await this.git.mark({
        op: 'outside',
        subject: `${row.title} was deleted outside NVX Ancile`,
        actor: SYSTEM('outside'),
        notes: [id],
      });
      await this.index.putFile({ ...f, commit });
      return { row: undefined, file: f, changed: true };
    }
    if (!from && sha256(text) === f.hash) {
      // The notebook changed under the file (a merge, or its undo): the file follows its notebook's folder.
      const want = await this.pathFor(row);
      const folder = (p: string) => p.slice(0, p.lastIndexOf('/'));
      if (folder(want) !== folder(f.path)) {
        const commit = await this.git.apply(
          { rename: [{ from: f.path, to: want }] },
          { op: 'move', subject: row.title, actor: SYSTEM('migration'), notes: [id] },
        );
        return { row, file: await this.indexed(row, want, text, commit, f.tags), changed: false };
      }
      // The file is as we last wrote it, but the row has moved on (a crash between the two writes): the row is
      // the newer word, so the file is brought up to it. Nothing is lost: the older text is in history.
      const seen = parseNoteFile(text);
      if (
        seen.body !== row.content_md ||
        (seen.front.title ?? '') !== row.title ||
        seen.front.pinned !== row.pinned
      ) {
        const body = renderNoteFile(this.frontOf(row, seen.front), row.content_md);
        const commit = await this.git.apply(
          { write: [{ path: f.path, text: body }] },
          { op: 'repair', subject: row.title, actor: SYSTEM('migration'), notes: [id] },
        );
        log.warn({ note: id }, 'a note file was behind its row and was brought up to date');
        return { row, file: await this.indexed(row, f.path, body, commit, seen.front.tags), changed: false };
      }
      const last = await this.git.lastCommit(f.path);
      if (last && last !== f.commit) await this.index.putFile({ ...f, commit: last });
      return { row, file: { ...f, ...(last && { commit: last }) }, changed: false };
    }
    return this.importOutside(row, f, text, from);
  }

  /** `from`: where the file was before another program moved or renamed it. */
  private async importOutside(row: NoteRecord, f: FileRow, text: string, from?: string): Promise<Synced> {
    const parsed = parseNoteFile(text);
    const title = parsed.front.title ?? row.title;
    let saved = row;
    if (title !== row.title || parsed.body !== row.content_md || parsed.front.pinned !== row.pinned)
      saved =
        (await this.rows.patchNote(row.id, {
          title,
          content_md: parsed.body,
          pinned: parsed.front.pinned,
          base_revision: row.revision,
        })) ?? row;
    const info: CommitInfo = {
      op: 'outside',
      subject: `${title} was changed outside NVX Ancile`,
      actor: SYSTEM('outside'),
      notes: [row.id],
    };
    // The other program may have committed already (nothing left to stage): then a marker records that we noticed.
    const commit =
      from || (await this.git.dirty(f.path))
        ? await this.git.apply({ write: [{ path: f.path, text }], ...(from && { remove: [from] }) }, info)
        : await this.git.mark(info);
    const file = await this.indexed(saved, f.path, text, commit, parsed.front.tags);
    this.changed(saved, SYSTEM('outside'));
    log.info({ note: row.id }, 'a note changed outside NVX Ancile was brought up to date');
    return { row: saved, file, changed: true };
  }

  /** syncInner, with the lock. */
  sync(id: string): Promise<Synced> {
    return this.lock(() => this.syncInner(id));
  }

  /* ---- Writes ---------------------------------------------------------- */

  create(n: CreateNote, actor: NoteActor = PERSON): Promise<NoteRecord> {
    return this.lock(async () => {
      const id = n.id ?? this.newId('not');
      const row = await this.rows.createNote({
        id,
        notebook_id: n.notebook_id,
        kind: n.kind ?? 'human',
        title: n.title,
        content_md: n.content_md,
        from_message_id: n.from_message_id ?? null,
      });
      try {
        await this.writeFresh(row, actor, 'create', undefined, n.tags, n.inbox ?? actor.kind === 'agent');
      } catch (err) {
        await this.rows.removeNote(id);
        await this.rows.purgeNotes([id]);
        throw notesFolderFailed(err);
      }
      return row;
    });
  }

  /**
   * Change a note. The words are written from the revision the writer read (NB3), or from the file's last
   * commit (`base_version`); from an older one the write is refused with the note as it is, and nothing changes.
   */
  patch(
    id: string,
    p: NotePatch,
    actor: NoteActor = PERSON,
    opts: PatchOptions = {},
  ): Promise<NoteRecord | undefined> {
    return this.lock(async () => {
      const r = await this.syncInner(id);
      if (!r.row || !r.file) return undefined;
      const words = p.title !== undefined || p.content_md !== undefined;
      if (words && opts.base_version && !r.file.commit.startsWith(opts.base_version))
        throw staleRevision(r.row, p.base_revision ?? 0);
      return this.patchNow(r.row, r.file, p, actor, opts);
    });
  }

  /** You looked at a note in the Inbox and are keeping it where it is: it leaves the Inbox. One commit, as you. */
  keep(id: string): Promise<NoteRecord | undefined> {
    return this.lock(async () => {
      const r = await this.syncInner(id);
      if (!r.row || !r.file) return undefined;
      if (!r.file.inbox) return r.row;
      const prev = parseNoteFile((await this.git.read(r.file.path)) ?? '').front;
      const text = renderNoteFile(this.frontOf(r.row, prev, undefined, false), r.row.content_md);
      const commit = await this.git.apply(
        { write: [{ path: r.file.path, text }] },
        { op: 'keep', subject: r.row.title, actor: PERSON, notes: [id] },
      );
      await this.indexed(r.row, r.file.path, text, commit, prev.tags);
      return r.row;
    });
  }

  /**
   * Has only an agent (or Core itself) written this note? A note in the Inbox that nobody else has touched is still
   * the agent's own work, so the agent that made it can go on writing it; once you have written in it, it is yours.
   */
  async agentOwned(id: string): Promise<boolean> {
    const f = await this.index.file(id);
    if (!f?.inbox) return false;
    const history = await this.git.history(id, 100);
    return history.length > 0 && history.every((c) => actorOf(c.trailers).kind !== 'person');
  }

  /** Add text at the end. Never overwrites: it builds on the note as it is now. */
  append(id: string, text: string, actor: NoteActor = PERSON): Promise<NoteRecord | undefined> {
    return this.lock(async () => {
      const r = await this.syncInner(id);
      if (!r.row || !r.file) return undefined;
      const cur = r.row;
      const sep = cur.content_md === '' || cur.content_md.endsWith('\n') ? '' : '\n';
      const next = { content_md: `${cur.content_md}${sep}${text}`, base_revision: cur.revision };
      return this.patchNow(cur, r.file, next, actor, { op: 'append', summary: cur.title });
    });
  }

  /** The row first (its compare-and-set is the check), then the file; a file git refuses puts the row back. */
  private async patchNow(
    prev: NoteRecord,
    file: FileRow,
    p: NotePatch,
    actor: NoteActor,
    opts: PatchOptions,
  ): Promise<NoteRecord | undefined> {
    const saved = await this.rows.patchNote(prev.id, p);
    if (!saved) return undefined;
    if (saved.title === prev.title && saved.content_md === prev.content_md && saved.pinned === prev.pinned)
      return saved;
    const front = parseNoteFile((await this.git.read(file.path)) ?? '').front;
    const path = await this.pathFor(saved);
    const text = renderNoteFile(this.frontOf(saved, front), saved.content_md);
    try {
      const commit = await this.git.apply(
        { ...(path !== file.path && { rename: [{ from: file.path, to: path }] }), write: [{ path, text }] },
        { op: opts.op ?? 'edit', subject: opts.summary ?? saved.title, actor, notes: [prev.id] },
      );
      await this.indexed(saved, path, text, commit, front.tags);
      this.changed(saved, actor);
    } catch (err) {
      await this.rows
        .patchNote(prev.id, {
          title: prev.title,
          content_md: prev.content_md,
          pinned: prev.pinned,
          base_revision: saved.revision,
        })
        .catch(() => undefined);
      throw notesFolderFailed(err);
    }
    return saved;
  }

  /** The words a note had at a version (a commit), or just before it; null when that is not in its history. */
  async versionOf(
    id: string,
    version: string,
    before = false,
  ): Promise<{ title: string | null; body: string } | null> {
    const at = await this.git.noteAt(version, id, before);
    if (!at) return null;
    const parsed = parseNoteFile(at.text);
    return { title: parsed.front.title, body: parsed.body };
  }

  /** Delete a note: it leaves the folder, and its text stays in history and in Recently deleted. */
  remove(id: string, actor: NoteActor = PERSON): Promise<boolean> {
    return this.lock(async () => {
      const r = await this.syncInner(id);
      if (!r.row || !r.file) return false;
      const gone = await this.rows.removeNote(id);
      if (!gone) return false;
      try {
        await this.git.apply(
          { remove: [r.file.path] },
          { op: 'delete', subject: r.row.title, actor, notes: [id] },
        );
      } catch (err) {
        await this.rows.restoreNote(id).catch(() => undefined);
        throw notesFolderFailed(err);
      }
      return true;
    });
  }

  /** Bring a note back from Recently deleted: its file returns with what it held (tags and extras too). */
  restore(id: string): Promise<NoteRecord | undefined> {
    return this.lock(async () => {
      const row = await this.rows.restoreNote(id);
      if (!row) return undefined;
      const last = await this.git.lastText(id);
      try {
        await this.writeFresh(
          row,
          SYSTEM('restore'),
          'restore',
          last ? parseNoteFile(last.text).front : undefined,
        );
      } catch (err) {
        await this.rows.removeNote(id).catch(() => undefined);
        throw notesFolderFailed(err);
      }
      return row;
    });
  }

  /** Remove notes for good from Recently deleted. Their history stays until the folder is compacted. */
  purge(ids: string[]): Promise<number> {
    return this.lock(async () => {
      const n = await this.rows.purgeNotes(ids);
      for (const id of ids) await this.index.dropNote(id);
      return n;
    });
  }

  /** Put a note in another notebook: its file moves to that notebook's folder. */
  move(id: string, toNotebookId: string, actor: NoteActor = PERSON): Promise<NoteRecord | undefined> {
    return this.lock(async () => {
      const r = await this.syncInner(id);
      if (!r.row || !r.file) return undefined;
      const moved = await this.rows.moveNote(id, toNotebookId);
      if (!moved) return undefined;
      const path = await this.pathFor(moved);
      const text =
        (await this.git.read(r.file.path)) ?? renderNoteFile(this.frontOf(moved), moved.content_md);
      try {
        const commit = await this.git.apply(
          { rename: [{ from: r.file.path, to: path }], write: [{ path, text }] },
          { op: 'move', subject: moved.title, actor, notes: [id] },
        );
        await this.index.moveNote(id, toNotebookId);
        await this.indexed(moved, path, text, commit, r.file.tags);
      } catch (err) {
        await this.rows.moveNote(id, r.row.notebook_id).catch(() => undefined);
        throw notesFolderFailed(err);
      }
      return moved;
    });
  }

  /**
   * Write the files of notes that have none, in one commit (the move to files, one notebook at a time).
   * Returns how many were written. Inside the lock.
   */
  async adoptMany(
    rows: NoteRecord[],
    subject: string,
    actor: NoteActor = SYSTEM('migration'),
  ): Promise<number> {
    const todo: { row: NoteRecord; path: string; text: string }[] = [];
    for (const row of rows) {
      if (await this.index.file(row.id)) continue;
      todo.push({
        row,
        path: await this.pathFor(row),
        text: renderNoteFile(this.frontOf(row), row.content_md),
      });
    }
    if (!todo.length) return 0;
    const commit = await this.git.apply(
      { write: todo.map(({ path, text }) => ({ path, text })) },
      { op: 'migrate', subject, actor, notes: todo.map((t) => t.row.id) },
    );
    for (const t of todo) await this.indexed(t.row, t.path, t.text, commit, []);
    return todo.length;
  }

  /** Remember which way the notes are kept, so a restart does not move them again. */
  async setMode(mode: 'rows' | 'files'): Promise<void> {
    await this.index.setStorage(mode);
    this.mode = mode;
  }

  /** The files of a notebook's notes, named before the notebook is purged (its rows go with the purge). */
  async filesOfNotebook(notebookId: string): Promise<FileRow[]> {
    return (await this.index.files()).filter((f) => f.notebook_id === notebookId);
  }

  /** A notebook was purged: its notes' files and everything the index holds about them go. */
  removeFiles(notebookId: string, files: FileRow[]): Promise<void> {
    return this.lock(async () => {
      if (files.length)
        await this.git.apply(
          { remove: files.map((f) => f.path) },
          {
            op: 'delete',
            subject: `a purged notebook (${files.length} notes)`,
            actor: PERSON,
            notes: files.map((f) => f.note_id),
          },
        );
      await this.index.dropNotebook(notebookId);
    });
  }
}
