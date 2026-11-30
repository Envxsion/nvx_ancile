/**
 * ------------------------------------------------------------------
 *  Title    |  Notes as a source, in the Cockpit
 *  Ref      |  NK2b (spec NK2b)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  An answer's citation of a note paragraph opens that
 *           |  note with those words selected; the notebook can say
 *           |  who may read its notes as a source; the card says
 *           |  when the note has changed or is gone.
 *  How      |  The real citation chip, the real note editor, the
 *           |  real settings control, with Core's answers by hand.
 * ------------------------------------------------------------------
 */

import { TooltipProvider } from '@nvx/aperture';
import type { Note, Part, RetrievalTrace } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../src/ui/Markdown';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));

import { NoteEditor } from '../src/drawer/NotesPanel';
import { dropDraft } from '../src/drawer/noteDraft';
import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { NoteAside } from '../src/notes/Aside';
import { paragraphRange } from '../src/notes/focus';
import { useUi } from '../src/state/ui';
import { CiteProvider, MD_COMPONENTS, noteNote } from '../src/thread/Citations';

const get = vi.mocked(api.get);
const put = vi.mocked(api.put);

const BODY = 'Prime the pump first.\n\nThe pump seal is replaced every 600 running hours.\n\nThen log it.';

const note = (over: Partial<Note> = {}): Note => ({
  id: 'not_1',
  notebook_id: 'nbk_1',
  kind: 'human',
  title: 'Pump notes',
  content_md: BODY,
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: '2026-11-22T09:00:00.000Z',
  updated_at: '2026-11-22T09:00:00.000Z',
  ...over,
});

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  put.mockResolvedValue(undefined);
  get.mockResolvedValue(undefined);
  dropDraft('not_1');
  queryClient.clear();
  queryClient.setQueryData(keys.notes('nbk_1'), [note()]);
  useUi.setState({ noteOpen: null, noteFocus: null });
});
afterEach(() => dropDraft('not_1'));

describe('finding the cited words', () => {
  it('takes the numbered paragraph when it still starts with the quote', () => {
    const r = paragraphRange(BODY, 2, 'The pump seal is replaced every 600 running hours.');
    expect(BODY.slice(r?.start, r?.end)).toBe('The pump seal is replaced every 600 running hours.');
  });

  it('follows the words when the paragraph moved, and falls back to the number when they are gone', () => {
    const moved = `A new line above.\n\n${BODY}`;
    const r = paragraphRange(moved, 2, 'The pump seal is replaced every 600 running hours.');
    expect(moved.slice(r?.start, r?.end)).toBe('The pump seal is replaced every 600 running hours.');
    const gone = 'One.\n\nTwo.\n\nThree.';
    const g = paragraphRange(gone, 2, 'Words nobody wrote.');
    expect(gone.slice(g?.start, g?.end)).toBe('Two.');
    expect(paragraphRange('', 3, 'x')).toBeNull();
  });
});

describe('a citation of a note paragraph', () => {
  const ref: Extract<Part, { type: 'citation_ref' }> = {
    type: 'citation_ref',
    marker: 1,
    chunk_id: 'note:not_1:2',
    source_id: 'not_1',
    char_start: 23,
    char_end: 73,
    quote: 'The pump seal is replaced every 600 running hours.',
    source_title: 'Pump notes',
    note_id: 'not_1',
    paragraph: 2,
  };
  const trace = {
    query: 'q',
    notebook_id: 'nbk_1',
    mode: 'hybrid',
    embedder: null,
    ms: 1,
    hits: [
      {
        marker: 1,
        kind: 'chunk',
        chunk_id: 'note:not_1:2',
        source_id: 'not_1',
        source_title: 'Pump notes',
        page: null,
        score: 1,
        rerank_score: null,
        ranks: { vector: null, text: null },
        cited: true,
      },
    ],
    invalid_markers: 0,
    grounded: true,
  } as RetrievalTrace;

  it('opens the note, not the source viewer, with the paragraph to show', async () => {
    useUi.setState({ viewer: null });
    wrap(
      <CiteProvider parts={[ref]} trace={trace}>
        <Markdown components={MD_COMPONENTS} plugins="thread">
          {'Seals are replaced every 600 hours [1](#cite-1).'}
        </Markdown>
      </CiteProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Source 1: Pump notes/ }));
    const s = useUi.getState();
    expect(s.noteOpen).toBe('not_1');
    expect(s.noteFocus).toMatchObject({
      noteId: 'not_1',
      paragraph: 2,
      quote: 'The pump seal is replaced every 600 running hours.',
    });
    expect(s.viewer).toBeNull();
    expect(s.drawerTab).toBe('notes');
  });

  it('says in words when the note changed or is gone', () => {
    expect(noteNote(undefined)).toBeNull();
    expect(noteNote({ state: 'current' } as never)).toBeNull();
    expect(noteNote({ state: 'changed' } as never)?.label).toBe('Note changed');
    expect(noteNote({ state: 'removed' } as never)?.label).toBe('Note deleted');
  });
});

describe('the note opens at the paragraph', () => {
  it('selects the cited words in the text box, once', async () => {
    useUi.getState().openNote('not_1', {
      paragraph: 2,
      quote: 'The pump seal is replaced every 600 running hours.',
    });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const box = (await screen.findByRole('textbox', { name: 'Note' })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.selectionEnd).toBeGreaterThan(box.selectionStart));
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe(
      'The pump seal is replaced every 600 running hours.',
    );
    // Looking changes nothing and asks for nothing; the one-time focus is spent.
    expect(put).not.toHaveBeenCalled();
    expect(useUi.getState().noteFocus).toBeNull();
  });

  it('opens a note nobody pointed at with nothing selected', async () => {
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const box = (await screen.findByRole('textbox', { name: 'Note' })) as HTMLTextAreaElement;
    expect(box.selectionEnd).toBe(box.selectionStart);
  });
});

describe('Propose as memory', () => {
  const select = (box: HTMLTextAreaElement, words: string) => {
    const start = box.value.indexOf(words);
    box.setSelectionRange(start, start + words.length);
    fireEvent.select(box);
  };

  it('offers itself only when words are selected, and sends those words, from this window', async () => {
    const post = vi.mocked(api.post);
    post.mockReset();
    post.mockResolvedValue({ result: 'proposed', proposal_id: 'mpr_1', file: 'PROJECTS/x.md', text: 'x' });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const box = (await screen.findByRole('textbox', { name: 'Note' })) as HTMLTextAreaElement;
    expect(screen.queryByRole('button', { name: 'Propose as memory' })).toBeNull();
    select(box, 'The pump seal is replaced every 600 running hours.');
    fireEvent.click(await screen.findByRole('button', { name: 'Propose as memory' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/not_1/memory', {
        selection: 'The pump seal is replaced every 600 running hours.',
      }),
    );
  });

  it('says what Core said when it refuses, and keeps the note as it was', async () => {
    const { ApiCallError } = await import('../src/lib/api');
    const post = vi.mocked(api.post);
    post.mockReset();
    post.mockRejectedValue(
      new ApiCallError(422, {
        error: {
          code: 'note.memory_passage_too_long',
          title: 'That passage is too long to remember as one thing',
          hint: 'Select the sentence you mean, and propose that.',
        },
      } as never),
    );
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const box = (await screen.findByRole('textbox', { name: 'Note' })) as HTMLTextAreaElement;
    select(box, 'Prime the pump first.');
    fireEvent.click(await screen.findByRole('button', { name: 'Propose as memory' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(put).not.toHaveBeenCalled();
    expect(box.value).toBe(BODY);
  });
});

describe('who may read the notes as a source', () => {
  const briefing = {
    note: note(),
    tags: [],
    version: 'a'.repeat(40),
    path: 'pumps/pump-notes--not_1.md',
    links: [],
    backlinks: [],
    history: [],
    comments: [],
    suggestions: [],
    changed_outside: false,
    inbox: false,
    agent_edits: 'suggest',
    provenance: 'you',
  } as never;

  it('starts on this notebook, and a change is sent from your window alone', async () => {
    get.mockImplementation(async (path: string) =>
      path.startsWith('/notebooks/nbk_1/note-settings')
        ? { agent_edits: 'suggest', context: 'own' }
        : undefined,
    );
    wrap(
      <NoteAside
        note={note()}
        briefing={briefing}
        pending={0}
        anchor={null}
        composing={false}
        onCompose={() => {}}
        onClearAnchor={() => {}}
        onReview={() => {}}
      />,
    );
    const own = await screen.findByRole('radio', { name: 'This notebook' });
    await waitFor(() => expect(own).toBeChecked());
    expect(screen.getByText(/Answers in this notebook can read your notes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'And linked ones' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/notebooks/nbk_1/note-settings', { context: 'linked' }),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/notebooks/nbk_1/note-settings', { context: 'off' }),
    );
  });
});
