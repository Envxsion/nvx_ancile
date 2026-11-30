/**
 * W2 in the Cockpit: tags on one thread (instant, with the cap said before Core has to), tags on a
 * selection (staged, one notice, one Undo), a failed save put back, bookmarks that toggle with an
 * Undo, and both found from Ctrl+K (a tag by "#word", a bookmark by its note or the answer).
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
const net = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: net };
});

import { ApiCallError } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { setThreadTags, tagThreads, toggleBookmark, tooManyWords } from '../src/lib/tags';
import { Palette } from '../src/palette/Palette';
import { useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { BulkTag } from '../src/tags/BulkTag';
import { selectionTags, TagPanel } from '../src/tags/TagPanel';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const thread = (id: string, title: string, tags?: string[]) => ({
  id,
  title,
  notebookId: null,
  updatedAt: '2026-11-01',
  branches: 1,
  ...(tags && { tags }),
});
const seed = (...items: ReturnType<typeof thread>[]) =>
  queryClient.setQueryData(keys.threads, { pages: [{ items, next: null }], pageParams: [null] });
const listed = () =>
  (queryClient.getQueryData(keys.threads) as { pages: { items: ReturnType<typeof thread>[] }[] }).pages[0]
    ?.items ?? [];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  for (const f of Object.values(net)) f.mockReset();
  net.get.mockImplementation(async (path: string) =>
    path === '/tags'
      ? {
          items: [
            { tag: 'energy', count: 3 },
            { tag: 'tides', count: 1 },
          ],
        }
      : path.startsWith('/bookmarks')
        ? { items: [] }
        : Promise.reject(new Error('offline')),
  );
  net.post.mockResolvedValue({});
  net.put.mockResolvedValue({});
  net.del.mockResolvedValue({});
  net.patch.mockResolvedValue({});
  nav.navigate.mockReset();
});
afterEach(() => useUi.setState({ paletteOpen: false }));

const notices = () => [...useNotify.getState().history].reverse();

describe('the tag panel', () => {
  const setup = (have: string[] = [], threads = 1) => {
    const added: string[] = [];
    const removed: string[] = [];
    wrap(
      <TagPanel
        threads={threads}
        have={have.map((tag) => ({ tag }))}
        onAdd={(t) => added.push(t)}
        onRemove={(t) => removed.push(t)}
      />,
    );
    return { added, removed, box: () => screen.getByRole('combobox', { name: 'Add a tag' }) };
  };

  it('adds a typed tag on Enter, and a comma ends one', async () => {
    const { added, box } = setup();
    fireEvent.change(box(), { target: { value: '#Sea level' } });
    // cmdk highlights the first match on the next frame.
    await act(() => new Promise((r) => setTimeout(r, 30)));
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(added).toEqual(['Sea level']));
    fireEvent.change(box(), { target: { value: 'wind,' } });
    expect(added).toEqual(['Sea level', 'wind']);
  });
  it('says a repeat instead of adding it, ignoring case', () => {
    const { added, box } = setup(['Energy']);
    fireEvent.change(box(), { target: { value: 'energy,' } });
    expect(added).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('#energy is already on this thread');
  });
  it('says the cap before Core has to, and adds nothing past it', () => {
    const { added, box } = setup(Array.from({ length: 20 }, (_, i) => `t${i}`));
    fireEvent.change(box(), { target: { value: 'one more,' } });
    expect(added).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A thread can carry 20 tags, and this would give it 21',
    );
  });
  it('offers the tags already in use, with how many threads carry each, and takes one', async () => {
    const { added } = setup();
    const option = await screen.findByRole('option', { name: /#energy/ });
    expect(option).toHaveTextContent('3');
    fireEvent.click(option);
    expect(added).toEqual(['energy']);
  });
  it('still lets you type a new tag when the list cannot be read', async () => {
    net.get.mockRejectedValue(new Error('offline'));
    const { added, box } = setup();
    expect(await screen.findByText(/could not be read. You can still type a new one/)).toBeInTheDocument();
    fireEvent.change(box(), { target: { value: 'fresh,' } });
    expect(added).toEqual(['fresh']);
  });
  it('takes a tag off from its own button, by name, for the keyboard and screen readers', () => {
    const { removed } = setup(['energy', 'tides']);
    fireEvent.click(screen.getByRole('button', { name: 'Take off tag tides' }));
    expect(removed).toEqual(['tides']);
  });
  it('takes the last tag off with Backspace in an empty box', () => {
    const { removed, box } = setup(['energy', 'tides']);
    fireEvent.keyDown(box(), { key: 'Backspace' });
    expect(removed).toEqual(['tides']);
  });
  it('counts a selection’s tags across threads, ignoring case, most common first', () => {
    expect(selectionTags([['Energy', 'sea'], ['energy'], undefined, ['sea', 'wind'], ['ENERGY']])).toEqual([
      { tag: 'Energy', count: 3 },
      { tag: 'sea', count: 2 },
      { tag: 'wind', count: 1 },
    ]);
  });
  it('says what a change past the cap would give', () => {
    expect(tooManyWords(['a'], ['b'])).toBeNull();
    expect(
      tooManyWords(
        Array.from({ length: 20 }, (_, i) => `t${i}`),
        ['x'],
      ),
    ).toMatch(/would give it 21/);
  });
});

describe('saving one thread’s tags', () => {
  it('changes the list first and sends the whole set', async () => {
    seed(thread('thr_1', 'Tides', ['old']));
    const done = setThreadTags('thr_1', [' #Energy ', 'energy', 'wind'], ['old']);
    expect(listed()[0]?.tags).toEqual(['Energy', 'wind']);
    expect(await done).toBe(true);
    expect(net.put).toHaveBeenCalledWith('/threads/thr_1/tags', { tags: ['Energy', 'wind'] });
  });
  it('puts the list back and says why when Core refuses', async () => {
    seed(thread('thr_1', 'Tides', ['old']));
    net.put.mockRejectedValue(
      new ApiCallError(400, {
        error: {
          code: 'tags.too_many',
          title: 'A thread can carry 20 tags',
          hint: 'Take some off first.',
          retryable: false,
          trace_id: 't',
          attempts: [],
          context: {},
        },
      } as never),
    );
    expect(await setThreadTags('thr_1', ['new'], ['old'])).toBe(false);
    expect(listed()[0]?.tags).toEqual(['old']);
    expect(notices().at(-1)).toMatchObject({
      title: 'A thread can carry 20 tags',
      body: 'Take some off first.',
    });
  });
  it('puts the list back with a plain line when Core was never reached', async () => {
    seed(thread('thr_1', 'Tides', ['old']));
    net.put.mockRejectedValue(new Error('offline'));
    await setThreadTags('thr_1', ['new'], ['old']);
    expect(listed()[0]?.tags).toEqual(['old']);
    expect(notices().at(-1)?.body).toMatch(/Nothing changed/);
  });
  it('refuses more than 20 without calling Core', async () => {
    seed(thread('thr_1', 'Tides'));
    expect(
      await setThreadTags(
        'thr_1',
        Array.from({ length: 21 }, (_, i) => `t${i}`),
        [],
      ),
    ).toBe(false);
    expect(net.put).not.toHaveBeenCalled();
  });
});

describe('tagging a selection', () => {
  it('stages changes, applies them together with the bulk call, and offers one Undo', async () => {
    seed(
      thread('thr_1', 'One', ['energy']),
      thread('thr_2', 'Two'),
      thread('thr_3', 'Three', ['energy', 'old']),
    );
    net.post.mockResolvedValue({
      done: [
        { id: 'thr_1', tags: ['energy'] },
        { id: 'thr_2', tags: [] },
      ],
      skipped: [{ id: 'thr_3', title: 'Three', reason: 'tags', hint: 'It would pass 20 tags.' }],
    });
    await tagThreads(['thr_1', 'thr_2', 'thr_3'], ['Sea'], ['old']);
    expect(net.post).toHaveBeenCalledWith('/threads/bulk', {
      action: 'tag',
      ids: ['thr_1', 'thr_2', 'thr_3'],
      add: ['Sea'],
      remove: ['old'],
    });
    const n = notices().at(-1);
    expect(n?.title).toBe('Tagged 2 threads');
    expect(n?.body).toContain('#Sea');
    expect(n?.body).toContain('Three');
    expect(n?.undo).toBeTypeOf('function');
    net.post.mockClear();
    n?.undo?.();
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/threads/bulk', {
        action: 'revert',
        states: [
          { id: 'thr_1', tags: ['energy'] },
          { id: 'thr_2', tags: [] },
        ],
      }),
    );
  });
  it('sends nothing when nothing is staged', async () => {
    expect(await tagThreads(['thr_1'], [' '], [])).toBeNull();
    expect(net.post).not.toHaveBeenCalled();
  });
  it('the bar’s Tag button stages in the panel and says what it will do', async () => {
    seed(thread('thr_1', 'One', ['energy']), thread('thr_2', 'Two'));
    net.post.mockResolvedValue({ done: [{ id: 'thr_1' }, { id: 'thr_2' }], skipped: [] });
    wrap(<BulkTag ids={['thr_1', 'thr_2']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    expect(await screen.findByRole('button', { name: 'Choose tags first' })).toBeDisabled();
    expect(screen.getByRole('list', { name: 'Tags on this thread' })).toHaveTextContent('#energy');
    const box = screen.getByRole('combobox', { name: 'Add a tag' });
    fireEvent.change(box, { target: { value: 'sea,' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take off tag energy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tag 2 threads' }));
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/threads/bulk', {
        action: 'tag',
        ids: ['thr_1', 'thr_2'],
        add: ['sea'],
        remove: ['energy'],
      }),
    );
  });
});

describe('bookmarks', () => {
  const mark = {
    id: 'bkm_1',
    thread_id: 'thr_1',
    message_id: 'msg_a',
    note: 'check the dates',
    title: 'Tides',
    excerpt: 'High water',
    model_id: null,
    notebook_id: null,
    created_at: 'now',
  };

  it('bookmarks an answer and offers Undo, which removes exactly that bookmark', async () => {
    net.post.mockResolvedValue(mark);
    await toggleBookmark('thr_1', 'msg_a', undefined);
    expect(net.post).toHaveBeenCalledWith('/threads/thr_1/bookmarks', { message_id: 'msg_a' });
    const n = notices().at(-1);
    expect(n?.title).toBe('Bookmarked');
    n?.undo?.();
    await waitFor(() => expect(net.del).toHaveBeenCalledWith('/bookmarks/bkm_1'));
  });
  it('takes a bookmark off, and Undo puts it back with its note', async () => {
    await toggleBookmark('thr_1', 'msg_a', mark);
    expect(net.del).toHaveBeenCalledWith('/bookmarks/bkm_1');
    net.post.mockResolvedValue(mark);
    notices().at(-1)?.undo?.();
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/threads/thr_1/bookmarks', {
        message_id: 'msg_a',
        note: 'check the dates',
      }),
    );
  });
  it('says why when the message is not an answer, and leaves nothing marked', async () => {
    net.post.mockRejectedValue(
      new ApiCallError(400, {
        error: {
          code: 'bookmark.not_an_answer',
          title: 'Only an answer can be bookmarked',
          hint: 'Bookmark the answer below your question instead.',
          retryable: false,
          trace_id: 't',
          attempts: [],
          context: {},
        },
      } as never),
    );
    await toggleBookmark('thr_1', 'msg_q', undefined);
    expect(notices().at(-1)).toMatchObject({ level: 'error', title: 'Only an answer can be bookmarked' });
  });
  it('does not take the bookmark off silently when Core refuses', async () => {
    net.del.mockRejectedValue(new Error('offline'));
    await toggleBookmark('thr_1', 'msg_a', mark);
    expect(notices().at(-1)).toMatchObject({ level: 'error' });
    expect(notices().some((x) => x.title === 'Bookmark removed')).toBe(false);
  });
});

describe('found from Ctrl+K', () => {
  const type = async (text: string) => {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
    await act(() => new Promise((r) => setTimeout(r, 60)));
  };
  beforeEach(() => {
    usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
    useUi.setState({ demo: true, paletteOpen: true, paletteScope: 'all', paletteQuery: '' });
  });

  it('finds a thread by its tag and shows the tags beside it', async () => {
    seed(thread('thr_1', 'Tide tables', ['energy']), thread('thr_2', 'Kite plans'));
    wrap(<Palette />);
    await type('energy');
    const row = await screen.findByRole('option', { name: /Tide tables/ });
    expect(row).toHaveTextContent('#energy');
    expect(screen.queryByRole('option', { name: /Kite plans/ })).toBeNull();
  });
  it('lists the threads with a tag for "tag:word", from Core, past the loaded page', async () => {
    seed(thread('thr_1', 'Loaded'));
    net.get.mockImplementation(async (path: string) =>
      path.startsWith('/threads?tag=energy')
        ? {
            items: [
              {
                id: 'thr_9',
                title: 'Far back',
                notebook_id: null,
                updated_at: 'x',
                branches: 1,
                tags: ['energy'],
              },
            ],
          }
        : Promise.reject(new Error('offline')),
    );
    wrap(<Palette />);
    await type('tag:energy');
    expect(await screen.findByRole('option', { name: /Far back/ })).toBeInTheDocument();
    expect(net.get).toHaveBeenCalledWith('/threads?tag=energy&limit=30');
  });
  it('finds a bookmark by its note and opens the thread at that answer', async () => {
    seed(thread('thr_1', 'Tides'));
    net.get.mockImplementation(async (path: string) =>
      path.startsWith('/bookmarks')
        ? {
            items: [
              {
                id: 'bkm_1',
                thread_id: 'thr_1',
                message_id: 'msg_a',
                note: 'check the dates',
                title: 'Tides',
                excerpt: 'High water is at six',
                model_id: null,
                notebook_id: null,
                created_at: 'x',
              },
            ],
          }
        : Promise.reject(new Error('offline')),
    );
    wrap(<Palette />);
    await type('dates');
    expect(net.get).toHaveBeenCalledWith('/bookmarks?q=dates');
    const row = await screen.findByRole('option', { name: /check the dates/ });
    expect(row).toHaveTextContent('High water is at six');
    fireEvent.click(row);
    expect(nav.navigate).toHaveBeenCalledWith({
      to: '/t/$threadId',
      params: { threadId: 'thr_1' },
      hash: 'msg_a',
    });
  });
  it('shows no Bookmarks group when none match', async () => {
    seed(thread('thr_1', 'Tides'));
    wrap(<Palette />);
    await type('zzz');
    expect(screen.queryByText('Bookmarks')).toBeNull();
  });
});
