/**
 * ------------------------------------------------------------------
 *  Title    |  The note's menu
 *  Ref      |  CX1 §2 (Note)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a note in the Notes panel can do:
 *           |  open it, pin it, copy its text, delete it (to Recently
 *           |  deleted, with Undo).
 *  How      |  A pure function of the note and the panel's own open
 *           |  call. Notes are the person's own writing: nothing here
 *           |  sends them anywhere.
 * ------------------------------------------------------------------
 */

import type { Note } from '@nvx/contracts';
import { deleteNote, saveNote } from '../../lib/notebooks';
import { copyText } from '../help';
import type { Bindings, MenuTarget } from '../model';

export function noteBindings(
  n: Pick<Note, 'id' | 'pinned' | 'content_md'>,
  notebookId: string,
  open: () => void,
): Bindings {
  return {
    open,
    pin: () => void saveNote(notebookId, n.id, { pinned: !n.pinned }),
    copy: () => void copyText(n.content_md, 'the note'),
    'delete-note': () => void deleteNote(notebookId, n.id),
  };
}

export function noteTarget(
  n: Pick<Note, 'id' | 'pinned' | 'content_md'>,
  notebookId: string,
  open: () => void,
): MenuTarget {
  return {
    kind: 'note',
    id: n.id,
    facts: n.pinned ? ['pinned'] : [],
    bindings: noteBindings(n, notebookId, open),
  };
}
