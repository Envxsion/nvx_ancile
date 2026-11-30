/**
 * ------------------------------------------------------------------
 *  Title    |  What can go wrong with a note
 *  Ref      |  NK1a · docs/errors.md (the note.* codes, from the
 *           |  fragment docs/fragments/errors/nk1a-notes.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each refusal names what happened and what to do, in
 *           |  words a person or an agent can act on. A stale save is
 *           |  `note.stale_revision` (notebooks/note-edit.ts).
 *  How      |  Plain AncileError factories; the notes service, the
 *           |  verbs and the routes throw them.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const noteNotFound = (id?: string) =>
  new AncileError({
    code: 'note.not_found',
    title: 'That note is not here',
    hint: 'It may have been deleted or moved. List the notes in the notebook to find it, or look in Recently deleted.',
    status: 404,
    errorClass: 'permanent',
    ...(id && { detail: id.slice(0, 80) }),
  });

/** A note in a notebook this call may not use. Says nothing about whether it exists. */
export const noteOutOfScope = (why: 'private' | 'write_elsewhere' | 'move') =>
  new AncileError({
    code: 'note.out_of_scope',
    title:
      why === 'write_elsewhere'
        ? 'A note can only be changed in the notebook you are working in'
        : why === 'move'
          ? 'A note cannot move into or out of a private notebook'
          : 'That note is not available from here',
    hint:
      why === 'write_elsewhere'
        ? 'Open a thread in that notebook and ask there, or change the note yourself.'
        : why === 'move'
          ? 'Copy the text into the other notebook yourself if you mean to share it.'
          : 'Notes in a private notebook are only used from that notebook. Work from there, or make the notebook not private.',
    status: 403,
    errorClass: 'policy',
  });

export const textNotFound = (count: 0 | 2) =>
  new AncileError({
    code: 'note.text_not_found',
    title: count === 0 ? 'That text is not in the note' : 'That text appears more than once in the note',
    hint:
      count === 0
        ? 'Read the note again: it may have changed. Copy the words exactly as they are now.'
        : 'Include a few more words around it so it matches in one place only.',
    status: 409,
    errorClass: 'permanent',
  });

export const suggestionStale = () =>
  new AncileError({
    code: 'note.suggestion_stale',
    title: 'The note changed since this was suggested',
    hint: 'The words it would replace are no longer there exactly once. Dismiss it, or ask for a new suggestion.',
    status: 409,
    errorClass: 'permanent',
  });

export const suggestionConflict = (id: string) =>
  new AncileError({
    code: 'note.suggestion_conflict',
    title: 'The note changed in the same lines as this suggestion',
    hint: 'Put the two together side by side and accept the result, or dismiss the suggestion. Nothing was changed.',
    status: 409,
    errorClass: 'permanent',
    context: { suggestion_id: id },
  });

export const versionGone = () =>
  new AncileError({
    code: 'note.version_gone',
    title: 'That version of the note is not in its history',
    hint: 'Open the timeline again and pick one from the list. A note brought back from Recently deleted starts its history again.',
    status: 404,
    errorClass: 'permanent',
  });

export const undoConflict = () =>
  new AncileError({
    code: 'note.undo_conflict',
    title: 'That change cannot be taken back without losing later words',
    hint: 'Later changes touch the same lines. Restore an earlier version from the timeline instead, or edit the text yourself. Nothing was changed.',
    status: 409,
    errorClass: 'permanent',
  });

export const noRunAvailable = () =>
  new AncileError({
    code: 'note.no_run',
    title: 'Comments cannot be sent to an agent from here',
    hint: 'Start NVX Ancile with a model set up, then send them again. Your comments are kept.',
    status: 503,
    errorClass: 'transient',
  });

export const nothingToSend = () =>
  new AncileError({
    code: 'note.nothing_to_send',
    title: 'There is no open comment to send',
    hint: 'Select some words in the note and comment on them first. Comments already sent, or resolved, are not sent again.',
    status: 409,
    errorClass: 'permanent',
  });

export const suggestionGone = () =>
  new AncileError({
    code: 'note.suggestion_gone',
    title: 'That suggestion was already decided',
    hint: 'Open the note to see what is still waiting.',
    status: 404,
    errorClass: 'permanent',
  });

export const notesFolderFailed = (err: unknown) =>
  new AncileError({
    code: 'note.folder_failed',
    title: 'The note could not be saved to the notes folder',
    hint: 'Check that the disk is not full and that no other program has the folder locked, then save again. Nothing was changed.',
    status: 500,
    errorClass: 'transient',
    detail: (err instanceof Error ? err.message : String(err)).slice(0, 200),
  });
