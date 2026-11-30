/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the notebook's Inbox
 *  Ref      |  NK2a · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Notes an agent made, waiting to be kept or filed:
 *           |  two of them, one with a long title, with Keep here
 *           |  and File in. With nothing in the Inbox nothing is
 *           |  drawn.
 *  How      |  InboxSection is drawn from the notes it is given and
 *           |  the ids Core says are in the Inbox.
 * ------------------------------------------------------------------
 */

import type { Note } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { keys } from '../lib/data';
import { noteKeys } from './api';
import { InboxSection } from './Inbox';
import { NOTEBOOK_ID } from './notes.fixtures';

const made = (c: StoryCtx, id: string, title: string, ago: number): Note => ({
  id,
  notebook_id: NOTEBOOK_ID,
  kind: 'ai',
  title,
  content_md: 'Written by an agent.',
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: c.ago(ago),
  updated_at: c.ago(ago),
});

function inbox(c: StoryCtx, notes: Note[]) {
  const ids = notes.map((n) => n.id);
  c.query(noteKeys.inbox(NOTEBOOK_ID), ids);
  c.api('GET', '/notes/inbox', { notebook_id: NOTEBOOK_ID, note_ids: ids });
  c.query(keys.notebooks, [
    { id: NOTEBOOK_ID, title: 'Pack ideas', sources: 0, threads: 0, updatedAt: c.ago(0) },
    { id: 'nbk_other', title: 'Kitchen', sources: 2, threads: 1, updatedAt: c.ago(0) },
  ]);
  return (
    <div style={{ padding: 12, minWidth: 0 }}>
      <InboxSection notebookId={NOTEBOOK_ID} notes={notes} onOpen={() => undefined} />
    </div>
  );
}

export default defineStories({
  id: 'notes.inbox',
  title: 'Notebook Inbox',
  minTile: [300, 300],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'inbox' },
  states: {
    loading: na('The Inbox reads one short list; until it arrives the notes list shows as before.'),
    empty: na('With nothing in the Inbox nothing is drawn: the notes list shows its own empty state.'),
    error: na('If the list cannot be read the Inbox is not drawn and the notes show in the list as before.'),
    partial: na('The Inbox is a list of whole notes.'),
    cancelled: na('Keeping or filing a note is one call; there is nothing to cancel.'),
    offline: na('Offline the Inbox is not drawn; keeping and filing wait for Core.'),
    private: na('Notes stay on this computer in every notebook; a private notebook cannot file a note out.'),
    noKey: na('No model is called.'),
    overBudget: na('No model is called.'),
    modelUnavailable: na('No model is called.'),
    inbox: (c) =>
      inbox(c, [
        made(c, 'not_in1', c.hard ? c.str.title : 'Summary of the pump manual', 600_000),
        made(c, 'not_in2', 'Questions to ask the supplier', 5_400_000),
      ]),
    oneNote: (c) => inbox(c, [made(c, 'not_in1', 'Summary of the pump manual', 600_000)]),
  },
});
