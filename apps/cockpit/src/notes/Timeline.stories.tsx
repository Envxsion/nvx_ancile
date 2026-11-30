/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a note's timeline
 *  Ref      |  NK2a · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Who changed the note and when, newest first: an
 *           |  agent's edit, your own, the creation. An older entry
 *           |  opened to restore (asked once), an agent's entry
 *           |  opened to take back its change and to see what its
 *           |  run did across your notes.
 *  How      |  Timeline is drawn from the history Core reads from
 *           |  git; real clicks open an entry.
 * ------------------------------------------------------------------
 */

import { coreDown } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { activity, history, NOTE_ID, NOTEBOOK_ID, serve } from './notes.fixtures';
import { Timeline } from './Timeline';

const target = { id: NOTE_ID, notebook_id: NOTEBOOK_ID };

const view = (c: StoryCtx) => {
  serve(c, { activity: activity(c) });
  return (
    <div style={{ padding: 12, minWidth: 0, fontSize: 'var(--t-small)' }}>
      <Timeline note={target} />
    </div>
  );
};

const restore: Step[] = [
  { do: 'click', target: '.nr-entry:last-child .nr-entry__row' },
  { do: 'click', target: '.nr-entry:last-child .nr-entry__act button:nth-child(2)' },
];
const agentRun: Step[] = [
  { do: 'click', target: '.nr-entry:first-child .nr-entry__row' },
  { do: 'click', target: '.nr-entry:first-child .nr-entry__act button:last-child' },
];

export default defineStories({
  id: 'notes.timeline',
  title: 'Note timeline',
  minTile: [300, 270],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low', loaded: 'timeline' },
  states: {
    loading: (c) => {
      c.api('GET', `/notes/${NOTE_ID}/history`, never);
      return (
        <div style={{ padding: 12 }}>
          <Timeline note={target} />
        </div>
      );
    },
    empty: (c) => {
      c.api('GET', `/notes/${NOTE_ID}/history`, { items: [] });
      return (
        <div style={{ padding: 12 }}>
          <Timeline note={target} />
        </div>
      );
    },
    error: (c) => {
      c.api('GET', `/notes/${NOTE_ID}/history`, coreDown);
      return (
        <div style={{ padding: 12 }}>
          <Timeline note={target} />
        </div>
      );
    },
    partial: na(
      'The history is read whole, newest first; a note with a long history shows its latest hundred.',
    ),
    cancelled: na(
      'Restoring asks once and does nothing until you say so: Keep the note as it is is the cancel.',
    ),
    offline: na('Offline is the error state: the history could not be read, with Try again.'),
    private: na('Notes stay on this computer in every notebook.'),
    noKey: na('No model is called.'),
    overBudget: na('No model is called.'),
    modelUnavailable: na('No model is called.'),
    timeline: (c) => view(c),
    restoreAsked: { render: (c) => view(c), play: restore },
    agentRunOpened: { render: (c) => view(c), play: agentRun },
    manyChanges: (c) => {
      const many = c.list({ normal: 8, hard: 60 }, (i) => ({
        ...(history(c)[i % 3] as ReturnType<typeof history>[number]),
        version: String(i).padStart(2, '0').repeat(20),
      }));
      c.query(['note-history', NOTE_ID], many);
      c.api('GET', `/notes/${NOTE_ID}/history`, { items: many });
      return (
        <div style={{ padding: 12, minWidth: 0, fontSize: 'var(--t-small)' }}>
          <Timeline note={target} />
        </div>
      );
    },
  },
});
