/**
 * ------------------------------------------------------------------
 *  Title    |  A note is never written over newer text
 *  Ref      |  NB3 (docs/errors.md: note.stale_revision)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The note editor saves from the revision it was shown;
 *           |  when Core refuses because the note has newer text it
 *           |  shows a merge that keeps both texts; and when a save
 *           |  fails the draft stays, in the editor and for next time.
 *  How      |  NoteEditor with Core's PATCH answered by hand.
 * ------------------------------------------------------------------
 */

import type { Note } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  render as baseRender,
  fireEvent,
  type RenderOptions,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { NoteEditor } from '../src/drawer/NotesPanel';
import { dropDraft, readDraft } from '../src/drawer/noteDraft';
import { ApiCallError, api, localError } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { useNotify } from '../src/state/notify';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const patch = vi.mocked(api.patch);

// The editor reads what waits beside the note (NK2a: suggestions, comments), so it needs the query client.
const render = (ui: ReactElement, opts?: Omit<RenderOptions, 'wrapper'>) =>
  baseRender(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    ...opts,
  });

const note = (over: Partial<Note> = {}): Note => ({
  id: 'not_1',
  notebook_id: 'nbk_1',
  kind: 'human',
  title: 'Idea',
  content_md: 'Prime first',
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: '2026-10-28T09:00:00.000Z',
  updated_at: '2026-10-28T09:00:00.000Z',
  ...over,
});

/** Core's refusal of a stale save, carrying the note as it is. */
const stale = (current: Note) =>
  new ApiCallError(409, {
    error: {
      ...localError('note.stale_revision', 'This note changed while you were editing it', 'Merge.', 't')
        .error,
      context: { note: current, base_revision: 1, current_revision: current.revision },
    },
  });

const box = () => screen.getByRole('textbox', { name: 'Note' }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
/** The debounce is 800 ms; a save is sent a moment after. */
const sent = () => waitFor(() => expect(patch).toHaveBeenCalled(), { timeout: 3000 });

beforeEach(() => {
  patch.mockReset();
  dropDraft('not_1');
  queryClient.setQueryData(keys.notes('nbk_1'), [note()]);
  useNotify.getState().clear();
});
afterEach(() => dropDraft('not_1'));

describe('the note editor (NB3)', () => {
  it('saves from the revision it was shown, then from the one that save made', async () => {
    patch.mockResolvedValueOnce(note({ revision: 2, content_md: 'Prime first, then steam' }));
    render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    type('Prime first, then steam');
    expect(screen.getByText('Saving')).toBeInTheDocument();
    await sent();
    expect(patch).toHaveBeenLastCalledWith('/notes/not_1', {
      title: 'Idea',
      content_md: 'Prime first, then steam',
      base_revision: 1,
    });
    expect(await screen.findByText('Saved')).toBeInTheDocument();

    patch.mockResolvedValueOnce(note({ revision: 3, content_md: 'Prime first, then steam, then serve' }));
    type('Prime first, then steam, then serve');
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(patch).toHaveBeenLastCalledWith('/notes/not_1', {
      title: 'Idea',
      content_md: 'Prime first, then steam, then serve',
      base_revision: 2,
    });
  });

  it('shows a merge of both texts when Core refuses, and writes nothing over the newer one', async () => {
    const newer = note({
      revision: 2,
      content_md: 'Heat the pan first',
      updated_at: '2026-10-28T09:05:00.000Z',
    });
    patch.mockRejectedValueOnce(stale(newer));
    render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    type('Prime the pump first');
    await preloadLazyHosts();
    const merge = await screen.findByRole('alert');
    expect(merge).toHaveTextContent('This note changed while you were writing');

    // Both texts are on screen, each under its own name, and the default keeps both.
    const part = screen.getByRole('group', { name: /both of you changed this/ });
    expect(within(part).getByText('Heat the pan first')).toBeInTheDocument();
    expect(within(part).getByText('Prime the pump first')).toBeInTheDocument();
    expect(within(part).getByRole('radio', { name: /Keep both/ })).toBeChecked();
    // The draft is kept while you decide.
    expect(readDraft('not_1')).toMatchObject({ body: 'Prime the pump first', base: { revision: 1 } });
    // Only the one refused save was sent: the newer text was never replaced.
    expect(patch).toHaveBeenCalledTimes(1);

    patch.mockResolvedValueOnce(
      note({ revision: 3, content_md: 'Heat the pan first\nPrime the pump first' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save merged note' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    // The merged text is saved against the newer revision, so it cannot overwrite anything either.
    expect(patch).toHaveBeenLastCalledWith('/notes/not_1', {
      title: 'Idea',
      content_md: 'Heat the pan first\nPrime the pump first',
      base_revision: 2,
    });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(box().value).toBe('Heat the pan first\nPrime the pump first');
    expect(readDraft('not_1')).toBeNull();
  });

  it('takes what only one side changed without asking, and asks only about the rest', async () => {
    const base = note({ content_md: 'One\nTwo\nThree' });
    const newer = note({ revision: 2, content_md: 'One\nTwo\nThree\nFour (from the agent)' });
    patch.mockRejectedValueOnce(stale(newer));
    render(<NoteEditor note={base} notebookId="nbk_1" onClose={() => {}} />);
    type('One (mine)\nTwo\nThree');
    await preloadLazyHosts();
    await screen.findByRole('alert');
    expect(screen.getByText(/Your changes and the newer text fit together/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /both of you changed this/ })).not.toBeInTheDocument();
    patch.mockResolvedValueOnce(note({ revision: 3 }));
    fireEvent.click(screen.getByRole('button', { name: 'Save merged note' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch).toHaveBeenLastCalledWith(
      '/notes/not_1',
      expect.objectContaining({
        content_md: 'One (mine)\nTwo\nThree\nFour (from the agent)',
        base_revision: 2,
      }),
    );
  });

  it('the newer text can be taken instead, and Undo brings the merge back', async () => {
    const newer = note({ revision: 2, content_md: 'Heat the pan first' });
    patch.mockRejectedValueOnce(stale(newer));
    render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    type('Prime the pump first');
    await preloadLazyHosts();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Use the newer text' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(box().value).toBe('Heat the pan first');
    expect(readDraft('not_1')).toBeNull();
    const toast = useNotify.getState().toasts.find((t) => t.undo);
    expect(toast?.title).toBe('Kept the newer text');
    act(() => toast?.undo?.());
    await preloadLazyHosts();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(readDraft('not_1')?.body).toBe('Prime the pump first');
  });

  it('keeps the draft when a save fails, says so, and sends it again on Try again', async () => {
    patch.mockRejectedValueOnce(new TypeError('offline'));
    const { unmount } = render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    type('Draft that must not be lost');
    expect(await screen.findByText('Not saved', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/Your text is kept here/)).toBeInTheDocument();
    expect(box().value).toBe('Draft that must not be lost');
    // No toast: the editor says it beside the title.
    expect(useNotify.getState().history).toHaveLength(0);
    // It does not keep trying on its own.
    await new Promise((r) => setTimeout(r, 1200));
    expect(patch).toHaveBeenCalledTimes(1);

    // Closed and opened again, the words are still there.
    unmount();
    expect(readDraft('not_1')?.body).toBe('Draft that must not be lost');
    patch.mockResolvedValueOnce(note({ revision: 2, content_md: 'Draft that must not be lost' }));
    render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    expect(box().value).toBe('Draft that must not be lost');
    expect(await screen.findByText('Saved', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(readDraft('not_1')).toBeNull();
  });

  it('shows a note that changed under a clean editor as it is now', async () => {
    const { rerender } = render(<NoteEditor note={note()} notebookId="nbk_1" onClose={() => {}} />);
    expect(box().value).toBe('Prime first');
    rerender(
      <NoteEditor
        note={note({ revision: 2, content_md: 'Prime first (the agent added this)' })}
        notebookId="nbk_1"
        onClose={() => {}}
      />,
    );
    await waitFor(() => expect(box().value).toBe('Prime first (the agent added this)'));
    expect(patch).not.toHaveBeenCalled();
  });
});
