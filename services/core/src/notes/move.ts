/**
 * ------------------------------------------------------------------
 *  Title    |  Moving notes to files, back again, and rebuilding the index
 *  Ref      |  NK1a (move across: with their ids, once, reversibly)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Notes used to be rows. migrate() gives each its file
 *           |  (same id, front matter from the row) in one commit per
 *           |  notebook and records that it is done, so it runs once.
 *           |  moveBack() undoes it: it reads every file once more (a
 *           |  note edited by hand since is kept), takes the files out
 *           |  of the folder in one commit, and tells the notes module
 *           |  to use the rows again. rebuild() makes the rows and the
 *           |  index from the files alone, for a database that was
 *           |  lost.
 *  How      |  The rows are never deleted by the move: they are what
 *           |  the list and the editor read, and the old copy until
 *           |  the person removes it. Git history keeps every file the
 *           |  move took out, so moving forward again loses nothing.
 *  Note     |  A restart resumes a move that stopped half way: notes
 *           |  that already have a file are skipped. A person who
 *           |  moved back is not moved forward again by a restart.
 * ------------------------------------------------------------------
 */

import type { NotesStorage } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import { parseNoteFile } from './format';
import { folderName, idFromFileName } from './names';
import type { NotesService } from './service';

const log = logFor('notes');

export interface MoveResult {
  moved: number;
  notebooks: number;
}

export class NotesMove {
  constructor(private readonly svc: NotesService) {}

  private get d() {
    return this.svc.deps;
  }

  /** Give every note that has none a file. Safe to run again. */
  async migrate(): Promise<MoveResult> {
    let moved = 0;
    const books = await this.d.rows.list(this.d.workspaceId);
    for (const nb of books) {
      const rows = await this.d.rows.notes(nb.id);
      moved += await this.svc.lock(() =>
        this.svc.adoptMany(
          rows,
          `Move ${rows.length} ${rows.length === 1 ? 'note' : 'notes'} of ${nb.title} to files`,
        ),
      );
    }
    await this.svc.setMode('files');
    log.info({ moved, notebooks: books.length }, 'notes moved to files');
    return { moved, notebooks: books.length };
  }

  /** Start-up: move once (never when the person moved them back), and give any stray row its file. */
  async ensure(): Promise<void> {
    const state = await this.d.index.storage();
    if (state?.mode === 'rows') return;
    await this.migrate();
  }

  /** Back to rows. Each file is read once more first, so an edit made by hand since is kept in the row. */
  async moveBack(): Promise<{ moved: number }> {
    const files = await this.d.index.files();
    for (const f of files) await this.svc.sync(f.note_id);
    const left = await this.d.index.files();
    await this.svc.lock(async () => {
      if (left.length)
        await this.d.git.apply(
          { remove: left.map((f) => f.path) },
          {
            op: 'migrate',
            subject: `Move ${left.length} notes back to the database`,
            actor: { kind: 'system', why: 'migration' },
            notes: left.map((f) => f.note_id),
          },
        );
      await this.d.index.dropFiles();
    });
    await this.svc.setMode('rows');
    return { moved: left.length };
  }

  /** Make the rows and the index from the files alone. Notes whose notebook is not known are left alone. */
  async rebuild(): Promise<{ indexed: number; created: number; skipped: number }> {
    const out = { indexed: 0, created: 0, skipped: 0 };
    const books = await this.d.rows.list(this.d.workspaceId);
    const byFolder = new Map(books.map((b) => [folderName(b.slug, b.id), b] as const));
    await this.svc.lock(async () => {
      for (const path of await this.d.git.files()) {
        const text = (await this.d.git.read(path)) ?? '';
        const { front, body } = parseNoteFile(text);
        // TODO(phase-3): adopt a file made by another program with no id (give it one), as Obsidian users will add.
        const id = front.id ?? idFromFileName(path.split('/').pop() ?? '');
        const nb = byFolder.get(path.split('/')[0] ?? '');
        if (!id || !nb) {
          out.skipped++;
          continue;
        }
        let row = await this.d.rows.getNote(id);
        if (!row) {
          row = await this.d.rows
            .createNote({
              id,
              notebook_id: nb.id,
              kind: front.kind,
              title:
                front.title ??
                path
                  .split('/')
                  .pop()
                  ?.replace(/--not_.*$/, '') ??
                'Untitled',
              content_md: body,
              from_message_id: front.from_message,
            })
            .catch(() => undefined);
          if (!row) {
            out.skipped++;
            continue;
          }
          if (front.pinned) row = (await this.d.rows.patchNote(id, { pinned: true })) ?? row;
          out.created++;
        }
        const commit = (await this.d.git.lastCommit(path)) ?? '';
        await this.svc.indexed(row, path, text, commit, front.tags);
        out.indexed++;
      }
    });
    return out;
  }

  async storage(): Promise<NotesStorage> {
    const state = await this.d.index.storage();
    const books = await this.d.rows.list(this.d.workspaceId);
    let notes = 0;
    for (const nb of books) notes += (await this.d.rows.notes(nb.id)).length;
    return {
      mode: state?.mode ?? 'rows',
      notes,
      files: (await this.d.index.files()).length,
      moved_at: state?.moved_at ?? null,
      folder: this.d.git.root,
    };
  }
}
