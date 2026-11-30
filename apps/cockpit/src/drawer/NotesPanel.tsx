/**
 * ------------------------------------------------------------------
 *  Title    |  Notes panel
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Your own writing beside the sources: answers you kept
 *           |  (Save as note) and notes you wrote, in markdown.
 *  How      |  Edits save themselves 800 ms after you stop typing
 *           |  (useNoteEditor.ts): quietly, from the revision they
 *           |  started from, so a note changed meanwhile is merged,
 *           |  never written over (NB3). A kept answer links back to
 *           |  the message it came from.
 *           |  NK2a: what an agent suggests for the note shows in
 *           |  place as tracked changes (notes/Review.tsx), and an
 *           |  "About this note" panel (notes/Aside.tsx) holds the
 *           |  comments, links, history and where the file is kept.
 *           |  The Inbox (notes/Inbox.tsx) sits above the list.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton } from '@nvx/aperture';
import type { Note } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { keys, useNotes } from '../lib/data';
import { relative } from '../lib/format';
import { createNote } from '../lib/notebooks';
import { queryClient } from '../lib/query';
import { noteTarget } from '../menus/bindings/note';
import { useObjectMenu } from '../menus/useObjectMenu';
import { NoteAside, waiting } from '../notes/Aside';
import { proposeAsMemory, useNoteBriefing, useNoteInbox, useNoteSuggestions } from '../notes/api';
import { useFocusParagraph } from '../notes/focus';
import { InboxSection } from '../notes/Inbox';
import { waitingLine } from '../notes/layOver';
import { NoteReview } from '../notes/Review';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { LoadFailed, StaleNotice } from '../ui/LoadFailed';
import { lazyHost } from '../ui/lazyHost';
import { Markdown } from '../ui/Markdown';
import { EmptyState, Skeleton } from '../ui/primitives';
import { LINK_COMPONENTS } from '../ui/SafeLink';
import { useContextNotebook } from './SourcesPanel';
import { useNoteEditor } from './useNoteEditor';

// The merge draws only when a save was refused: most notes never need it, so it is not in the first download.
const NoteMerge = lazyHost(() => import('./NoteMerge'), 'NoteMerge');

export function NoteEditor({
  note,
  notebookId,
  onClose,
}: {
  note: Note;
  notebookId: string;
  onClose: () => void;
}) {
  const ed = useNoteEditor(note, notebookId);
  const [preview, setPreview] = useState(false);
  const failed = ed.state === 'failed';

  // NK2a: what waits beside the note. Suggestions show in place; the rest is in "About this note".
  const views = useNoteSuggestions(note.id).data ?? [];
  const briefing = useNoteBriefing(note.id).data;
  const [reviewing, setReviewing] = useState(false);
  const [aside, setAside] = useState(false);
  const [composing, setComposing] = useState(false);
  const [selected, setSelected] = useState('');
  // The first time suggestions appear for a note nobody is typing in, open on them; "Edit text" is then yours to keep.
  const offered = useRef(false);
  const dirty = ed.dirty;
  useEffect(() => {
    if (!views.length) {
      setReviewing(false);
      return;
    }
    if (!offered.current && !dirty) {
      offered.current = true;
      setReviewing(true);
    }
  }, [views.length, dirty]);
  const waits = waiting(briefing);
  // An agent that wrote the note while it is open moves the file's version: read the note again, so what you see
  // (and what your next save starts from) is the note as it is.
  const seenVersion = useRef<string | null>(null);
  const version = briefing?.version ?? null;
  useEffect(() => {
    if (version && seenVersion.current && seenVersion.current !== version)
      void queryClient.invalidateQueries({ queryKey: keys.notes(notebookId) });
    if (version) seenVersion.current = version;
  }, [version, notebookId]);
  const review = reviewing && views.length > 0 && !ed.merge && !preview;
  // NK2b: a citation opened this note at a paragraph: show the words in the text box, selected.
  const box = useRef<HTMLTextAreaElement>(null);
  const focusing = useUi((s) => s.noteFocus?.noteId === note.id);
  useEffect(() => {
    if (!focusing) return;
    setPreview(false);
    setReviewing(false);
  }, [focusing]);
  useFocusParagraph(box, note.id, ed.body, !review && !preview && !ed.merge);

  return (
    <div className="note-editor">
      <header className="note-editor__head">
        <IconButton type="button" size="sm" label="Back to notes" onClick={onClose}>
          <Icon name="chevronLeft" size={14} />
        </IconButton>
        <input
          className="note-editor__title"
          value={ed.title}
          onChange={(e) => ed.setTitle(e.target.value)}
          aria-label="Note title"
          placeholder="Untitled note"
        />
        <span className="note-editor__state mute" aria-live="polite" data-state={ed.state} data-text="meta">
          {ed.state === 'saving' ? 'Saving' : ed.state === 'saved' ? 'Saved' : failed ? 'Not saved' : ''}
        </span>
        {selected.trim().length >= 3 ? (
          <Button
            type="button"
            size="xs"
            variant="quiet"
            disabled={ed.dirty || ed.state === 'saving'}
            title={
              ed.dirty ? 'Wait for the note to save' : 'Suggest these words for Memory; you approve it there'
            }
            onClick={() => void proposeAsMemory(note, { selection: selected.trim() })}
          >
            Propose as memory
          </Button>
        ) : null}
        {selected && !aside ? (
          <Button
            type="button"
            size="xs"
            variant="quiet"
            onClick={() => {
              setAside(true);
              setComposing(true);
            }}
          >
            Comment
          </Button>
        ) : null}
        <IconButton
          type="button"
          size="sm"
          aria-pressed={aside}
          label={waits ? `About this note, ${waits} waiting` : 'About this note'}
          data-tour="note-about"
          onClick={() => setAside((a) => !a)}
        >
          <Icon name="info" size={14} />
          {waits ? (
            <span className="nr-badge" data-num>
              {waits}
            </span>
          ) : null}
        </IconButton>
        <IconButton
          type="button"
          size="sm"
          aria-pressed={preview}
          label={preview ? 'Edit' : 'Preview'}
          onClick={() => setPreview((p) => !p)}
          disabled={!!ed.merge}
        >
          <Icon name={preview ? 'edit' : 'eye'} size={14} />
        </IconButton>
      </header>
      {aside ? (
        <NoteAside
          note={note}
          briefing={briefing}
          pending={views.length}
          anchor={selected || null}
          composing={composing}
          onCompose={setComposing}
          onClearAnchor={() => setSelected('')}
          onReview={() => {
            setReviewing(true);
            setPreview(false);
          }}
        />
      ) : null}
      {note.from_message_id ? (
        <p className="note-editor__from mute">
          <Icon name="quote" size={12} /> Kept from an answer
        </p>
      ) : null}
      {views.length > 0 && !review && !ed.merge && !preview ? (
        <p className="nr-bar" role="status" data-tour="note-suggestions">
          <span className="nr-bar__count">{waitingLine(views.length)}</span>
          <Button type="button" size="xs" variant="quiet" onClick={() => setReviewing(true)}>
            Review them
          </Button>
        </p>
      ) : null}
      {failed && !ed.merge ? (
        <p className="note-editor__fail" role="status">
          <span>{ed.why} Your text is kept here.</span>
          <Button type="button" variant="link" onClick={ed.retry}>
            Try again
          </Button>
        </p>
      ) : null}
      {ed.merge ? (
        <NoteMerge
          input={ed.merge}
          saving={ed.state === 'saving'}
          failed={failed ? ed.why : null}
          onSave={(merged) => void ed.saveMerged(merged)}
          onKeepNewer={ed.keepNewer}
        />
      ) : review ? (
        <NoteReview note={note} body={ed.body} views={views} onEdit={() => setReviewing(false)} />
      ) : preview ? (
        <Markdown
          className="md note-editor__preview"
          controls={false}
          mode="static"
          components={LINK_COMPONENTS}
        >
          {ed.body || '*Nothing written yet.*'}
        </Markdown>
      ) : (
        <textarea
          ref={box}
          className="note-editor__body"
          value={ed.body}
          onChange={(e) => ed.setBody(e.target.value)}
          onSelect={(e) => {
            // The words you select can be commented on (notes/Comments.tsx); the comment keeps them.
            const t = e.currentTarget;
            setSelected(
              t.selectionEnd > t.selectionStart ? t.value.slice(t.selectionStart, t.selectionEnd) : '',
            );
          }}
          placeholder="Write in markdown. Headings, lists and links all work."
          aria-label="Note"
          // biome-ignore lint/a11y/noAutofocus: the person just opened this note to write in it
          autoFocus={!note.content_md}
        />
      )}
    </div>
  );
}

/** A note in the list, with the one menu every note has (menus/). */
function NoteRow({ n, notebookId, onOpen }: { n: Note; notebookId: string; onOpen: () => void }) {
  const menu = useObjectMenu(() => noteTarget(n, notebookId, onOpen));
  return (
    <li className="note-row" data-pinned={n.pinned || undefined} {...menu.bind}>
      <button type="button" className="note-row__main" onClick={onOpen}>
        <span className="note-row__title">
          {n.pinned ? <Icon name="pin" size={11} className="gilt-ink" /> : null}
          {n.title}
        </span>
        <span className="note-row__preview mute">
          {n.content_md.replace(/[#*_>`-]/g, '').slice(0, 140) || 'Empty'}
        </span>
        <span className="note-row__meta mute">
          {n.kind === 'ai' ? 'Kept answer · ' : ''}
          {relative(n.updated_at)}
        </span>
      </button>
      <IconButton
        type="button"
        size="xs"
        className="note-row__more"
        label={`More for ${n.title}`}
        {...menu.more}
      >
        <Icon name="more" size={14} />
      </IconButton>
      {menu.node}
    </li>
  );
}

export function NotesPanel() {
  const notebookId = useContextNotebook();
  const notes = useNotes(notebookId);
  const inbox = useNoteInbox(notebookId);
  // A note an agent made while the list is open is in the Inbox before it is in the list: read the list again.
  useEffect(() => {
    if (!notebookId || !inbox.data?.length) return;
    const have = new Set((notes.data ?? []).map((n) => n.id));
    if (notes.data && inbox.data.some((id) => !have.has(id)))
      void queryClient.invalidateQueries({ queryKey: keys.notes(notebookId) });
  }, [inbox.data, notes.data, notebookId]);
  // In the store, so a note card elsewhere (the notebook page) can open one.
  const open = useUi((s) => s.noteOpen);
  const setOpen = useUi((s) => s.openNote);

  if (!notebookId)
    return (
      <EmptyState
        icon="note"
        title="Notes live in notebooks"
        body="Put this thread in a notebook to keep notes beside its sources."
      />
    );
  if (notes.isPending) return <Skeleton lines={5} label="Loading notes" />;
  if (notes.isError && !notes.data)
    return <LoadFailed error={notes.error} what="Notes" onRetry={() => notes.refetch()} />;
  const inboxIds = new Set(inbox.data ?? []);
  const list = [...(notes.data ?? [])]
    .filter((n) => !inboxIds.has(n.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
  const current = (notes.data ?? []).find((n) => n.id === open);
  if (current) return <NoteEditor note={current} notebookId={notebookId} onClose={() => setOpen(null)} />;

  const add = async () => {
    const n = await createNote(notebookId, 'Untitled note');
    if (n) setOpen(n.id);
  };

  return (
    <div className="panel">
      <div className="panel__bar">
        <span className="mute">
          <span data-num>{list.length}</span> {list.length === 1 ? 'note' : 'notes'}
        </span>
        <Button type="button" size="sm" onClick={() => void add()}>
          <Icon name="plus" size={14} />
          New note
        </Button>
      </div>
      {notes.isError ? (
        <StaleNotice error={notes.error} what="Notes" onRetry={() => notes.refetch()} />
      ) : null}
      <InboxSection notebookId={notebookId} notes={notes.data ?? []} onOpen={setOpen} />
      {list.length === 0 && inboxIds.size === 0 ? (
        <EmptyState
          icon="note"
          title="No notes yet"
          body="Keep an answer with Save as note, or write your own."
          action={{ label: 'Write a note', onClick: () => void add() }}
        />
      ) : list.length === 0 ? null : (
        <ul className="notes">
          {list.map((n) => (
            <NoteRow key={n.id} n={n} notebookId={notebookId} onOpen={() => setOpen(n.id)} />
          ))}
        </ul>
      )}
      <p className="panel__foot mute">
        Notes are yours. Answers in this notebook can read them and cite a paragraph.{' '}
        <Link to="/" className={buttonClass({ variant: 'link-quiet' })}>
          Start a thread
        </Link>
      </p>
    </div>
  );
}
