/**
 * ------------------------------------------------------------------
 *  Title    |  A link to something deleted, or something you can't see
 *  Ref      |  ROADMAP W1 · docs/errors.md (cockpit.link_unavailable)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A link that cannot be opened is never a blank page.
 *           |  Deleted: its Recently deleted entry, with Restore.
 *           |  Private, outside your access, or never there: one
 *           |  plain message that names nothing about the object.
 *  How      |  LinkGone on its own, then inside the real thread
 *           |  screen and notebook screen with Core answering 404 or
 *           |  403.
 * ------------------------------------------------------------------
 */

import type { ApiError, RecentlyDeletedList, TrashEntry } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ notebookId: 'nbk_1', navigate: vi.fn() }));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useParams: () => ({ threadId: 'thr_1', notebookId: route.notebookId }),
    useNavigate: () => route.navigate,
    useRouterState: (o?: { select?: (s: unknown) => unknown }) =>
      o?.select ? o.select({ location: { hash: '', pathname: '/t/thr_1' } }) : undefined,
    useSearch: () => ({}),
    Link: ({ children, className }: { children: ReactNode; className?: string }) => (
      <a href="#link" className={className}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: () => () => {} }));

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { NotebookScreen } from '../src/routes/Notebook';
import { LinkGone, unavailableError } from '../src/shell/LinkGone';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';
import { ThreadView } from '../src/thread/ThreadView';

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);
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
const trash = (items: TrashEntry[]): RecentlyDeletedList => ({
  items,
  retention_days: 30,
  limit_gb: 2,
  unavailable: [],
});

const notFound: ApiError = {
  error: {
    code: 'request.not_found',
    title: 'That thread was not found',
    hint: 'It may have been deleted. Refresh the view and try again.',
    retryable: false,
    trace_id: 'a'.repeat(32),
    attempts: [],
    context: {},
  },
};
const refused: ApiError = {
  error: { ...notFound.error, code: 'auth.role_too_low', title: 'Your role cannot open that' },
};

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

/** Core answers the thread with `status`, and Recently deleted with `items`. */
function core(status: 404 | 403, items: TrashEntry[]) {
  get.mockImplementation(async (path: string) => {
    if (path === '/trash') return trash(items);
    if (path.startsWith('/threads/thr_1/path'))
      throw new ApiCallError(status, status === 404 ? notFound : refused);
    if (path === '/notebooks') return { items: [], next_cursor: null };
    return { items: [], next_cursor: null };
  });
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  route.navigate.mockReset();
  useUi.setState({ demo: false, railOpen: false });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => queryClient.clear());

describe('a deleted thread', () => {
  it('opens its Recently deleted entry with Restore, never a blank page', async () => {
    core(404, [entry({ kind: 'thread', id: 'thr_1', title: 'Tide tables' })]);
    wrap(<ThreadView threadId="thr_1" />);
    expect(await screen.findByRole('heading', { name: 'This thread was deleted' })).toBeInTheDocument();
    // Its own words: the title, how long ago, and when it goes for good.
    expect(screen.getByText(/“Tide tables” was deleted 3 days ago\./)).toBeInTheDocument();
    expect(screen.getByText(/Removed for good in 27 days\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore thread' })).toBeEnabled();
  });

  it('Restore puts it back and opens it', async () => {
    let restoredNow = false;
    get.mockImplementation(async (path: string) => {
      if (path === '/trash')
        return trash(restoredNow ? [] : [entry({ kind: 'thread', id: 'thr_1', title: 'Tide tables' })]);
      if (path.startsWith('/threads/thr_1/path')) {
        if (!restoredNow) throw new ApiCallError(404, notFound);
        return {
          thread: {
            id: 'thr_1',
            title: 'Tide tables',
            notebook_id: null,
            active_head_id: null,
            settings: {},
            pinned_at: null,
            archived_at: null,
            created_at: '',
            updated_at: '',
          },
          head_id: null,
          messages: [],
          active_run: null,
          total: 0,
          start: 0,
          has_more: false,
        };
      }
      return { items: [], next_cursor: null };
    });
    post.mockImplementation(async (path: string) => {
      if (path === '/threads/bulk') {
        restoredNow = true;
        return { done: [{ id: 'thr_1' }], skipped: [] };
      }
      throw new Error(`unexpected POST ${path}`);
    });
    wrap(<ThreadView threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore thread' }));
    expect(post).toHaveBeenCalledWith('/threads/bulk', { action: 'restore', ids: ['thr_1'] });
    // The page is the thread again.
    expect(await screen.findByRole('heading', { name: 'Tide tables' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'This thread was deleted' })).toBeNull();
  });

  it('a thread from a private notebook is deleted without its name on the page', async () => {
    core(404, [entry({ kind: 'thread', id: 'thr_1', title: 'Dad’s diagnosis', private: true })]);
    wrap(<ThreadView threadId="thr_1" />);
    expect(await screen.findByRole('heading', { name: 'This thread was deleted' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('diagnosis');
    expect(screen.getByText(/private notebook, so its name isn’t shown here/)).toBeInTheDocument();
    // It can still be brought back.
    expect(screen.getByRole('button', { name: 'Restore thread' })).toBeEnabled();
  });

  it('"Show in Recently deleted" opens Settings → This computer, where the list is', async () => {
    core(404, [entry({ kind: 'thread', id: 'thr_1', title: 'Tide tables' })]);
    wrap(<ThreadView threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show in Recently deleted' }));
    expect(route.navigate).toHaveBeenCalledWith({
      to: '/settings/$group',
      params: { group: 'computer' },
      hash: 'trash',
    });
  });
});

describe('something you cannot see', () => {
  it('says so plainly, and names nothing about the object', async () => {
    // Core answers "not found" and the trash holds nothing: private, outside your access, or never there.
    core(404, [entry({ kind: 'thread', id: 'thr_other', title: 'Somebody else’s thread' })]);
    wrap(<ThreadView threadId="thr_1" />);
    expect(await screen.findByText('You can’t open this link')).toBeInTheDocument();
    expect(screen.getByText(/private, outside your access, or gone for good/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the start screen' })).toBeInTheDocument();
    // Not the id, not a title, not the other deleted thread's title.
    expect(document.body).not.toHaveTextContent('thr_1');
    expect(document.body).not.toHaveTextContent('Somebody else');
    expect(screen.queryByRole('button', { name: /Restore/ })).toBeNull();
  });

  it('a "not allowed" answer is the same message, even when the trash holds that very id', async () => {
    // A 403 is never a deletion: do not look it up, and do not show its title.
    core(403, [entry({ kind: 'thread', id: 'thr_1', title: 'Secret plans' })]);
    wrap(<ThreadView threadId="thr_1" />);
    expect(await screen.findByText('You can’t open this link')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Secret plans');
    expect(screen.queryByRole('button', { name: /Restore/ })).toBeNull();
  });

  it('is an AncileError: a code, a title and a hint', () => {
    const e = unavailableError().error;
    expect(e.code).toBe('cockpit.link_unavailable');
    expect(e.title).not.toMatch(/thr_|nbk_/);
    expect(e.hint.length).toBeGreaterThan(20);
    expect(e.retryable).toBe(false);
  });

  it('while Recently deleted is being read, shows that it is looking, not an empty page', async () => {
    let release: (l: RecentlyDeletedList) => void = () => undefined;
    get.mockImplementation(
      (path: string) =>
        (path === '/trash'
          ? new Promise<RecentlyDeletedList>((r) => {
              release = r;
            })
          : Promise.reject(new Error('unexpected'))) as never,
    );
    wrap(<LinkGone kind="thread" id="thr_1" status={404} />);
    expect(screen.getByRole('status', { name: 'Looking for it in Recently deleted' })).toBeInTheDocument();
    await act(async () => release(trash([])));
    expect(await screen.findByText('You can’t open this link')).toBeInTheDocument();
  });
});

describe('a notebook', () => {
  it('deleted: its entry, with Restore through the same route as the list', async () => {
    route.notebookId = 'nbk_1';
    get.mockImplementation(async (path: string) => {
      if (path === '/trash')
        return trash([entry({ kind: 'notebook', id: 'nbk_1', title: 'Harbour survey' })]);
      return { items: [], next_cursor: null };
    });
    post.mockResolvedValue({
      restored: { kind: 'notebook', id: 'nbk_1', title: 'Harbour survey' },
      renamed_to: null,
      brought_back: { threads: 0, notes: 0, sources: 0, links: 0, flows: 0 },
      left_behind: [],
    });
    wrap(<NotebookScreen />);
    expect(await screen.findByRole('heading', { name: 'This notebook was deleted' })).toBeInTheDocument();
    expect(screen.getByText(/“Harbour survey” was deleted 3 days ago\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore notebook' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/trash/notebook/nbk_1/restore'));
  });

  it('a private deleted notebook is named only as "a private notebook"', async () => {
    route.notebookId = 'nbk_1';
    get.mockImplementation(async (path: string) => {
      if (path === '/trash')
        return trash([entry({ kind: 'notebook', id: 'nbk_1', title: 'My diary', private: true })]);
      return { items: [], next_cursor: null };
    });
    wrap(<NotebookScreen />);
    expect(await screen.findByRole('heading', { name: 'This notebook was deleted' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('My diary');
  });

  it('one you cannot see is the plain message, with no name', async () => {
    route.notebookId = 'nbk_unknown';
    get.mockImplementation(async (path: string) =>
      path === '/trash' ? trash([]) : { items: [], next_cursor: null },
    );
    wrap(<NotebookScreen />);
    expect(await screen.findByText('You can’t open this link')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('nbk_unknown');
  });
});
