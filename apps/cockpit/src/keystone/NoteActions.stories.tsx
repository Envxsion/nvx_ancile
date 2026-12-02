/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: notes in Keystone
 *  Ref      |  NK2b · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The bar's note rows (capture, add to a note, find in
 *           |  notes) as the rows the bar draws, and "Ask about this
 *           |  note": an answer that reads only that note, one asked
 *           |  while it streams, one for a private notebook with no
 *           |  model on this computer.
 *  How      |  The rows come from readNoteIntent and the same row
 *           |  shape the bar lists; the answers are the real answer
 *           |  view over the states it is given.
 * ------------------------------------------------------------------
 */

import type { KeystoneCitation } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { AnswerView } from './AnswerView';
import { type AskState, IDLE } from './ask';

const noop = () => undefined;
const SMALL = { id: 'box/small', name: 'Small model', tier: 'fast', local: false } as const;

const cites = (c: StoryCtx): KeystoneCitation[] => [
  {
    n: 1,
    kind: 'note',
    title: c.hard ? `${c.str.title}, ¶2` : 'Pack ideas, ¶2',
    snippet: c.hard ? c.str.sentence : 'Then check the seal.',
    notebook_id: 'nb_gallery',
    note_id: 'not_gallery',
    paragraph: 2,
  },
  {
    n: 2,
    kind: 'note',
    title: 'Pack ideas, ¶3',
    snippet: 'Serve when the gauge reads 9.',
    notebook_id: 'nb_gallery',
    note_id: 'not_gallery',
    paragraph: 3,
  },
];

const asked = (over: Partial<AskState>): AskState => ({
  ...IDLE,
  question: 'When do I serve it?',
  read: { notebook: false, thread: false, note: true },
  ...over,
});

function stage(state: AskState) {
  return (
    <div style={{ padding: 12, minWidth: 0, maxWidth: 560 }}>
      <AnswerView state={state} onBack={noop} onOpenThread={noop} onOpenCitation={noop} />
    </div>
  );
}

/** A row as the bar lists it: what Enter does, and where it happens. */
function row(title: string, meta: string, off?: string) {
  return (
    <div style={{ padding: 12, minWidth: 0, maxWidth: 560 }}>
      <div
        data-disabled={off ? true : undefined}
        className="ap-cmd__item"
        style={{ display: 'grid', gap: 2, padding: '8px 12px', minWidth: 0 }}
      >
        <span className="ap-cmd__label" dir="auto" title={title} style={{ overflowWrap: 'anywhere' }}>
          {title}
        </span>
        <span className="mute" data-text="meta" style={{ overflowWrap: 'anywhere' }}>
          {off ?? meta}
        </span>
      </div>
    </div>
  );
}

export default defineStories({
  id: 'keystone.notes',
  title: 'Notes in Keystone',
  // An answer to a note, with its sources, is about 361 px tall at this width: the tile holds it whole.
  minTile: [300, 380],
  maturity: 'draft',
  meta: { layer: 3, intent: 'read', attention: 'medium', loaded: 'rows' },
  states: {
    loading: na('A row is made from the words typed; an answer streams in its own state below.'),
    empty: na('Nothing typed offers no note rows: they appear only when the words ask for them.'),
    error: na(
      'A refusal from Core is shown by the answer view (the private state below); a row has no error.',
    ),
    partial: na('Rows are whole; an answer that is still arriving is the streaming state.'),
    cancelled: na('Esc steps back to the list before it closes the bar, as for every answer.'),
    offline: na('With Core away the bar says so once and offers no note rows, as for every Core source.'),
    private: na('A private notebook is answered by a model on this computer: see askAboutPrivateNote.'),
    noKey: na('The cheapest model that is ready answers; with none the answer view says which needs a key.'),
    overBudget: na('The answer asks the budget like any other model call.'),
    modelUnavailable: na('The answer view says no model could answer, as for every question in the bar.'),
    capture: (c) =>
      row(`Capture “${c.hard ? c.str.sentence : 'buy a new seal kit'}” as a note`, 'In Research'),
    captureNoNotebook: () =>
      row('Capture “buy a new seal kit” as a note', '', 'Open a notebook first, then capture'),
    addToNote: () => row('Add “check the gauge” to “Pack ideas”', 'At the end of the note · Research'),
    findInNotes: (c) =>
      row(
        c.hard ? c.str.title : 'Pack ideas',
        'Then check the seal. Serve when the gauge reads 9. · Research',
      ),
    askAboutNoteStreaming: (c) =>
      stage(
        asked({
          phase: 'streaming',
          model: SMALL,
          text: 'Serve it when the gauge reads 9 [2]. First',
          citations: cites(c),
        }),
      ),
    askAboutNote: (c) =>
      stage(
        asked({
          phase: 'done',
          model: SMALL,
          text: 'Serve it when the gauge reads 9 [2], after you check the seal [1].',
          citations: cites(c),
          cited: [2, 1],
        }),
      ),
    askAboutPrivateNote: () =>
      stage(
        asked({
          phase: 'error',
          private: true,
          error: {
            code: 'keystone.needs_local_model',
            title: 'This notebook is private, so the answer needs a model on this computer',
            hint: 'Nothing was searched or sent. Pull a model with Ollama or turn on a compute node you run, then ask again.',
          },
        }),
      ),
  },
});
