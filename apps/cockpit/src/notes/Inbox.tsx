/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook's Inbox
 *  Ref      |  NK2a · DESIGN.md Notes (notes an agent writes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A note an agent makes does not mix in with yours: it
 *           |  waits in the notebook's Inbox until you look at it.
 *           |  Keep it where it is, or file it in another notebook;
 *           |  open it to read first.
 *  How      |  The Inbox is the notes of this notebook that Core
 *           |  marks as an agent's and not yet yours (the `inbox`
 *           |  line in the file's front matter). Keeping one clears
 *           |  the mark; filing moves it and clears the mark. Both
 *           |  are your own commit in the note's history.
 *  Note     |  Quiet by default: with nothing in it, nothing is
 *           |  drawn. Notes in the list below are yours.
 * ------------------------------------------------------------------
 */

import { Button, Select } from '@nvx/aperture';
import type { Note } from '@nvx/contracts';
import { useNotebooks } from '../lib/data';
import { relative } from '../lib/format';
import { Tip } from '../ui/primitives';
import { fileNote, keepNote, useNoteInbox } from './api';

/** The ids of this notebook's Inbox notes that are in `notes`, newest first. */
export function inboxOf(ids: string[] | undefined, notes: Note[]): Note[] {
  const set = new Set(ids ?? []);
  return notes.filter((n) => set.has(n.id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function InboxSection({
  notebookId,
  notes,
  onOpen,
}: {
  notebookId: string;
  notes: Note[];
  onOpen: (id: string) => void;
}) {
  const ids = useNoteInbox(notebookId);
  const books = useNotebooks();
  const items = inboxOf(ids.data, notes);
  if (!items.length) return null;
  const others = (books.data ?? []).filter((b) => b.id !== notebookId && !b.archived);
  return (
    <section className="nr-inbox" aria-label="Inbox" data-tour="notes-inbox">
      <Tip label="Notes an agent made. Keep one where it is, or file it in another notebook." side="bottom">
        <h3 className="nr-inbox__head">
          Inbox <span data-num>{items.length}</span>
        </h3>
      </Tip>
      <ul className="nr-inbox__list">
        {items.map((n) => (
          <li key={n.id} className="nr-inbox__row">
            <button type="button" className="nr-inbox__main" onClick={() => onOpen(n.id)}>
              <span className="nr-inbox__title">{n.title || 'Untitled note'}</span>
              <span className="nr-inbox__meta mute" data-text="meta">
                Made by an agent {relative(n.created_at)}
              </span>
            </button>
            <span className="nr-inbox__act">
              <Button type="button" size="xs" onClick={() => void keepNote(n)}>
                Keep here
              </Button>
              {others.length ? (
                <Select
                  size="sm"
                  aria-label={`File ${n.title || 'this note'} in another notebook`}
                  value=""
                  onChange={(e) => e.target.value && void fileNote(n, e.target.value)}
                >
                  <option value="">File in…</option>
                  {others.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </Select>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
