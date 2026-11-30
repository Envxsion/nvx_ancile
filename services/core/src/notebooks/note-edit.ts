/**
 * ------------------------------------------------------------------
 *  Title    |  Writing a note's words
 *  Ref      |  NB3 (docs/errors.md: note.stale_revision)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A note's words are never written over newer ones. A
 *           |  write names the revision it was made from; if the note
 *           |  has moved on, it is refused and the note as it is now
 *           |  comes back with the refusal, so the writer can show
 *           |  both texts and let the person merge them.
 *  How      |  The check is the repo's (NotebookRepo.patchNote, one
 *           |  compare-and-set statement), so it holds for every
 *           |  caller. editNote() is the one door a writer goes in
 *           |  by: the notes route for a person, and an agent's tool
 *           |  for an agent (TODO(phase-3): note.edit, with the tools
 *           |  in tools/registry.ts). Both pass the revision they
 *           |  read; neither can leave it out.
 *  Note     |  A refused write changes nothing. Pinning is not words:
 *           |  it needs no revision and does not move it.
 * ------------------------------------------------------------------
 */

import { AncileError, type Note, type NoteAuthor } from '@nvx/contracts';
import { log } from '../obs/logger';
import type { NotebookRepo, NotePatch, NoteRecord } from './repo';

/** The write was made from an older revision. `context.note` is the note as it is now. */
export function staleRevision(current: Note, base: number): AncileError {
  return new AncileError({
    code: 'note.stale_revision',
    title: 'This note changed while you were editing it',
    hint: 'Nothing was overwritten. Your text and the newer text are both kept: merge them, then save again.',
    status: 409,
    errorClass: 'permanent',
    context: { note: current, base_revision: base, current_revision: current.revision },
  });
}

/** A change to a note's words with no revision to check against. */
export function baseRevisionRequired(): AncileError {
  return new AncileError({
    code: 'note.base_revision_required',
    title: 'The note was not saved because the request did not say which version it was based on',
    hint: 'Read the note first and send its revision as base_revision. This is likely a bug in the client.',
    status: 428,
    errorClass: 'permanent',
  });
}

/**
 * Change a note, its words from the revision the writer read (`base_revision`). Returns the note as saved.
 * Throws `note.stale_revision` when the note has moved on (nothing is written) and
 * `note.base_revision_required` when words come with no revision; undefined for a note that is gone.
 */
export async function editNote(
  repo: NotebookRepo,
  id: string,
  edit: NotePatch,
  by: NoteAuthor,
): Promise<NoteRecord | undefined> {
  try {
    const saved = await repo.patchNote(id, edit);
    if (saved) log.debug({ note: id, revision: saved.revision, by }, 'note saved');
    return saved;
  } catch (err) {
    if (err instanceof AncileError && err.code === 'note.stale_revision')
      log.info({ note: id, base: edit.base_revision, by }, 'note save refused: a newer revision exists');
    throw err;
  }
}
