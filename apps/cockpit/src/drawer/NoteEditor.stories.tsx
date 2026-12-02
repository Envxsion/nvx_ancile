/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the note editor
 *  Ref      |  UX2 · NB3 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A note being written (NoteEditor): empty, a save that
 *           |  Core refused because the note has newer text (shown
 *           |  as a merge of both texts, never written over), and a
 *           |  save that failed (the draft stays, with Try again).
 *  How      |  Real typing, then the 800 ms autosave; Core is
 *           |  answered by hand.
 * ------------------------------------------------------------------
 */

import type { Note } from '@nvx/contracts';
import { coreDown } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { keys } from '../lib/data';
import { NoteEditor } from './NotesPanel';

const note = (c: StoryCtx, over: Partial<Note> = {}): Note => ({
  id: 'not_gallery',
  notebook_id: 'nbk_gallery',
  kind: 'human',
  title: c.hard ? c.str.title : 'Pack ideas',
  content_md: c.hard ? c.str.paragraph : 'Prime the pump first.\n\nThen check the seal.',
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: c.ago(86_400_000),
  updated_at: c.ago(3_600_000),
  ...over,
});

function editor(c: StoryCtx, n: Note, saves = true) {
  if (saves) c.api('PATCH', '/notes/*', { ...n, revision: n.revision + 1 });
  // The editor also asks what waits beside the note: no suggestion, and no briefing to read first.
  c.api('GET', `/notes/${n.id}/suggestions`, { items: [] });
  c.api('GET', `/notes/${n.id}/briefing`, null);
  c.query(keys.notes(n.notebook_id), [n]);
  return (
    <div style={{ height: 420, display: 'flex', flexDirection: 'column' }}>
      <NoteEditor note={n} notebookId={n.notebook_id} onClose={() => undefined} />
    </div>
  );
}

const edit: Step[] = [
  { do: 'type', target: 'textarea[aria-label="Note"]', text: ' Mine, written while the agent edited it.' },
  { do: 'wait', ms: 1600 },
];

export default defineStories({
  id: 'drawer.note-editor',
  title: 'Note editor',
  minTile: [300, 420],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  states: {
    loading: na('A note opens from the list already loaded; the editor never waits.'),
    empty: { render: (c) => editor(c, note(c, { title: '', content_md: '' })) },
    error: {
      render: (c) => {
        c.api('PATCH', '/notes/*', coreDown);
        return editor(c, note(c), false);
      },
      play: edit,
    },
    partial: na('A note is whole text; there is no half-loaded note.'),
    cancelled: na('Writing has nothing to cancel; leaving keeps the draft.'),
    offline: na('Offline is the failed save (see error): the draft stays and Try again waits for Core.'),
    private: na('Notes stay on this computer in every notebook.'),
    noKey: na('No model is called.'),
    overBudget: na('No model is called.'),
    modelUnavailable: na('No model is called.'),

    mergeAfterRefusedSave: {
      render: (c) => {
        const newer = note(c, {
          revision: 2,
          content_md: c.hard
            ? c.str.paragraph
            : 'Prime the pump first.\n\nThen check the seal and the gauge.',
          updated_at: c.ago(1000),
        });
        c.api(
          'PATCH',
          '/notes/*',
          {
            error: {
              code: 'note.stale_revision',
              title: 'This note changed while you were editing it',
              hint: 'Choose what to keep.',
              retryable: false,
              trace_id: '0'.repeat(32),
              attempts: [],
              context: { note: newer, base_revision: 1, current_revision: 2 },
            },
          },
          409,
        );
        return editor(c, note(c), false);
      },
      play: edit,
    },
  },
});
