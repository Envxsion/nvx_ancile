/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: notes as a source
 *  Ref      |  NK2b · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An answer's citation of a note paragraph ("Note
 *           |  title, ¶2"), the same citation after the note was
 *           |  edited and after it was deleted, and the three
 *           |  levels a notebook's notes can have as a source (this
 *           |  notebook, and linked ones, off).
 *  How      |  The real citation chip over a message's parts, and
 *           |  the real About this note panel with the settings the
 *           |  fake Core serves. Nothing reaches a network.
 * ------------------------------------------------------------------
 */

import type { NoteContext, Part, RetrievalTrace } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { CiteProvider, MD_COMPONENTS } from '../thread/Citations';
import { Markdown } from '../ui/Markdown';
import { NoteAside } from './Aside';
import { noteKeys } from './api';
import { briefing, NOTE_ID, NOTEBOOK_ID, note, serve } from './notes.fixtures';

const REF = (c: StoryCtx): Extract<Part, { type: 'citation_ref' }> => ({
  type: 'citation_ref',
  marker: 1,
  chunk_id: `note:${NOTE_ID}:2`,
  source_id: NOTE_ID,
  char_start: 23,
  char_end: 62,
  quote: c.hard ? c.str.paragraph : 'Then check the seal.',
  source_title: c.hard ? c.str.title : 'Pack ideas',
  note_id: NOTE_ID,
  paragraph: 2,
});

const TRACE = (c: StoryCtx): RetrievalTrace => ({
  query: 'How often is the seal checked?',
  notebook_id: NOTEBOOK_ID,
  mode: 'hybrid',
  embedder: null,
  ms: 3,
  hits: [
    {
      marker: 1,
      kind: 'chunk',
      chunk_id: `note:${NOTE_ID}:2`,
      source_id: NOTE_ID,
      source_title: c.hard ? c.str.title : 'Pack ideas',
      page: null,
      score: 1,
      rerank_score: null,
      ranks: { vector: null, text: null },
      cited: true,
    },
  ],
  invalid_markers: 0,
  grounded: true,
});

function cited(c: StoryCtx) {
  return (
    <div style={{ padding: 12, minWidth: 0, maxWidth: 520 }}>
      <CiteProvider parts={[REF(c)]} trace={TRACE(c)}>
        <Markdown components={MD_COMPONENTS} plugins="thread">
          {'The seal is checked before every serve [1](#cite-1).'}
        </Markdown>
      </CiteProvider>
    </div>
  );
}

function setting(c: StoryCtx, level: NoteContext) {
  serve(c, {});
  c.query(noteKeys.context(NOTEBOOK_ID), level);
  c.api('GET', `/notebooks/${NOTEBOOK_ID}/note-settings`, {
    notebook_id: NOTEBOOK_ID,
    agent_edits: 'suggest',
    context: level,
  });
  return (
    <div
      style={{
        padding: 12,
        minWidth: 0,
        height: '100%',
        boxSizing: 'border-box',
        fontSize: 'var(--t-small)',
      }}
    >
      <NoteAside
        note={note(c)}
        briefing={briefing(c)}
        pending={0}
        anchor={null}
        composing={false}
        onCompose={() => undefined}
        onClearAnchor={() => undefined}
        onReview={() => undefined}
      />
    </div>
  );
}

export default defineStories({
  id: 'notes.source',
  title: 'Notes as a source',
  minTile: [300, 640],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low', loaded: 'cited' },
  states: {
    loading: na('A citation is drawn from the answer it is in; there is nothing to wait for.'),
    empty: na('A notebook with no notes gives an answer no note passages, so nothing is cited.'),
    error: na('An error is the answer failing, which has its own stories; a citation is whole text.'),
    partial: na('A citation is whole text: a paragraph, or nothing.'),
    cancelled: na('Looking at a citation changes nothing, so there is nothing to cancel.'),
    offline: na('The check for a changed note waits for Core; the citation reads as it was given.'),
    private: na(
      'A private notebook gives its notes only to a model on this computer; the citation looks the same.',
    ),
    noKey: na('Reading notes needs no key: the words are searched on this computer.'),
    overBudget: na('Reading notes costs nothing; the answer that cites them asks the budget as usual.'),
    modelUnavailable: na('Which model answers is the answer story; a note citation does not change it.'),
    citedParagraph: (c) => cited(c),
    sourceOwn: (c) => setting(c, 'own'),
    sourceLinked: (c) => setting(c, 'linked'),
    sourceOff: (c) => setting(c, 'off'),
  },
});
