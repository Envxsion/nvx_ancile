/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: reviewing an agent's changes to a note
 *  Ref      |  NK2a · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The note editor with suggestions waiting: one in
 *           |  place as a tracked change (information blue, dashed
 *           |  underline), opened to accept or reject it; three from
 *           |  one run with Accept all; one made against an older
 *           |  version that still fits; a three-way conflict shown
 *           |  side by side; one that lost its place; a new title;
 *           |  and the About this note panel with its comments,
 *           |  links, history and where the file is kept.
 *  How      |  The editor is drawn from the query cache and the fake
 *           |  Core (notes.fixtures.ts). Real clicks open a change
 *           |  or the panel; nothing is accepted on its own.
 * ------------------------------------------------------------------
 */

import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { NoteEditor } from '../drawer/NotesPanel';
import { keys } from '../lib/data';
import {
  activity,
  agent,
  briefing,
  comment,
  conflicting,
  inline,
  merged,
  NOTE_ID,
  NOTEBOOK_ID,
  note,
  serve,
  stale,
  titleChange,
} from './notes.fixtures';

function editor(
  c: StoryCtx,
  views: Parameters<typeof serve>[1]['views'] = [],
  rest: Parameters<typeof serve>[1] = {},
) {
  const n = note(c);
  c.query(keys.notes(NOTEBOOK_ID), [n]);
  c.api('PATCH', '/notes/*', { ...n, revision: n.revision + 1 });
  serve(c, { views, ...rest });
  return (
    <div style={{ height: '100%', minHeight: 460, display: 'flex', flexDirection: 'column' }}>
      <NoteEditor note={n} notebookId={NOTEBOOK_ID} onClose={() => undefined} />
    </div>
  );
}

const openChange: Step[] = [{ do: 'click', target: 'button[aria-label^="Suggested change from"]' }];
const openAbout: Step[] = [{ do: 'click', target: 'button[aria-label^="About this note"]' }];

export default defineStories({
  id: 'notes.review',
  title: 'Reviewing an agent’s changes',
  minTile: [300, 460],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'medium', loaded: 'pendingSuggestion' },
  states: {
    loading: (c) => {
      c.api('GET', `/notes/${NOTE_ID}/suggestions`, never);
      c.api('GET', `/notes/${NOTE_ID}/briefing`, never);
      return editor(c);
    },
    empty: (c) => editor(c),
    error: na(
      'Reading what waits beside a note can fail quietly: the note is written in as before (see empty).',
    ),
    partial: na('A suggestion is whole or it is not stored; there is no half-read suggestion.'),
    cancelled: na('Reviewing has nothing to cancel; a suggestion stays until you decide.'),
    offline: na(
      'Offline shows the note as it is, with nothing waiting (see empty); a decision is made when Core is back.',
    ),
    private: na('Notes stay on this computer in every notebook.'),
    noKey: na('No model is called while you review.'),
    overBudget: na('No model is called while you review.'),
    modelUnavailable: na('No model is called while you review.'),

    pendingSuggestion: {
      render: (c) => editor(c, [inline(c, 'nsg_1', 'check the seal', 'test the seal twice')]),
      play: openChange,
    },
    fromOneRun: (c) =>
      editor(c, [
        inline(c, 'nsg_a', 'Prime', 'Start by priming'),
        inline(c, 'nsg_b', 'check the seal', 'test the seal twice'),
        inline(c, 'nsg_c', 'reads 9', 'reads at least 9'),
      ]),
    anAddition: (c) => {
      const add = inline(c, 'nsg_add', '', 'Then let it rest for a minute.');
      return editor(c, [{ ...add, at: null }]);
    },
    againstAnOlderVersion: (c) => editor(c, [merged(c)]),
    threeWayConflict: (c) => editor(c, [conflicting(c)]),
    lostItsPlace: (c) => editor(c, [stale(c)]),
    newTitle: (c) => editor(c, [titleChange(c)]),
    aboutThisNote: {
      render: (c) =>
        editor(c, [inline(c, 'nsg_1', 'check the seal', 'test the seal twice')], {
          briefing: briefing(c, {
            comments: [comment(c), comment(c, { id: 'ncm_2', body: 'Is 9 right?', anchor: 'gauge reads 9' })],
            suggestions: [],
          }),
          activity: activity(c),
        }),
      play: openAbout,
    },
    directEdits: {
      render: (c) => editor(c, [], { edits: 'direct', briefing: briefing(c, { agent_edits: 'direct' }) }),
      play: openAbout,
    },
    agentName: (c) =>
      editor(c, [
        {
          ...inline(c, 'nsg_1', 'check the seal', 'test the seal twice'),
          suggestion: {
            ...inline(c, 'nsg_1', 'check the seal', 'test the seal twice').suggestion,
            author: { ...agent(), name: c.str.model },
          },
        },
      ]),
  },
});
