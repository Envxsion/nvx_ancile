/**
 * ------------------------------------------------------------------
 *  Title    |  The sidebar as a status board, drawn
 *  Ref      |  design note: calm chrome · apps/cockpit/src/shell/Rail.tsx
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Claude Code and lab threads sit under Needs you, Failed,
 *           |  Working, Ready to review and Done, in that order, each
 *           |  with its count and none drawn empty; chat threads keep
 *           |  their notebook and date groups; the Display menu changes
 *           |  the grouping and what a row says; a row's trailing slot
 *           |  holds one thing and More shares its cell.
 *  How      |  The real Rail over a stand-in for Core's /threads and
 *           |  /fleet/board. Each case fails if its rule is dropped:
 *           |  the order, the hiding of empty groups, the automatic
 *           |  split between engine and chat threads, the switches.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const params = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const smart = vi.hoisted(() => ({ filters: [] as (string | undefined)[] }));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useParams: () => params,
    useNavigate: () => vi.fn(),
    useRouterState: () => '/',
    useSearch: () => ({}),
    Link: ({
      children,
      to,
      params: p,
      hash,
      preload: _preload,
      search: _search,
      ...rest
    }: {
      children: ReactNode;
      to: string;
      params?: Record<string, string>;
      hash?: string;
      preload?: unknown;
      search?: unknown;
      [k: string]: unknown;
    }) => (
      <a
        href={(p ? to.replace(/\$\w+/, Object.values(p)[0] ?? '') : to) + (hash ? `#${hash}` : '')}
        {...rest}
      >
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
// Pro's sections are not here; what the rail tells them is.
vi.mock('../src/pro/SmartSectionsHost', () => ({
  SmartSectionsHost: (p: { filter?: string }) => {
    smart.filters.push(p.filter);
    return null;
  },
}));

import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { Rail } from '../src/shell/Rail';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const get = vi.mocked(api.get);

const MIN = 60_000;
const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();

function wire(id: string, extra: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  return {
    id,
    title: `Title ${id}`,
    notebook_id: null,
    active_head_id: null,
    settings,
    pinned_at: null,
    archived_at: null,
    created_at: '',
    // Minutes ago, so these threads are under Today whatever the hour. Ten hours ago, as this was, is yesterday
    // on a clock that reads before 10 am, and the grouping tests failed every night.
    updated_at: ago(8),
    branches: 1,
    live: false,
    waiting: false,
    unread: false,
    ...extra,
  };
}

const claude = (cwd: string) => ({
  claude_code: { session_id: 's', cwd, last_uuid: null, synced_at: '' },
});

function card(thread: string, state: string, column: string, minutes: number, extra: object = {}) {
  return {
    type: 'run',
    card: {
      run_id: `run_${thread}`,
      kind: 'engine',
      engine: 'claude_code',
      models: [],
      column,
      state,
      title: null,
      notebook_id: null,
      notebook_name: null,
      notebook_gone: false,
      thread_id: thread,
      private: false,
      extension_id: null,
      at: ago(minutes),
      active_ms: null,
      burst: null,
      need: null,
      ...extra,
    },
  };
}

const boardOf = (...items: object[]) => ({
  columns: [
    {
      id: 'needs_you',
      total: 0,
      items: items.filter((i) => (i as { card: { column: string } }).card.column === 'needs_you'),
      more: false,
    },
    {
      id: 'working',
      total: 0,
      items: items.filter((i) => (i as { card: { column: string } }).card.column === 'working'),
      more: false,
    },
    {
      id: 'done',
      total: 0,
      items: items.filter((i) => (i as { card: { column: string } }).card.column === 'done'),
      more: false,
    },
    { id: 'idle', total: 0, items: [], more: false },
  ],
  facets: { notebooks: [], engines: [], models: [], kinds: [] },
  generated_at: new Date().toISOString(),
  done_days: 3,
  capped: false,
});

let threads: ReturnType<typeof wire>[] = [];
let board = boardOf();
let worktrees: object[] = [];

function stand() {
  get.mockImplementation(async (path: string) => {
    if (path.startsWith('/threads?')) return { items: threads, next_cursor: null };
    if (path === '/notebooks') return { items: [], next_cursor: null };
    if (path.startsWith('/fleet/board')) return board;
    if (path.startsWith('/worktrees')) return { items: worktrees };
    return { items: [], next_cursor: null };
  });
}

function mountRail() {
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Rail />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

const titles = (section: HTMLElement) =>
  [...section.querySelectorAll('a[data-thread]')].map((a) => a.getAttribute('data-thread'));
const groupNamed = (name: string) => screen.getByRole('button', { name }).closest('section') as HTMLElement;
const headings = () => [...document.querySelectorAll('.rail__section-btn')].map((b) => b.textContent);

beforeAll(() => preloadLazyHosts());

beforeEach(() => {
  for (const k of Object.keys(params)) delete params[k];
  useUi.setState({ demo: false, railOpen: true });
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  smart.filters = [];
  Element.prototype.scrollIntoView = vi.fn();
  get.mockReset();
  threads = [];
  board = boardOf();
  worktrees = [];
  try {
    localStorage.clear();
  } catch {
    /* none */
  }
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
  stand();
});
afterEach(() => {
  vi.restoreAllMocks();
  queryClient.clear();
});

/** Five engine threads, one in each state, and two chat threads. */
function fullBoard() {
  threads = [
    wire('thr_ask', {}, claude('C:\\code\\nvx_ancile')),
    wire('thr_fail', {}, claude('C:\\code\\site')),
    wire('thr_work', { live: true }, claude('C:\\code\\nvx_ancile')),
    wire('thr_review', {}, claude('C:\\code\\nvx_ancile')),
    wire('thr_done', {}, claude('C:\\code\\notes')),
    wire('thr_chat1', { updated_at: ago(5) }),
    wire('thr_chat2', { updated_at: ago(60 * 30) }),
  ];
  board = boardOf(
    card('thr_ask', 'approval', 'needs_you', 3, {
      need: {
        kind: 'approval',
        approval_id: 'a',
        tier: 'gated',
        tool: 'bash',
        action: 'run',
        resource: 'npm test',
        why: null,
        expires_at: null,
        more: 0,
      },
    }),
    card('thr_fail', 'failed', 'done', 12),
    card('thr_work', 'working', 'working', 1),
    card('thr_review', 'merge', 'needs_you', 20, {
      need: { kind: 'merge', worktree_id: 'wt_1', branch: 'ancile/run-fix', interrupted: false },
    }),
    card('thr_done', 'done', 'done', 90),
  );
}

describe('Claude Code and lab threads by status', () => {
  it('draws Needs you, Failed, Working, Ready to review and Done in that order, with their counts', async () => {
    fullBoard();
    mountRail();
    await screen.findByText('Title thr_done');
    await waitFor(() =>
      expect(headings().slice(0, 5)).toEqual(['Needs you', 'Failed', 'Working', 'Ready to review', 'Done']),
    );
    expect(titles(groupNamed('Needs you'))).toEqual(['thr_ask']);
    expect(titles(groupNamed('Failed'))).toEqual(['thr_fail']);
    expect(titles(groupNamed('Working'))).toEqual(['thr_work']);
    expect(titles(groupNamed('Ready to review'))).toEqual(['thr_review']);
    expect(titles(groupNamed('Done'))).toEqual(['thr_done']);
    const count = (name: string) => groupNamed(name).querySelector('.rail__count')?.textContent;
    expect(['Needs you', 'Failed', 'Working', 'Ready to review', 'Done'].map(count)).toEqual([
      '1',
      '1',
      '1',
      '1',
      '1',
    ]);
  });

  it('draws no group that has nothing in it', async () => {
    threads = [
      wire('thr_a', {}, claude('C:\\code\\one')),
      wire('thr_b', { live: true }, claude('C:\\code\\two')),
    ];
    board = boardOf(card('thr_b', 'working', 'working', 2), card('thr_a', 'done', 'done', 50));
    mountRail();
    await screen.findByText('Title thr_a');
    await waitFor(() => expect(headings()).toContain('Working'));
    expect(headings()).not.toContain('Failed');
    expect(headings()).not.toContain('Ready to review');
    expect(headings()).not.toContain('Needs you');
  });

  it('leaves chat threads in their notebook and date groups, and an engine thread out of them', async () => {
    fullBoard();
    mountRail();
    await screen.findByText('Title thr_done');
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    expect(headings()).toContain('Today');
    expect(titles(groupNamed('Today'))).toEqual(['thr_chat1']);
    expect(document.querySelectorAll('a[data-thread="thr_work"]').length).toBe(1);
    expect(titles(groupNamed('Today'))).not.toContain('thr_work');
  });

  it('puts what changed most lately first inside a group', async () => {
    threads = [
      wire('thr_old', {}, claude('C:\\code\\a')),
      wire('thr_new', {}, claude('C:\\code\\b')),
      wire('thr_mid', {}, claude('C:\\code\\c')),
    ];
    board = boardOf(
      card('thr_old', 'failed', 'done', 300),
      card('thr_new', 'failed', 'done', 5),
      card('thr_mid', 'failed', 'done', 60),
    );
    mountRail();
    await waitFor(() => expect(headings()).toContain('Failed'));
    expect(titles(groupNamed('Failed'))).toEqual(['thr_new', 'thr_mid', 'thr_old']);
  });

  it('asks nothing of the board when no thread is an engine thread', async () => {
    threads = [wire('thr_chat', { updated_at: ago(5) })];
    mountRail();
    await screen.findByText('Title thr_chat');
    expect(get.mock.calls.some(([p]) => String(p).startsWith('/fleet/board'))).toBe(false);
  });

  it('keeps today’s grouping for everything when it is asked to', async () => {
    fullBoard();
    usePrefs.setState({
      prefs: { ...DEFAULT_PREFERENCES, layout: { ...DEFAULT_PREFERENCES.layout, railGroup: 'notebook' } },
    });
    mountRail();
    await screen.findByText('Title thr_done');
    expect(headings()).not.toContain('Failed');
    expect(headings()).not.toContain('Ready to review');
    expect(headings()).not.toContain('Done');
    expect(titles(groupNamed('Today')).sort()).toContain('thr_work');
    expect(get.mock.calls.some(([p]) => String(p).startsWith('/fleet/board'))).toBe(false);
  });

  it('groups chat threads by status too when it is asked to', async () => {
    threads = [wire('thr_chat', { updated_at: ago(5), unread: true })];
    usePrefs.setState({
      prefs: { ...DEFAULT_PREFERENCES, layout: { ...DEFAULT_PREFERENCES.layout, railGroup: 'status' } },
    });
    mountRail();
    await screen.findByText('Title thr_chat');
    expect(titles(groupNamed('Ready to review'))).toEqual(['thr_chat']);
  });

  it('shows the newest eight Done threads and the rest on a press', async () => {
    threads = Array.from({ length: 11 }, (_, i) => wire(`thr_${i}`, {}, claude(`C:\\code\\p${i}`)));
    board = boardOf(...threads.map((t, i) => card(t.id, 'done', 'done', 10 + i)));
    mountRail();
    await waitFor(() => expect(headings()).toContain('Done'));
    expect(titles(groupNamed('Done')).length).toBe(8);
    expect(groupNamed('Done').querySelector('.rail__count')?.textContent).toBe('11');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 11' }));
    expect(titles(groupNamed('Done')).length).toBe(11);
  });
});

describe('the one quiet line under a row', () => {
  it('names an engine thread’s project, and the branch a finished run waits on, on one line', async () => {
    fullBoard();
    mountRail();
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    const row = document.querySelector('a[data-thread="thr_review"]') as HTMLElement;
    expect(row.querySelector('.rail__note')?.textContent).toBe('nvx_ancile \u00b7 ancile/run-fix');
    expect(row.hasAttribute('data-note')).toBe(true);
  });

  it('names a notebook on a chat thread listed away from it, and on nothing else', async () => {
    threads = [wire('thr_p', { pinned_at: ago(1), notebook_id: 'nb_1' })];
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/threads?')) return { items: threads, next_cursor: null };
      if (path === '/notebooks')
        return {
          items: [
            {
              id: 'nb_1',
              title: 'Thesis',
              description: '',
              icon: null,
              color: null,
              pinned: false,
              archived_at: null,
              grounded: false,
              counts: { sources: 1, threads: 1 },
              created_at: '',
              updated_at: '',
            },
          ],
          next_cursor: null,
        };
      return { items: [], next_cursor: null };
    });
    mountRail();
    await waitFor(() => expect(headings()).toContain('Pinned'));
    const row = document.querySelector('a[data-thread="thr_p"]') as HTMLElement;
    expect(row.querySelector('.rail__note')?.textContent).toBe('Thesis');
  });

  it('draws no second line for a row that has nothing to say', async () => {
    threads = [wire('thr_plain', { updated_at: ago(5) })];
    mountRail();
    await screen.findByText('Title thr_plain');
    const row = document.querySelector('a[data-thread="thr_plain"]') as HTMLElement;
    expect(row.querySelector('.rail__note')).toBeNull();
    expect(row.hasAttribute('data-note')).toBe(false);
  });

  it('leaves out an item whose switch is off', async () => {
    fullBoard();
    usePrefs.setState({
      prefs: {
        ...DEFAULT_PREFERENCES,
        layout: {
          ...DEFAULT_PREFERENCES.layout,
          railMeta: { ...DEFAULT_PREFERENCES.layout.railMeta, project: false },
        },
      },
    });
    mountRail();
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    const row = document.querySelector('a[data-thread="thr_review"]') as HTMLElement;
    expect(row.querySelector('.rail__note')?.textContent).toBe('ancile/run-fix');
  });
});

describe('the trailing slot', () => {
  it('holds the stat and More in one cell, so a hover changes nothing but which of them shows', async () => {
    fullBoard();
    mountRail();
    await waitFor(() => expect(headings()).toContain('Working'));
    const row = document.querySelector('a[data-thread="thr_work"]')?.closest('.rail__row') as HTMLElement;
    const trail = row.querySelector('.rail__trail') as HTMLElement;
    expect(trail).not.toBeNull();
    // The stat is when it entered Working, from the board (the thread itself was last touched ten hours ago).
    await waitFor(() => expect(trail.querySelector('.rail__stat')?.textContent).toBe('1m'));
    // More shares the cell and is never removed from the tree, so the keyboard always reaches it.
    const more = trail.querySelector('button.rail__more') as HTMLElement;
    expect(more).not.toBeNull();
    expect(more.getAttribute('aria-label')).toBe('More for Title thr_work');
  });

  it('shows what a run changed, from its worktree, in place of the time', async () => {
    fullBoard();
    worktrees = [
      {
        id: 'wt_1',
        run_id: 'run_thr_review',
        changes: {
          files: 3,
          additions: 12,
          deletions: 3,
          commits: 1,
          uncommitted: false,
          unmerged: true,
          overlap: [],
        },
      },
    ];
    mountRail();
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    const row = document.querySelector('a[data-thread="thr_review"]')?.closest('.rail__row') as HTMLElement;
    await waitFor(() => expect(row.querySelector('.rail__stat')?.textContent).toContain('+12 \u22123'));
    expect(row.querySelector('.rail__stat .sr-only')?.textContent).toContain('12 lines added and 3 removed');
  });
});

describe('the Display menu', () => {
  it('changes how threads are grouped, and the sidebar follows', async () => {
    fullBoard();
    mountRail();
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const menu = await screen.findByRole('dialog', { name: 'Sidebar display' });
    fireEvent.click(within(menu).getByRole('radio', { name: 'Notebook' }));
    expect(usePrefs.getState().prefs.layout.railGroup).toBe('notebook');
    await waitFor(() => expect(headings()).not.toContain('Ready to review'));
  });

  it('switches an item of the quiet line, through the same preference Settings writes', async () => {
    fullBoard();
    mountRail();
    await waitFor(() => expect(headings()).toContain('Ready to review'));
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const menu = await screen.findByRole('dialog', { name: 'Sidebar display' });
    fireEvent.click(within(menu).getByRole('switch', { name: 'Show branch on rows' }));
    expect(usePrefs.getState().prefs.layout.railMeta.branch).toBe(false);
    await waitFor(() =>
      expect(document.querySelector('a[data-thread="thr_review"] .rail__note')?.textContent).toBe(
        'nvx_ancile',
      ),
    );
  });
});

describe('one clear filter', () => {
  it('is a field named for what it filters, and tells Pro what is typed', async () => {
    threads = [wire('thr_a'), wire('thr_b')];
    mountRail();
    const field = (await screen.findByLabelText('Filter notebooks and threads')) as HTMLInputElement;
    expect(field.placeholder).toBe('Filter threads');
    fireEvent.change(field, { target: { value: ' title thr_a ' } });
    await waitFor(() => expect(smart.filters.at(-1)).toBe('title thr_a'));
    fireEvent.change(field, { target: { value: '' } });
    await waitFor(() => expect(smart.filters.at(-1)).toBe(''));
  });
});

describe('the foot', () => {
  it('keeps Archive and Settings and no longer carries a Getting started row', async () => {
    mountRail();
    await screen.findByRole('button', { name: /Archive/ });
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByText(/Getting started/)).toBeNull();
  });
});
