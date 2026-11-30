/**
 * ------------------------------------------------------------------
 *  Title    |  About this note: what waits beside it
 *  Ref      |  NK2a · DESIGN.md Notes (the briefing in the Cockpit)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What an agent reads when it opens a note is what you
 *           |  can read too: the notes that link here, the comments
 *           |  waiting, the changes suggested, who changed the note
 *           |  and when, and where the file is kept (so you can open
 *           |  the folder in Obsidian as it is).
 *  How      |  A panel under the note's title, closed until you ask
 *           |  for it; its button shows a count only when something
 *           |  waits. It reads Core's briefing for the note (the same
 *           |  one an agent gets) and shows it in sections that are
 *           |  left out when empty. The setting for how an agent's
 *           |  edits arrive (suggestions, or written directly with an
 *           |  Undo on each) is here, because it is about this
 *           |  notebook's notes.
 *  Note     |  Quiet by default. The setting is a change you make in
 *           |  this window; Core refuses it from anywhere else.
 * ------------------------------------------------------------------
 */

import { Button, Segmented, Switch } from '@nvx/aperture';
import type { Note, NoteBriefing, NoteContext } from '@nvx/contracts';
import { copyText } from '../menus/help';
import { useUi } from '../state/ui';
import { setAgentEdits, setNoteContext, useAgentEdits, useNoteContext, useNotesStorage } from './api';
import { CommentsPanel } from './Comments';
import { Timeline } from './Timeline';

/** How many things wait beside the note: suggestions and open comments. */
export const waiting = (b: Pick<NoteBriefing, 'suggestions' | 'comments'> | null | undefined): number =>
  (b?.suggestions.length ?? 0) + (b?.comments.length ?? 0);

/** Where the file is, in words: the folder and the notebook's own folder inside it. */
function Kept({ note, path }: { note: Note; path: string }) {
  const storage = useNotesStorage();
  const edits = useAgentEdits(note.notebook_id);
  const folder = storage.data?.folder ?? '';
  return (
    <div className="nr-kept">
      <p className="nr-kept__where">
        {storage.data?.mode === 'rows'
          ? 'Kept in the database. Notes are not files at the moment.'
          : `A file in your notes folder${path ? `: ${path}` : ''}`}
      </p>
      {folder ? (
        <Button
          type="button"
          size="xs"
          variant="quiet"
          onClick={() => void copyText(folder, 'the notes folder path')}
        >
          Copy the folder path
        </Button>
      ) : null}
      <label className="nr-kept__edits">
        <Switch
          checked={(edits.data ?? 'suggest') === 'suggest'}
          label="Agent edits arrive as suggestions"
          onChange={(on) => void setAgentEdits(note.notebook_id, on ? 'suggest' : 'direct')}
        />
        <span>
          Agent edits arrive as suggestions
          <span className="mute nr-kept__hint" data-text="meta">
            {(edits.data ?? 'suggest') === 'suggest'
              ? 'Nothing an agent writes changes your notes until you accept it.'
              : 'An agent writes straight into your notes. Every change is in the history, and has Take back.'}
          </span>
        </span>
      </label>
      <AsSource notebookId={note.notebook_id} />
    </div>
  );
}

const SOURCE_OPTIONS: { value: NoteContext; label: string }[] = [
  { value: 'own', label: 'This notebook' },
  { value: 'linked', label: 'And linked ones' },
  { value: 'off', label: 'Off' },
];

const SOURCE_HINT: Record<NoteContext, string> = {
  own: 'Answers in this notebook can read your notes and cite a paragraph.',
  linked: 'Notebooks that link this one can read them too.',
  off: 'No answer reads your notes. Agents can still use the note tools.',
};

/** NK2b: who may read this notebook's notes as passages. A private notebook's go only to a model on this computer. */
function AsSource({ notebookId }: { notebookId: string }) {
  const level = useNoteContext(notebookId).data ?? 'own';
  return (
    <div className="nr-kept__source">
      <span className="nr-kept__source-label">Notes as a source</span>
      <Segmented
        label="Who may read this notebook's notes as a source"
        size="sm"
        value={level}
        options={SOURCE_OPTIONS}
        onChange={(v) => void setNoteContext(notebookId, v)}
      />
      <span className="mute nr-kept__hint" data-text="meta">
        {SOURCE_HINT[level]}
      </span>
    </div>
  );
}

export function NoteAside({
  note,
  briefing,
  pending,
  anchor,
  composing,
  onCompose,
  onClearAnchor,
  onReview,
}: {
  note: Note;
  briefing: NoteBriefing | null | undefined;
  /** Suggestions waiting. */
  pending: number;
  anchor: string | null;
  composing: boolean;
  onCompose: (on: boolean) => void;
  onClearAnchor: () => void;
  onReview: () => void;
}) {
  const openNote = useUi((s) => s.openNote);
  const links = briefing?.links.filter((l) => l.name) ?? [];
  return (
    <aside className="nr-aside" aria-label="About this note">
      {pending ? (
        <section className="nr-sec">
          <h4 className="nr-sec__head">Suggested changes</h4>
          <p>
            {pending} {pending === 1 ? 'change waits' : 'changes wait'} for you.{' '}
            <Button type="button" size="xs" variant="link" onClick={onReview}>
              Review them
            </Button>
          </p>
        </section>
      ) : null}
      <section className="nr-sec">
        <h4 className="nr-sec__head">Comments</h4>
        <CommentsPanel
          note={note}
          comments={briefing?.comments ?? []}
          anchor={anchor}
          composing={composing}
          onCompose={onCompose}
          onClearAnchor={onClearAnchor}
        />
      </section>
      {briefing?.backlinks.length ? (
        <section className="nr-sec">
          <h4 className="nr-sec__head">Linked from</h4>
          <ul className="nr-links">
            {briefing.backlinks.map((b) => (
              <li key={`${b.note_id}-${b.excerpt}`}>
                {b.notebook_id === note.notebook_id ? (
                  <button type="button" className="nr-link" onClick={() => openNote(b.note_id)}>
                    {b.title}
                  </button>
                ) : (
                  <span>{b.title}</span>
                )}
                {b.excerpt ? (
                  <span className="mute nr-links__ex" data-text="meta">
                    {b.excerpt}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {links.length ? (
        <section className="nr-sec">
          <h4 className="nr-sec__head">Links to</h4>
          <ul className="nr-links">
            {links.map((l) => (
              <li key={`${l.kind}-${l.id ?? l.text}`}>
                <span>{l.name}</span>
                <span className="mute nr-links__ex" data-text="meta">
                  {l.kind === 'note' ? 'note' : l.kind}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="nr-sec">
        <h4 className="nr-sec__head">History</h4>
        <Timeline note={note} />
      </section>
      <section className="nr-sec">
        <h4 className="nr-sec__head">Where this note is kept</h4>
        <Kept note={note} path={briefing?.path ?? ''} />
      </section>
    </aside>
  );
}
