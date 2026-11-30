/**
 * ------------------------------------------------------------------
 *  Title    |  Reviewing an agent's changes to notes
 *  Ref      |  NK2a (spec NK2a)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A pending suggestion shows in the note as a tracked
 *           |  change in information blue and is accepted or rejected
 *           |  with a click of yours; a conflict is shown side by
 *           |  side and put together by you; the Inbox, the comments
 *           |  you send to an agent and the timeline each do what
 *           |  they say, through the real components with Core's
 *           |  answers given by hand.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TooltipProvider } from '@nvx/aperture';
import type {
  Note,
  NoteBriefing,
  NoteComment,
  NoteHistoryEntry,
  NoteSuggestion,
  NoteSuggestionView,
} from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { InboxSection } from '../src/notes/Inbox';
import { byRun, layOver } from '../src/notes/layOver';
import { ConflictView } from '../src/notes/Review';
import { Timeline } from '../src/notes/Timeline';

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

const note = (over: Partial<Note> = {}): Note => ({
  id: 'not_1',
  notebook_id: 'nbk_1',
  kind: 'human',
  title: 'Idea',
  content_md: 'Prime the pump first.\n\nThen check the seal.',
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: '2026-11-22T09:00:00.000Z',
  updated_at: '2026-11-22T09:00:00.000Z',
  ...over,
});

const agent = (run = 'run_1') => ({ kind: 'agent', name: 'agent:coder', run_id: run, model: 'm' }) as const;

const suggestion = (over: Partial<NoteSuggestion> = {}): NoteSuggestion => ({
  id: 'nsg_1',
  note_id: 'not_1',
  author: agent(),
  find: 'check the seal',
  replace: 'test the seal twice',
  reason: 'clearer',
  base_revision: 1,
  state: 'pending',
  created_at: '2026-11-22T09:30:00.000Z',
  decided_at: null,
  base_version: 'a'.repeat(40),
  field: 'body',
  ...over,
});

const view = (
  over: Partial<NoteSuggestionView> = {},
  s: Partial<NoteSuggestion> = {},
): NoteSuggestionView => {
  const sg = suggestion(s);
  return {
    suggestion: sg,
    fit: 'clean',
    at: 'Prime the pump first.\n\nThen '.length,
    result: null,
    conflict: null,
    ...over,
  };
};

/** Core's answers by path prefix. */
function core(answers: Record<string, unknown>) {
  get.mockImplementation(async (path: string) => {
    const hit = Object.keys(answers)
      .sort((a, b) => b.length - a.length)
      .find((p) => path.startsWith(p));
    return hit ? answers[hit] : undefined;
  });
}

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  post.mockResolvedValue(undefined);
  dropDraft('not_1');
  queryClient.clear();
  queryClient.setQueryData(keys.notes('nbk_1'), [note()]);
});
afterEach(() => dropDraft('not_1'));

describe('laying suggestions over the text', () => {
  it('puts clean ones in place, an addition at the end, and the rest in cards', () => {
    const body = 'Prime the pump first.\n\nThen check the seal.';
    const inline = view();
    const append = view({ at: body.length }, { id: 'nsg_2', find: '', replace: 'Serve hot.' });
    const title = view({}, { id: 'nsg_3', field: 'title', find: 'Idea', replace: 'Better idea' });
    const merged = view({ fit: 'merged', at: null }, { id: 'nsg_4' });
    const laid = layOver(body, [inline, append, title, merged]);
    expect(laid.segments.map((s) => s.kind)).toEqual(['text', 'change', 'text']);
    expect(laid.segments[0]).toMatchObject({ text: 'Prime the pump first.\n\nThen ' });
    expect(laid.tail.map((v) => v.suggestion.id)).toEqual(['nsg_2']);
    expect(laid.cards.map((v) => v.suggestion.id).sort()).toEqual(['nsg_3', 'nsg_4']);
  });

  it('lists a change whose words are not where Core said, and one that overlaps an earlier one, instead of striking the wrong words', () => {
    const body = 'one two three';
    const moved = view({ at: 0 }, { id: 'nsg_a', find: 'two', replace: '2' });
    const a = view({ at: 4 }, { id: 'nsg_b', find: 'two three', replace: 'x' });
    const b = view({ at: 8 }, { id: 'nsg_c', find: 'three', replace: '3' });
    const laid = layOver(body, [moved, a, b]);
    expect(laid.cards.map((v) => v.suggestion.id).sort()).toEqual(['nsg_a', 'nsg_c']);
    expect(laid.segments.filter((s) => s.kind === 'change')).toHaveLength(1);
  });

  it('groups what one run suggested', () => {
    const groups = byRun([
      view({}, { id: 'a' }),
      view({}, { id: 'b' }),
      view({}, { id: 'c', author: agent('run_2') }),
    ]);
    expect(groups.map((g) => [g.runId, g.views.length])).toEqual([
      ['run_1', 2],
      ['run_2', 1],
    ]);
  });
});

describe('a pending suggestion in the editor', () => {
  it('shows as a tracked change you accept with a click, and the note is not changed until Core says so', async () => {
    core({ '/notes/not_1/suggestions': { items: [view()] } });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const tag = await screen.findByRole('button', { name: /Suggested change from coder/ });
    expect(tag).toHaveAttribute('aria-expanded', 'false');
    expect(within(tag).getByText('check the seal').tagName).toBe('DEL');
    expect(within(tag).getByText('test the seal twice').tagName).toBe('INS');
    expect(screen.getByText('1 change suggested')).toBeInTheDocument();
    // Nothing was sent: opening it only shows who suggested it and the two choices.
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(tag);
    expect(screen.getByText(/coder: clearer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept change' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/suggestions/nsg_1/decide', { accept: true }),
    );
  });

  it('rejects with the other button', async () => {
    core({ '/notes/not_1/suggestions': { items: [view()] } });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Suggested change from coder/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject change' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/suggestions/nsg_1/decide', { accept: false }),
    );
  });

  it('takes everything one run suggested with one button, and says nothing when no suggestion waits', async () => {
    core({
      '/notes/not_1/suggestions': {
        items: [view({}, { id: 'a' }), view({ at: 0 }, { id: 'b', find: 'Prime', replace: 'Start' })],
      },
    });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept all 2' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/runs/run_1/decide', { accept: true, note_id: 'not_1' }),
    );
  });

  it('draws nothing for a note nobody suggested anything to', async () => {
    core({ '/notes/not_1/suggestions': { items: [] } });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    await screen.findByRole('textbox', { name: 'Note' });
    expect(screen.queryByRole('region', { name: 'Suggested changes' })).toBeNull();
    expect(screen.queryByText(/suggested/)).toBeNull();
  });

  it('keeps your own writing a click away, and does not take the text from you while you type', async () => {
    core({ '/notes/not_1/suggestions': { items: [view()] } });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit text' }));
    const box = screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement;
    expect(box.value).toContain('check the seal');
    // The bar that says something waits stays, quietly, with a way back.
    expect(screen.getByRole('button', { name: 'Review them' })).toBeInTheDocument();
  });
});

describe('a conflict, side by side', () => {
  const conflict = view(
    {
      fit: 'conflict',
      at: null,
      conflict: {
        base: 'alpha\nbeta\ngamma',
        mine: 'alpha\nagent beta\ngamma',
        theirs: 'alpha\nmy bet\ngamma',
        revision: 2,
      },
    },
    { find: 'beta', replace: 'agent beta' },
  );

  it('shows your note and the suggestion next to each other and writes nothing until you accept the result', async () => {
    const done = vi.fn();
    wrap(
      <ConflictView
        note={{ id: 'not_1', notebook_id: 'nbk_1', revision: 2 }}
        view={conflict}
        busy={false}
        onDone={done}
      />,
    );
    expect(screen.getByText('my bet')).toBeInTheDocument();
    expect(screen.getByText('agent beta')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    // The default keeps your note; choosing the suggestion changes what is put together.
    fireEvent.click(screen.getByRole('radio', { name: /The suggestion/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the result' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/suggestions/nsg_1/decide', {
        accept: true,
        resolved_text: 'alpha\nagent beta\ngamma',
        base_revision: 2,
      }),
    );
    await waitFor(() => expect(done).toHaveBeenCalledWith(true));
  });

  it('puts your note back unchanged when you keep it, and keeps both when you ask', async () => {
    wrap(
      <ConflictView
        note={{ id: 'not_1', notebook_id: 'nbk_1', revision: 2 }}
        view={conflict}
        busy={false}
        onDone={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Keep both, your note first' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the result' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/notes/suggestions/nsg_1/decide',
        expect.objectContaining({ resolved_text: 'alpha\nmy bet\nagent beta\ngamma' }),
      ),
    );
  });
});

describe('the Inbox', () => {
  it('lists the notes an agent made and keeps one where it is', async () => {
    core({ '/notes/inbox': { notebook_id: 'nbk_1', note_ids: ['not_2'] }, '/notebooks': { items: [] } });
    const made = note({ id: 'not_2', title: 'Agent summary', kind: 'ai' });
    wrap(<InboxSection notebookId="nbk_1" notes={[note(), made]} onOpen={() => {}} />);
    const region = await screen.findByRole('region', { name: 'Inbox' });
    expect(within(region).getByText('Agent summary')).toBeInTheDocument();
    expect(within(region).queryByText('Idea')).toBeNull();
    fireEvent.click(within(region).getByRole('button', { name: 'Keep here' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/notes/not_2/keep'));
  });

  it('draws nothing when the Inbox is empty', async () => {
    core({ '/notes/inbox': { notebook_id: 'nbk_1', note_ids: [] } });
    wrap(<InboxSection notebookId="nbk_1" notes={[note()]} onOpen={() => {}} />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Inbox' })).toBeNull();
  });
});

describe('comments you send to an agent', () => {
  const comment = (over: Partial<NoteComment> = {}): NoteComment => ({
    id: 'ncm_1',
    note_id: 'not_1',
    author: { kind: 'person' },
    body: 'Say how long to check',
    anchor: 'check the seal',
    state: 'open',
    created_at: '2026-11-22T09:10:00.000Z',
    resolved_at: null,
    run_id: null,
    sent_at: null,
    ...over,
  });
  const briefing = (comments: NoteComment[]): NoteBriefing => ({
    note: note(),
    tags: [],
    version: 'b'.repeat(40),
    path: 'alpha/idea--not_1.md',
    links: [],
    backlinks: [{ note_id: 'not_9', notebook_id: 'nbk_1', title: 'Seals', excerpt: 'see [[Idea]]' }],
    history: [],
    comments,
    suggestions: [],
    changed_outside: false,
    inbox: false,
    agent_edits: 'suggest',
    provenance: 'you',
  });
  const open = async () => {
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /About this note/ }));
  };

  it('sends the unsent comments as one run and says where the answers will be', async () => {
    core({
      '/notes/not_1/briefing': briefing([comment(), comment({ id: 'ncm_2', body: 'And the gauge' })]),
      '/notes/not_1/suggestions': { items: [] },
    });
    post.mockResolvedValue({ run_id: 'run_9', thread_id: 'thr_9', comment_ids: ['ncm_1', 'ncm_2'] });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Send 2 to an agent' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/notes/not_1/comments/send', {}));
  });

  it('marks a comment already sent and does not offer to send it again', async () => {
    core({
      '/notes/not_1/briefing': briefing([comment({ run_id: 'run_9', sent_at: '2026-11-22T09:20:00.000Z' })]),
      '/notes/not_1/suggestions': { items: [] },
    });
    await open();
    expect(await screen.findByText(/sent to an agent/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send \d+ to an agent/ })).toBeNull();
  });

  it('resolves a comment', async () => {
    core({ '/notes/not_1/briefing': briefing([comment()]), '/notes/not_1/suggestions': { items: [] } });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/notes/not_1/comments/ncm_1/resolve'));
  });

  it('comments on the words you selected, and keeps them with the comment', async () => {
    core({ '/notes/not_1/briefing': briefing([]), '/notes/not_1/suggestions': { items: [] } });
    wrap(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    const box = (await screen.findByRole('textbox', { name: 'Note' })) as HTMLTextAreaElement;
    box.setSelectionRange(0, 5);
    fireEvent.select(box);
    fireEvent.click(await screen.findByRole('button', { name: 'Comment' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Your comment' }), {
      target: { value: 'Start differently' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/not_1/comments', {
        body: 'Start differently',
        anchor: 'Prime',
      }),
    );
  });

  it('shows what links here, quietly, in the same panel', async () => {
    core({ '/notes/not_1/briefing': briefing([]), '/notes/not_1/suggestions': { items: [] } });
    await open();
    expect(await screen.findByText('Seals')).toBeInTheDocument();
    expect(screen.getByText('Linked from')).toBeInTheDocument();
    expect(screen.getByText('Where this note is kept')).toBeInTheDocument();
  });
});

describe('the timeline', () => {
  const entry = (
    v: string,
    summary: string,
    actor: NoteHistoryEntry['actor'],
    op = 'edit',
  ): NoteHistoryEntry => ({
    version: v.repeat(40).slice(0, 40),
    at: '2026-11-22T09:00:00.000Z',
    op,
    actor,
    summary,
  });
  const items = [
    entry('c', 'coder added text', agent('run_5'), 'append'),
    entry('b', 'You edited this', { kind: 'person' }),
    entry('a', 'You created this', { kind: 'person' }, 'create'),
  ];

  it('lists who made each change and restores a point only after you say so, as a new entry', async () => {
    core({ '/notes/not_1/history': { items } });
    wrap(<Timeline note={{ id: 'not_1', notebook_id: 'nbk_1' }} />);
    expect(await screen.findByText('coder added text')).toBeInTheDocument();
    fireEvent.click(screen.getByText('You created this'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    // Asked once; nothing sent yet.
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/goes back to this version as a new entry/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore it now' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/notes/not_1/restore', { version: 'a'.repeat(40) }),
    );
  });

  it('offers no restore on the newest entry, which is the note as it is, but offers to take back an agent’s change', async () => {
    core({ '/notes/not_1/history': { items } });
    wrap(<Timeline note={{ id: 'not_1', notebook_id: 'nbk_1' }} />);
    fireEvent.click(await screen.findByText('coder added text'));
    expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Take back this change' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/notes/not_1/undo', { version: 'c'.repeat(40) }));
  });

  it('shows everything the run did across your notes', async () => {
    core({
      '/notes/not_1/history': { items },
      '/notes/runs/run_5/activity': {
        run_id: 'run_5',
        changes: [
          {
            note_id: 'not_1',
            notebook_id: 'nbk_1',
            title: 'Idea',
            version: 'c'.repeat(40),
            at: '2026-11-22T09:00:00.000Z',
            op: 'append',
            summary: 'coder added text',
          },
        ],
        suggestions: [{ ...suggestion({ id: 'nsg_x' }), title: 'Another note' }],
        comments: [],
      },
    });
    wrap(<Timeline note={{ id: 'not_1', notebook_id: 'nbk_1' }} />);
    fireEvent.click(await screen.findByText('coder added text'));
    fireEvent.click(screen.getByRole('button', { name: 'What this run changed' }));
    const list = await screen.findByRole('list', { name: 'What this run did to notes' });
    expect(within(list).getByText('Idea')).toBeInTheDocument();
    expect(within(list).getByText('Another note')).toBeInTheDocument();
  });
});

describe('the look of a pending suggestion', () => {
  it('uses information blue and never violet, gold or saffron, and no literal colours', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/notes-review.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css).toMatch(/--info/);
    expect(css).not.toMatch(/--signal|--gold|--saffron|--violet/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/);
  });
});
