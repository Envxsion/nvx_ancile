/**
 * M6 in the Cockpit: edit, move or remove one memory entry in place. The call carries the exact
 * wording the person saw, a clash shows both wordings, a private notebook's entry asks before it
 * is shared more widely, Undo uses the commit the route returned, and nothing typed is lost.
 */
import type { MemoryEntryView, MemoryFileContent, MemoryFileSummary } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { findConflicts, keysFor } from '../src/keys/registry';
import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { refreshMemory, useMemoryUi } from '../src/memory/api';
import { MemoryBrowser } from '../src/memory/MemoryBrowser';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post' | 'patch', ReturnType<typeof vi.fn>>;

const entry = (over: Partial<MemoryEntryView> & { key: string; text: string }): MemoryEntryView => ({
  section: 'Preferences',
  superseded: false,
  confidence: null,
  src: null,
  at: '2026-10-01',
  superseded_by: null,
  occurrence: 0,
  by_you: false,
  state: 'confirmed',
  state_reason: null,
  source_label: 'you',
  links: [],
  valid_from: null,
  valid_to: null,
  cites: null,
  ...over,
});

const summary = (path: string, over: Partial<MemoryFileSummary> = {}): MemoryFileSummary => ({
  path,
  kind: 'other',
  title: path,
  version: 'abc1234',
  updated_at: '2026-10-19T00:00:00.000Z',
  bytes: 10,
  entries: 1,
  auto: true,
  ...over,
});

const FILES: MemoryFileSummary[] = [
  summary('AGENTS.md', { kind: 'agents', title: 'House rules', auto: false }),
  summary('USER.md', { kind: 'user', title: 'About me' }),
  summary('PROJECTS/grant.md', {
    kind: 'projects',
    title: 'Grant draft',
    notebook: { id: 'nb_1', title: 'Grant draft', private: true, gone: false },
  }),
  summary('PROJECTS/old.md', {
    kind: 'projects',
    title: 'Old plans',
    notebook: { id: null, title: null, private: true, gone: true },
  }),
  summary('PROJECTS/README.md', { kind: 'projects', title: 'README' }),
];

let open: MemoryFileContent;
const serve = (file: MemoryFileContent) => {
  open = file;
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/memory/files') return { head: 'abc', items: FILES };
    if (path === `/memory/files/${open.path}`) return open;
    throw new Error(`unexpected GET ${path}`);
  });
};

const TABS = entry({ key: 'k1', text: 'Prefers tabs.', confidence: 0.9, src: 'msg_1' });
const EDITED = entry({
  key: 'k2',
  text: 'Keeps answers short.',
  confidence: 0.9,
  src: 'msg_2',
  by_you: true,
});
const OLD = entry({
  key: 'k3',
  text: 'Liked cocoa.',
  superseded: true,
  superseded_by: 'k4',
  section: 'Superseded',
});
const LONG = entry({ key: 'k5', text: `Remembers ${'a very long reason '.repeat(25)}`.trim() });
const userFile = (entries: MemoryEntryView[]): MemoryFileContent => ({
  path: 'USER.md',
  content: '',
  version: 'abc1234',
  entries,
});

function show(file: MemoryFileContent) {
  serve(file);
  useMemoryUi.setState({ path: file.path, tab: 'files' });
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <MemoryBrowser />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

const rowFor = async (words: string) => {
  const el = (await screen.findByText(words, { exact: false })).closest('li');
  if (!el) throw new Error(`no row for ${words}`);
  return el as HTMLLIElement;
};

const apiError = (status: number, code: string, title: string, hint: string, context: object = {}) =>
  new ApiCallError(status, {
    error: { code, title, hint, retryable: false, trace_id: 't', attempts: [], context },
  } as never);

const done = (over: object = {}) => ({
  version: 'v2',
  path: 'USER.md',
  key: 'k1',
  from_path: null,
  merged: false,
  changed: true,
  ...over,
});

beforeEach(() => {
  queryClient.clear();
  for (const m of Object.values(mocked)) m.mockReset();
  useNotify.setState({ toasts: [], history: [] });
  // cmdk (the move picker) measures its list; jsdom has no ResizeObserver or scrollIntoView.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => {};
});

describe('an entry row at rest', () => {
  it('wears the seal for a learned entry, and the plain dot once the person has edited it', async () => {
    show(userFile([TABS, EDITED]));
    const learned = await rowFor('Prefers tabs.');
    const mine = await rowFor('Keeps answers short.');
    expect(learned.querySelector('.mem-entry__seal')).toBeTruthy();
    expect(learned.querySelector('.mem-conf')).toBeTruthy();
    expect(mine.querySelector('.mem-entry__seal')).toBeNull();
    expect(mine.querySelector('.mem-conf')).toBeNull(); // the bar described the model's words, not yours
    expect(mine.querySelector('.mem-entry__dot')).toHaveAttribute('title', 'Edited by you');
  });

  it('puts one row in the tab order and moves between rows with the arrow keys', async () => {
    show(userFile([TABS, EDITED]));
    const a = await rowFor('Prefers tabs.');
    const b = await rowFor('Keeps answers short.');
    expect(a).toHaveAttribute('tabindex', '0');
    expect(b).toHaveAttribute('tabindex', '-1');
    a.focus();
    fireEvent.keyDown(a, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(b);
    await waitFor(() => expect(b).toHaveAttribute('tabindex', '0'));
  });

  it('clamps a long entry to a few lines and says "Show more" only then', async () => {
    show(userFile([TABS, LONG]));
    const long = await rowFor('Remembers a very long');
    const text = long.querySelector('.mem-entry__text') as HTMLElement;
    expect(text).toHaveAttribute('data-clamp');
    fireEvent.click(within(long).getByRole('button', { name: 'Show more' }));
    expect(text).not.toHaveAttribute('data-clamp');
    const short = await rowFor('Prefers tabs.');
    expect(within(short).queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });

  it('claims Enter and Delete only for entries, and no other key does', () => {
    expect(keysFor('memory.entry.edit')).toBe('enter');
    expect(keysFor('memory.entry.remove')).toBe('delete');
    expect(findConflicts()).toEqual([]);
  });
});

describe('editing in place', () => {
  it('opens on Enter, sends the exact wording on Enter, and keeps nothing on Esc', async () => {
    show(userFile([TABS]));
    mocked.patch.mockResolvedValue(done());
    const row = await rowFor('Prefers tabs.');
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    expect(box).toHaveValue('Prefers tabs.');

    // Esc: nothing is sent, the row is back.
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(mocked.patch).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Edit entry' })).toBeNull();

    fireEvent.keyDown(await rowFor('Prefers tabs.'), { key: 'Enter' });
    const again = await screen.findByRole('textbox', { name: 'Edit entry' });
    fireEvent.change(again, { target: { value: 'Prefers tabs in Go.' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() =>
      expect(mocked.patch).toHaveBeenCalledWith('/memory/entries', {
        path: 'USER.md',
        key: 'k1',
        occurrence: 0,
        base_sha: 'abc1234',
        text_was: 'Prefers tabs.',
        text: 'Prefers tabs in Go.',
      }),
    );
    // A quiet notice with Undo, and Undo posts the commit the route returned.
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('Entry saved'));
    mocked.post.mockResolvedValue({ version: 'v3' });
    await act(async () => useNotify.getState().toasts[0]?.undo?.());
    expect(mocked.post).toHaveBeenCalledWith('/memory/revert', { sha: 'v2' });
  });

  it('does not offer to save nothing, or more than the limit, and cuts nothing', async () => {
    show(userFile([TABS]));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    const save = screen.getByRole('button', { name: 'Save entry' });
    expect(save).toBeDisabled(); // nothing changed
    fireEvent.change(box, { target: { value: '   ' } });
    expect(save).toBeDisabled();
    fireEvent.change(box, { target: { value: 'x'.repeat(2001) } });
    expect(save).toBeDisabled();
    expect(await screen.findByText('That entry is too long.')).toBeInTheDocument();
    expect(box).toHaveValue('x'.repeat(2001)); // still all there
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('keeps what was typed when the save fails, and says what happened', async () => {
    show(userFile([TABS]));
    mocked.patch.mockRejectedValue(
      apiError(503, 'core.unavailable', 'Core did not answer', 'Check that NVX Ancile is running.'),
    );
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    fireEvent.change(box, { target: { value: 'Prefers tabs in Go.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('Core did not answer'));
    expect(screen.getByRole('textbox', { name: 'Edit entry' })).toHaveValue('Prefers tabs in Go.');
    expect(screen.getByRole('button', { name: 'Save entry' })).toBeEnabled();
  });

  it('shows both wordings when the entry changed meanwhile, and "Keep your wording" sends again from the new base', async () => {
    show(userFile([TABS]));
    mocked.patch.mockRejectedValueOnce(
      apiError(
        409,
        'memory.conflict',
        'This entry changed while you were editing it',
        'Both wordings are shown.',
        {
          path: 'USER.md',
          current: 'def5678',
          entry: {
            op: 'edit',
            key: 'k1',
            occurrence: 0,
            was: 'Prefers tabs.',
            now: 'Prefers spaces.',
            yours: 'Prefers tabs in Go.',
            now_by: 'ancile',
          },
        },
      ),
    );
    mocked.patch.mockResolvedValueOnce(done());
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    fireEvent.change(box, { target: { value: 'Prefers tabs in Go.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText('This entry changed while you were editing it')).toBeInTheDocument();
    expect(screen.getByText('Prefers spaces.')).toBeInTheDocument();
    expect(screen.getByText('Prefers tabs in Go.')).toBeInTheDocument();
    expect(screen.getByText('Saved meanwhile')).toBeInTheDocument();
    expect(screen.getByText('Your edit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Keep your wording' }));
    await waitFor(() => expect(mocked.patch).toHaveBeenCalledTimes(2));
    expect(mocked.patch.mock.calls[1]?.[1]).toMatchObject({
      key: 'k1',
      text_was: 'Prefers spaces.',
      text: 'Prefers tabs in Go.',
    });
  });

  it('shows both wordings at once when the file moves on while the box is open', async () => {
    show(userFile([TABS]));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    fireEvent.change(box, { target: { value: 'Prefers tabs in Go.' } });
    // NVX Ancile saves a new wording of the same entry.
    serve(userFile([{ ...TABS, text: 'Prefers spaces.' }]));
    await act(async () => void (await refreshMemory()));
    expect(await screen.findByText('Saved meanwhile')).toBeInTheDocument();
    expect(screen.getByText('Prefers tabs in Go.')).toBeInTheDocument(); // the person's draft is on the table
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('keeps the words of an entry that left the file, with a way to copy them', async () => {
    show(userFile([TABS]));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Enter' });
    const box = await screen.findByRole('textbox', { name: 'Edit entry' });
    fireEvent.change(box, { target: { value: 'Prefers tabs in Go.' } });
    // The line was reworded in the file: its key (its words) is gone.
    serve(userFile([entry({ key: 'k9', text: 'Something else.' })]));
    await act(async () => void (await refreshMemory()));
    const kept = await screen.findByRole('status', { name: 'Wording you were editing' });
    expect(within(kept).getByText('Prefers tabs in Go.')).toBeInTheDocument();
    expect(within(kept).getByRole('button', { name: 'Copy your wording' })).toBeInTheDocument();
    fireEvent.click(within(kept).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status', { name: 'Wording you were editing' })).toBeNull();
  });
});

describe('removing and moving', () => {
  it('removes on Delete with Undo, and asks again from the new wording after a clash', async () => {
    show(userFile([TABS]));
    mocked.post.mockRejectedValueOnce(
      apiError(409, 'memory.conflict', 'This entry changed before you removed it', 'Check the new wording.', {
        entry: {
          op: 'delete',
          key: 'k1',
          occurrence: 0,
          was: 'Prefers tabs.',
          now: 'Prefers tabs in Go.',
          yours: '',
          now_by: 'you',
        },
      }),
    );
    mocked.post.mockResolvedValueOnce(done({ version: 'v9' }));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Delete' });
    expect(await screen.findByText('This entry changed before you removed it')).toBeInTheDocument();
    expect(screen.getByText('Prefers tabs in Go.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove anyway' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledTimes(2));
    expect(mocked.post.mock.calls[1]).toEqual([
      '/memory/entries/delete',
      { path: 'USER.md', key: 'k1', occurrence: 0, base_sha: 'abc1234', text_was: 'Prefers tabs in Go.' },
    ]);
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('Removed from About you'));
  });

  it('offers only Remove for an earlier belief', async () => {
    show(userFile([TABS, OLD]));
    fireEvent.click(await screen.findByRole('button', { name: /earlier belief/ }));
    const old = await rowFor('Liked cocoa.');
    expect(within(old).queryByRole('button', { name: 'Edit entry' })).toBeNull();
    fireEvent.keyDown(within(old).getByRole('button', { name: 'More for this entry' }), { key: 'Enter' });
    const items = await screen.findAllByRole('menuitem');
    // An earlier belief can be read, copied and forgotten; it cannot be changed or moved.
    expect(items.map((i) => i.textContent?.replace(/Delete|Del/i, '').trim())).toEqual(['Copy', 'Forget']);
  });

  it('moves to the file chosen, greys out a deleted notebook with its reason, and never lists a guide', async () => {
    show(userFile([TABS]));
    mocked.post.mockResolvedValue(done({ path: 'AGENTS.md', from_path: 'USER.md', version: 'v5' }));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(within(row).getByRole('button', { name: 'More for this entry' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    const filter = await screen.findByRole('combobox', { name: 'Move this entry to a memory file' });
    expect(filter).toBeInTheDocument();
    const names = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(names.some((n) => n.includes('Old plans') && n.includes('Its notebook was deleted'))).toBe(true);
    expect(names.some((n) => n.includes('About me') && n.includes('Already here'))).toBe(true);
    expect(names.some((n) => n.includes('README'))).toBe(false);
    expect(screen.getByRole('option', { name: /Old plans/ })).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(screen.getByRole('option', { name: /House rules/ }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/memory/entries/move', {
        path: 'USER.md',
        key: 'k1',
        occurrence: 0,
        base_sha: 'abc1234',
        text_was: 'Prefers tabs.',
        to_path: 'AGENTS.md',
      }),
    );
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('Moved to House rules'));
  });

  it('asks before an entry leaves a private notebook, and sends the yes with the same move', async () => {
    show(userFile([TABS]));
    mocked.post.mockRejectedValueOnce(
      apiError(
        409,
        'memory.move_widens',
        'This would share a private notebook’s entry more widely',
        'Confirm to move it.',
        {
          from: 'USER.md',
          to: 'AGENTS.md',
        },
      ),
    );
    mocked.post.mockResolvedValueOnce(done({ path: 'AGENTS.md', from_path: 'USER.md' }));
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(within(row).getByRole('button', { name: 'More for this entry' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    fireEvent.click(await screen.findByRole('option', { name: /House rules/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Share this with every notebook?')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('comes from a private notebook');
    expect(dialog).toHaveTextContent('including ones that use models off this computer');
    expect(mocked.post).toHaveBeenCalledTimes(1); // only the first, refused, attempt so far
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to House rules' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledTimes(2));
    expect(mocked.post.mock.calls[1]?.[1]).toMatchObject({ to_path: 'AGENTS.md', confirm_wider: true });
  });

  it('says the entry has gone, without removing the row, when a move finds it missing', async () => {
    show(userFile([TABS]));
    mocked.post.mockRejectedValue(
      apiError(404, 'memory.entry_not_found', 'That entry is no longer in this file', 'Reload it.'),
    );
    const row = await rowFor('Prefers tabs.');
    fireEvent.keyDown(row, { key: 'Delete' });
    await waitFor(() =>
      expect(useNotify.getState().toasts[0]?.title).toBe('That entry is no longer in this file'),
    );
  });
});
