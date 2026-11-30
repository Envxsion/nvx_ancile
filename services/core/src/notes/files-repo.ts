/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook repository, with notes kept as files
 *  Ref      |  NK1a · notebooks/repo.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything that reads or writes a note already goes
 *           |  through NotebookRepo: the notes routes, automations,
 *           |  the importer and exporter, the trash. This wraps the
 *           |  real repository so those calls keep working and every
 *           |  note write also lands in the notes folder, through the
 *           |  notes module, as one commit.
 *  How      |  Notebook methods pass straight through. The note
 *           |  methods go to NotesService while notes are kept as
 *           |  files, and straight through while they are not (before
 *           |  the move, or after moving back). A notebook's purge
 *           |  takes its folder with it.
 *  Note     |  getNote() brings the file and the row into step first,
 *           |  so a note changed by another program is noticed on
 *           |  the next read. The list does not (it would read every
 *           |  file); a save does, so nothing is ever written over a
 *           |  change made outside.
 * ------------------------------------------------------------------
 */

import type { NotebookRepo, NotePatch } from '../notebooks/repo';
import { actorNow } from './actor';
import type { NotesService } from './service';

export class FilesNotebookRepo implements NotebookRepo {
  constructor(
    private readonly inner: NotebookRepo,
    private readonly notesSvc: NotesService,
  ) {}

  /* ---- Notebooks: unchanged ------------------------------------------- */
  list: NotebookRepo['list'] = (w) => this.inner.list(w);
  get: NotebookRepo['get'] = (id) => this.inner.get(id);
  create: NotebookRepo['create'] = (n) => this.inner.create(n);
  patch: NotebookRepo['patch'] = (id, p) => this.inner.patch(id, p);
  setAlways: NotebookRepo['setAlways'] = (id, s, on) => this.inner.setAlways(id, s, on);
  remove: NotebookRepo['remove'] = (id, extra) => this.inner.remove(id, extra);
  listDeleted: NotebookRepo['listDeleted'] = (w) => this.inner.listDeleted(w);
  getDeleted: NotebookRepo['getDeleted'] = (id) => this.inner.getDeleted(id);
  restore: NotebookRepo['restore'] = (id, o) => this.inner.restore(id, o);
  deletedNotes: NotebookRepo['deletedNotes'] = (w) => this.inner.deletedNotes(w);
  // TODO(phase-3): notice a changed file in the list too, cheaply (compare modified times), not only on a read or a save.
  notes: NotebookRepo['notes'] = (id) => this.inner.notes(id);
  noteCounts: NotebookRepo['noteCounts'] = (w) => this.inner.noteCounts(w);

  /** Removing a notebook for good takes its notes folder with it (the files are named before the rows go). */
  purge: NotebookRepo['purge'] = async (id) => {
    const files = await this.notesSvc.filesOfNotebook(id);
    const gone = await this.inner.purge(id);
    if (gone) await this.notesSvc.removeFiles(id, files);
    return gone;
  };

  /* ---- Notes: files while notes are files ------------------------------ */
  getNote: NotebookRepo['getNote'] = async (id) =>
    (await this.notesSvc.filesMode()) ? (await this.notesSvc.sync(id)).row : this.inner.getNote(id);

  createNote: NotebookRepo['createNote'] = async (n) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.create(n, actorNow()) : this.inner.createNote(n);

  patchNote = async (id: string, p: NotePatch) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.patch(id, p, actorNow()) : this.inner.patchNote(id, p);

  removeNote: NotebookRepo['removeNote'] = async (id) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.remove(id, actorNow()) : this.inner.removeNote(id);

  restoreNote: NotebookRepo['restoreNote'] = async (id) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.restore(id) : this.inner.restoreNote(id);

  purgeNotes: NotebookRepo['purgeNotes'] = async (ids) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.purge(ids) : this.inner.purgeNotes(ids);

  moveNote: NotebookRepo['moveNote'] = async (id, nb) =>
    (await this.notesSvc.filesMode()) ? this.notesSvc.move(id, nb, actorNow()) : this.inner.moveNote(id, nb);
}
