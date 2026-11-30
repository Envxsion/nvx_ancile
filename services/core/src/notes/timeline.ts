/**
 * ------------------------------------------------------------------
 *  Title    |  A note's timeline: restore, undo and what a run did
 *  Ref      |  NK2a · DESIGN.md Notes (the timeline)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A note's history is its git history. This is what you
 *           |  can do with it: read the note as it was at any point,
 *           |  put it back to that point, take back one change (an
 *           |  agent's, usually) and see everything a run did across
 *           |  your notes.
 *  How      |  Every action is a new commit made by you: restore
 *           |  writes the old words back as a change, never a
 *           |  rewrite, so the history only grows and a restore can
 *           |  itself be restored. Undo takes back one commit's
 *           |  change by a three-way merge (the change's own result
 *           |  as the base, the note as it is now, and what the note
 *           |  was before the change): changes made after it that do
 *           |  not touch the same lines stay; if they do, nothing is
 *           |  written and you are told to restore instead. A run's
 *           |  activity is found from its `Ancile-Run` trailer and
 *           |  from the suggestions and comments that name it.
 *  Note     |  The titles are read live, so a renamed note shows its
 *           |  name now. Nothing here sends anything to a model.
 * ------------------------------------------------------------------
 */

import {
  conflictsOf,
  mergeLines,
  mergeTitle,
  type NoteRunActivity,
  type NoteVersionText,
  resolveHunks,
} from '@nvx/contracts';
import type { NoteRecord } from '../notebooks/repo';
import { undoConflict, versionGone } from './errors';
import type { NotesReads, Viewer } from './reads';
import { type NotesService, PERSON } from './service';

export class NoteTimeline {
  constructor(
    private readonly svc: NotesService,
    private readonly reads: NotesReads,
  ) {}

  /** The note as it was at a version, for a preview before you restore it. */
  async version(id: string, version: string, viewer: Viewer): Promise<NoteVersionText> {
    await this.reads.note(id, viewer);
    const at = await this.svc.versionOf(id, version);
    if (!at) throw versionGone();
    return { version, title: at.title, text: at.body };
  }

  /** Put the note back as it was at a version: one new commit, as you. */
  async restore(id: string, version: string, viewer: Viewer): Promise<NoteRecord> {
    const { row } = await this.reads.note(id, viewer);
    const at = await this.svc.versionOf(id, version);
    if (!at) throw versionGone();
    const title = at.title?.trim() ? at.title : row.title;
    if (title === row.title && at.body === row.content_md) return row;
    const saved = await this.svc.patch(
      id,
      { title, content_md: at.body, base_revision: row.revision },
      PERSON,
      { op: 'rollback', summary: `${title} (back to an earlier version)` },
    );
    return saved ?? row;
  }

  /**
   * Take back one change. The words it changed go back, and later changes stay where their lines do not overlap
   * with it; where they do, nothing is written.
   */
  async undo(id: string, version: string, viewer: Viewer): Promise<NoteRecord> {
    const { row } = await this.reads.note(id, viewer);
    const after = await this.svc.versionOf(id, version);
    const before = await this.svc.versionOf(id, version, true);
    if (!after || !before) throw versionGone();
    const hunks = mergeLines(after.body, row.content_md, before.body);
    if (conflictsOf(hunks).length) throw undoConflict();
    const title = mergeTitle(after.title, row.title, before.title ?? row.title);
    if (title.conflict) throw undoConflict();
    const content = resolveHunks(hunks);
    if (content === row.content_md && title.title === row.title) return row;
    const saved = await this.svc.patch(
      id,
      { title: title.title, content_md: content, base_revision: row.revision },
      PERSON,
      { op: 'undo', summary: `${row.title} (took back a change)` },
    );
    return saved ?? row;
  }

  /** Everything one run did to notes: the changes it made, what it suggested and what it commented. */
  async activity(runId: string): Promise<NoteRunActivity> {
    const titleOf = async (noteId: string) => (await this.svc.deps.rows.getNote(noteId))?.title ?? null;
    const changes: NoteRunActivity['changes'] = [];
    for (const c of await this.svc.deps.git.byRun(runId)) {
      const entry = this.reads.entry(c);
      for (const noteId of c.trailers['Ancile-Note'] ?? []) {
        const row = await this.svc.deps.rows.getNote(noteId);
        changes.push({
          note_id: noteId,
          notebook_id: row?.notebook_id ?? null,
          title: row?.title ?? null,
          version: c.sha,
          at: c.at,
          op: entry.op,
          summary: entry.summary,
        });
      }
    }
    const index = this.svc.deps.index;
    const suggestions: NoteRunActivity['suggestions'] = [];
    for (const s of await index.suggestionsByRun(runId))
      suggestions.push({ ...s, title: await titleOf(s.note_id) });
    const comments: NoteRunActivity['comments'] = [];
    for (const c of await index.commentsByRun(runId))
      comments.push({ ...c, title: await titleOf(c.note_id) });
    return { run_id: runId, changes, suggestions, comments };
  }
}
