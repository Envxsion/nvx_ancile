/**
 * Recently deleted, the Cockpit half (NB2): one list for notebooks, notes, sources and threads, with
 * what each row says, Restore for each kind (and what it tells you came back), Delete now asking in
 * place, Delete all now acting on the chip you are looking at, and the states around them.
 */
import type { RecentlyDeletedList, RestoreResult, TrashEntry } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { daysLeft, goesIn, restoreNotice } from '../src/lib/trash';
import { contentsLine, RecentlyDeleted, removalWords } from '../src/shell/RecentlyDeleted';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;
const DAY = 86_400_000;

const entry = (e: Partial<TrashEntry> & Pick<TrashEntry, 'kind' | 'id' | 'title'>): TrashEntry => ({
  notebook: null,
  private: false,
  deleted_at: new Date(Date.now() - 3 * DAY).toISOString(),
  purge_at: new Date(Date.now() + 27 * DAY).toISOString(),
  contents: null,
  caution: null,
  legacy: false,
  bytes: null,
  ...e,
});

const list = (items: TrashEntry[], extra: Partial<RecentlyDeletedList> = {}): RecentlyDeletedList => ({
  items,
  retention_days: 30,
  limit_gb: 2,
  unavailable: [],
  ...extra,
});

const restored = (extra: Partial<RestoreResult> = {}): RestoreResult => ({
  restored: { kind: 'notebook', id: 'nbk_1', title: 'Q3 plan' },
  renamed_to: null,
  brought_back: { threads: 6, notes: 3, sources: 4, links: 0, flows: 0 },
  left_behind: [],
  ...extra,
});

function show(l: RecentlyDeletedList) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/trash') return l;
    throw new Error(`unexpected GET ${path}`);
  });
  return mount();
}

function mount() {
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <RecentlyDeleted />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

beforeEach(() => {
  useUi.setState({ demo: false });
  useNotify.setState({ toasts: [], history: [] });
  mocked.get.mockReset();
  mocked.post.mockReset();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('the words', () => {
  it('counts the days left, and says the last day', () => {
    const now = Date.parse('2026-10-22T12:00:00Z');
    const at = (days: number) => ({ purge_at: new Date(now + days * DAY).toISOString() });
    expect(daysLeft(at(27), now)).toBe(27);
    expect(goesIn(at(27), now)).toBe('Removed for good in 27 days.');
    expect(goesIn(at(1), now)).toBe('Removed for good in 1 day.');
    expect(goesIn(at(0), now)).toBe('Removed for good today.');
    expect(goesIn(at(-3), now)).toBe('Removed for good today.');
  });

  it('says what a notebook holds, and what Delete all now will remove', () => {
    expect(contentsLine({ threads: 6, notes: 3, sources: 4 })).toBe('6 threads, 3 notes, 4 sources');
    expect(contentsLine({ threads: 1, notes: 0, sources: 1 })).toBe('1 thread, 1 source');
    expect(contentsLine({ threads: 0, notes: 0, sources: 0 })).toBe('Empty');
    expect(contentsLine(null)).toBeNull();
    expect(removalWords([{ kind: 'thread' }, { kind: 'thread' }])).toBe('2 threads');
    expect(removalWords([{ kind: 'notebook' }, { kind: 'thread' }, { kind: 'note' }])).toBe(
      '1 notebook, 1 note and 1 thread',
    );
  });

  it('turns a restore into a notice that names what could not come back', () => {
    expect(restoreNotice(restored())).toEqual({ title: 'Restored “Q3 plan”' });
    const n = restoreNotice(
      restored({
        renamed_to: 'Q3 plan (restored)',
        left_behind: [
          { code: 'grants', text: '2 permissions were not brought back. Agents will ask again.' },
        ],
      }),
    );
    expect(n.title).toBe('Restored as “Q3 plan (restored)”');
    expect(n.body).toContain('Another notebook already had that name.');
    expect(n.body).toContain('2 permissions were not brought back. Agents will ask again.');
  });
});

describe('the list', () => {
  it('shows each kind with where it was, its privacy, when it goes, and what a notebook holds', async () => {
    show(
      list([
        entry({
          kind: 'notebook',
          id: 'nbk_1',
          title: 'Q3 plan',
          private: true,
          contents: { threads: 6, notes: 3, sources: 4 },
        }),
        entry({
          kind: 'note',
          id: 'not_1',
          title: 'Pump idea',
          notebook: { id: 'nbk_2', title: 'Pumps', deleted: false },
        }),
        entry({
          kind: 'source',
          id: 'src_1',
          title: 'Manual.pdf',
          caution: 'Its notebook is deleted. Restore brings it back without one.',
        }),
        entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' }),
      ]),
    );
    expect(await screen.findByText('Q3 plan')).toBeInTheDocument();
    expect(screen.getByText(/6 threads, 3 notes, 4 sources/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Private' })).toBeInTheDocument();
    expect(screen.getByText(/In Pumps/)).toBeInTheDocument();
    expect(screen.getAllByText(/Removed for good in 27 days/)).toHaveLength(4);
    expect(
      screen.getByText('Its notebook is deleted. Restore brings it back without one.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Kept for 30 days or until Recently deleted passes 2 GB, then removed for good/),
    ).toBeInTheDocument();
  });

  it('says only 30 days when there is no size limit', async () => {
    show(list([entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' })], { limit_gb: null }));
    expect(await screen.findByText(/Kept for 30 days, then removed for good/)).toBeInTheDocument();
    expect(screen.queryByText(/passes/)).toBeNull();
  });

  it('shows kind chips only when more than one kind is waiting, and narrows by them', async () => {
    const one = show(list([entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' })]));
    await screen.findByText('Old chat');
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    one.unmount();
    queryClient.clear();

    show(
      list([
        entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' }),
        entry({ kind: 'note', id: 'not_1', title: 'Pump idea' }),
      ]),
    );
    await screen.findByText('Old chat');
    const chips = screen.getByRole('group', { name: 'Show' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'Notes', 'Threads']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Notes' }));
    expect(screen.queryByText('Old chat')).toBeNull();
    expect(screen.getByText('Pump idea')).toBeInTheDocument();
  });

  it('says it is empty in words, and says when sources cannot be read now', async () => {
    show(list([], { unavailable: ['sources'] }));
    expect(
      await screen.findByText(/Nothing deleted lately. Things you delete wait here for 30 days./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Sources are not available right now/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says a failed load in words with Try again, never an empty list', async () => {
    queryClient.setDefaultOptions({ queries: { retry: false } });
    mocked.get.mockRejectedValue(new Error('down'));
    mount();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/Nothing deleted lately/)).toBeNull();
  });
});

describe('Restore', () => {
  it('restores a notebook through its route and says what came back', async () => {
    show(
      list([
        entry({
          kind: 'notebook',
          id: 'nbk_1',
          title: 'Q3 plan',
          contents: { threads: 6, notes: 3, sources: 4 },
        }),
      ]),
    );
    mocked.post.mockResolvedValue(
      restored({
        left_behind: [
          { code: 'grants', text: '2 permissions were not brought back. Agents will ask again.' },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Q3 plan' }));
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/trash/notebook/nbk_1/restore'));
    await flush();
    const toast = useNotify.getState().toasts.at(-1);
    expect(toast).toMatchObject({ level: 'warn', title: 'Restored “Q3 plan”' });
    expect(toast?.body).toContain('2 permissions were not brought back');
  });

  it('says what happened and what to do when a restore fails, and keeps the row', async () => {
    show(list([entry({ kind: 'note', id: 'not_1', title: 'Pump idea' })]));
    const { ApiCallError } = await import('../src/lib/api');
    mocked.post.mockRejectedValue(
      new ApiCallError(404, {
        error: {
          code: 'trash.not_found',
          title: 'That item was already removed or restored',
          hint: 'Refresh the list.',
          retryable: false,
          trace_id: '',
        },
      } as never),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Pump idea' }));
    await flush();
    expect(useNotify.getState().toasts.at(-1)).toMatchObject({
      level: 'error',
      title: 'That item was already removed or restored',
      body: 'Refresh the list.',
    });
    expect(screen.getByText('Pump idea')).toBeInTheDocument();
  });

  it('Enter on a focused row restores it, and the arrows and j k move between rows', async () => {
    show(
      list([
        entry({ kind: 'note', id: 'not_1', title: 'First' }),
        entry({ kind: 'note', id: 'not_2', title: 'Second' }),
      ]),
    );
    await screen.findByText('First');
    const rows = document.querySelectorAll<HTMLElement>('[data-trash-row]');
    rows[0]?.focus();
    fireEvent.keyDown(rows[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1] as HTMLElement, { key: 'k' });
    expect(document.activeElement).toBe(rows[0]);
    mocked.post.mockResolvedValue(restored({ restored: { kind: 'note', id: 'not_1', title: 'First' } }));
    fireEvent.keyDown(rows[0] as HTMLElement, { key: 'Enter' });
    await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/trash/note/not_1/restore'));
  });
});

describe('Delete now', () => {
  it('asks in the row, puts the safe choice first, and sends the confirm only on Delete', async () => {
    show(list([entry({ kind: 'notebook', id: 'nbk_1', title: 'Q3 plan' })]));
    const row = (await screen.findByText('Q3 plan')).closest('[data-trash-row]') as HTMLElement;
    row.focus();
    fireEvent.keyDown(row, { key: 'Delete' });
    const ask = await screen.findByRole('group', { name: /Delete “Q3 plan” for good\?/ });
    expect(
      within(ask).getByText(/Its memory file stays in Memory. Delete it there if you want it gone./),
    ).toBeInTheDocument();
    expect(within(ask).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    expect(mocked.post).not.toHaveBeenCalled();

    // Esc is the way out.
    fireEvent.keyDown(ask, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('group', { name: /for good\?/ })).toBeNull());
    expect(mocked.post).not.toHaveBeenCalled();

    fireEvent.keyDown(row, { key: 'Delete' });
    mocked.post.mockResolvedValue({ purged: 1, kept: 0 });
    fireEvent.click(
      within(await screen.findByRole('group', { name: /for good\?/ })).getByRole('button', {
        name: 'Delete',
      }),
    );
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/trash/notebook/nbk_1/delete', { confirm: true }),
    );
    await flush();
    expect(useNotify.getState().toasts.at(-1)?.title).toBe('“Q3 plan” was removed for good');
  });

  it('does not mention a memory file for a thread', async () => {
    show(list([entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' })]));
    const row = (await screen.findByText('Old chat')).closest('[data-trash-row]') as HTMLElement;
    row.focus();
    fireEvent.keyDown(row, { key: 'Delete' });
    const ask = await screen.findByRole('group', { name: /for good\?/ });
    expect(within(ask).queryByText(/memory file/)).toBeNull();
  });

  it('Delete all now acts on the chip you are looking at, with counts in the confirm', async () => {
    show(
      list([
        entry({ kind: 'thread', id: 'thr_1', title: 'Old chat' }),
        entry({ kind: 'note', id: 'not_1', title: 'Pump idea' }),
        entry({ kind: 'note', id: 'not_2', title: 'Other idea' }),
      ]),
    );
    await screen.findByText('Old chat');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Notes' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Delete all now/ }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/This removes 2 notes for good. They cannot be restored./),
    ).toBeInTheDocument();
    mocked.post.mockResolvedValue({ purged: 2, kept: 0 });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete all now' }));
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/trash/empty', { confirm: true, kinds: ['note'] }),
    );
  });

  it('says notebooks keep their memory files in the Delete all now confirm', async () => {
    show(list([entry({ kind: 'notebook', id: 'nbk_1', title: 'Q3 plan' })]));
    fireEvent.click(await screen.findByRole('button', { name: /Delete all now/ }));
    expect(await screen.findByText(/memory files of deleted notebooks stay in Memory/i)).toBeInTheDocument();
  });
});
