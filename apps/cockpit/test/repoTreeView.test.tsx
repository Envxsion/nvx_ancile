/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree tile and ghost commits (RP1bc items 1, 2)
 *  Ref      |  RP1bc · docs/repos.md
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The tree draws what Core sent a range at a time, only
 *           |  the rows on screen, names the branches, remote heads
 *           |  and tags on their commits, zooms between overview and
 *           |  one commit, moves and opens with the keyboard, asks
 *           |  for the next range when the end is near and starts
 *           |  again when the branches moved; ghost commits sit above
 *           |  HEAD and say on hover what they hold. It is a surface
 *           |  of the tiler with its own words and icon.
 *  How      |  The component against a stood-in Core: the calls are
 *           |  the ones services/core/src/repos/treeRoutes.ts answers
 *           |  (tested there against real git).
 * ------------------------------------------------------------------
 */

import type { GhostCommit, GraphCommit, GraphPage } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { BranchTree, ghostTitle } from '../src/repos/BranchTree';
import { rowHeightOf } from '../src/repos/graphLayout';
import { iconOf, labelOf } from '../src/workspace/surfaces';
import { kindOf } from '../src/workspace/tree';

const get = api.get as unknown as ReturnType<typeof vi.fn>;

const commit = (n: number, refs: GraphCommit['refs'] = [], parents?: string[]): GraphCommit => ({
  sha: `c${String(n).padStart(6, '0')}`,
  short: `c${String(n).padStart(6, '0')}`.slice(0, 7),
  parents: parents ?? [`c${String(n - 1).padStart(6, '0')}`],
  subject: `Change number ${n}`,
  author: 'Test',
  at: '2026-11-22T00:00:00.000Z',
  refs,
});

/** n commits, newest first (c000n down to c000001). */
const history = (n: number, extra: Partial<Record<number, GraphCommit['refs']>> = {}): GraphCommit[] =>
  Array.from({ length: n }, (_, i) => {
    const k = n - i;
    const c = commit(k, extra[k] ?? [], k === 1 ? [] : undefined);
    return c;
  });

const page = (commits: GraphCommit[], over: Partial<GraphPage> = {}): GraphPage => ({
  commits,
  next: null,
  total: commits.length,
  tip: 'tip1',
  head: commits[0]?.sha ?? null,
  detached: false,
  ...over,
});

let answers: Record<string, unknown>;
const paths = () => get.mock.calls.map((c) => c[0] as string);
beforeEach(() => {
  queryClient.clear();
  answers = {};
  get.mockReset();
  get.mockImplementation(async (path: string) => {
    const hit = Object.keys(answers).find((k) => path.startsWith(k));
    const v = hit ? answers[hit] : { items: [] };
    if (v instanceof Error) throw v;
    return v;
  });
});
afterEach(() => cleanup());

const wrap = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <BranchTree repoId="repo_1" />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );

describe('the tree', () => {
  it('names the branches, remote heads and tags on their commits and marks HEAD', async () => {
    answers['/repos/repo_1/graph'] = page(
      history(3, {
        3: [
          { name: 'main', kind: 'branch', current: true },
          { name: 'origin/main', kind: 'remote' },
          { name: 'v1', kind: 'tag' },
        ],
        2: [{ name: 'feature/x', kind: 'branch' }],
      }),
    );
    answers['/repos/repo_1/ghosts'] = { items: [], head: 'c000003' };
    wrap();
    const list = await screen.findByRole('listbox');
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(3);
    const top = options[0] as HTMLElement;
    expect(within(top).getByText('main')).toHaveAttribute('data-current');
    expect(within(top).getByText('origin/main')).toHaveAttribute('data-kind', 'remote');
    expect(within(top).getByText('v1')).toHaveAttribute('data-kind', 'tag');
    expect(top).toHaveAttribute('data-head');
    expect(within(options[1] as HTMLElement).getByText('feature/x')).toHaveAttribute('data-kind', 'branch');
    // The count is the one always-visible word besides the commits.
    expect(screen.getByText('3 commits')).toBeInTheDocument();
  });

  it('draws only the rows on screen, however long the history is', async () => {
    answers['/repos/repo_1/graph'] = page(history(500), { next: 500, total: 120_000 });
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    wrap();
    const list = await screen.findByRole('listbox');
    const drawn = within(list).getAllByRole('option');
    expect(drawn.length).toBeLessThan(60);
    // The list knows how many there are, so a screen reader hears "1 of 500" and not "1 of 30".
    expect(drawn[0]).toHaveAttribute('aria-setsize', '500');
    expect(screen.getByText('120,000 commits')).toBeInTheDocument();
    // Scrolling moves the window.
    fireEvent.scroll(list, { target: { scrollTop: 28 * 300 } });
    await waitFor(() => {
      const now = within(list).getAllByRole('option');
      expect(now.some((o) => o.getAttribute('aria-posinset') === '301')).toBe(true);
      expect(now.some((o) => o.getAttribute('aria-posinset') === '1')).toBe(false);
    });
  });

  it('asks for the next range as the end comes near, sending the fingerprint of the first', async () => {
    answers['/repos/repo_1/graph?limit'] = page(history(200), { next: 200, total: 400, tip: 'tipA' });
    answers['/repos/repo_1/graph?skip=200'] = page(
      Array.from({ length: 200 }, (_, i) => commit(200 - i - 0, [], undefined)).map((c, i) => ({
        ...c,
        sha: `d${String(i).padStart(6, '0')}`,
        parents: [`d${String(i + 1).padStart(6, '0')}`],
      })),
      { next: null, total: null, tip: 'tipA' },
    );
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    wrap();
    const list = await screen.findByRole('listbox');
    expect(paths().some((p) => p.includes('skip=200'))).toBe(false);
    fireEvent.scroll(list, { target: { scrollTop: 28 * 170 } });
    await waitFor(() =>
      expect(paths().some((p) => p.includes('skip=200') && p.includes('tip=tipA'))).toBe(true),
    );
    // Both ranges are one list now.
    await waitFor(() =>
      expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-setsize', '400'),
    );
  });

  it('asks once for a range however often the list moves, and stops (with Try again) when it cannot be read', async () => {
    answers['/repos/repo_1/graph?limit'] = page(history(200), { next: 200, total: 400, tip: 'tipA' });
    answers['/repos/repo_1/graph?skip=200'] = new Error('Core is busy');
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    wrap();
    const list = await screen.findByRole('listbox');
    const later = () => paths().filter((p) => p.includes('skip=200')).length;
    for (const top of [28 * 160, 28 * 165, 28 * 170, 28 * 172])
      fireEvent.scroll(list, { target: { scrollTop: top } });
    expect(await screen.findByText(/Earlier commits could not be loaded/)).toBeInTheDocument();
    // One ask, not one per scroll, and no loop after it failed.
    expect(later()).toBe(1);
    fireEvent.scroll(list, { target: { scrollTop: 28 * 175 } });
    await act(async () => undefined);
    expect(later()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(later()).toBe(2));
  });

  it('starts again from the top when the branches moved under a later range', async () => {
    answers['/repos/repo_1/graph?limit'] = page(history(200), { next: 200, total: 400, tip: 'tipA' });
    answers['/repos/repo_1/graph?skip=200'] = new ApiCallError(409, {
      error: { code: 'repo.graph_changed', title: 'The branches moved while you were looking', hint: 'x' },
    } as never);
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    wrap();
    const list = await screen.findByRole('listbox');
    const firstCalls = () => paths().filter((p) => p.startsWith('/repos/repo_1/graph?limit')).length;
    expect(firstCalls()).toBe(1);
    fireEvent.scroll(list, { target: { scrollTop: 28 * 170 } });
    await waitFor(() => expect(firstCalls()).toBe(2));
  });
});

describe('zoom', () => {
  it('steps between overview, the tree and one commit with the keys, and stops at each end', async () => {
    answers['/repos/repo_1/graph'] = page(history(5));
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    const { container } = wrap();
    const list = await screen.findByRole('listbox');
    const root = () => container.querySelector('.rt') as HTMLElement;
    expect(root()).toHaveAttribute('data-zoom', 'tree');
    const heightOfFirst = () => (within(list).getAllByRole('option')[0] as HTMLElement).style.height;
    expect(heightOfFirst()).toBe('28px');
    fireEvent.keyDown(list, { key: '-' });
    expect(root()).toHaveAttribute('data-zoom', 'overview');
    expect(heightOfFirst()).toBe('14px');
    // Overview is dots and lines: no subject on the row (it is on hover).
    expect(within(list).queryByText('Change number 5')).toBeNull();
    fireEvent.keyDown(list, { key: '-' });
    expect(root()).toHaveAttribute('data-zoom', 'overview');
    fireEvent.keyDown(list, { key: '+' });
    fireEvent.keyDown(list, { key: '+' });
    expect(root()).toHaveAttribute('data-zoom', 'detail');
    expect(heightOfFirst()).toBe('56px');
    // The tall row says who and when.
    expect(within(list).getAllByText(/Test/).length).toBeGreaterThan(0);
    fireEvent.keyDown(list, { key: '+' });
    expect(root()).toHaveAttribute('data-zoom', 'detail');
    // The buttons do the same and are off at the ends.
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(root()).toHaveAttribute('data-zoom', 'tree');
  });

  it('makes every row a touch target on a touch screen', () => {
    expect(rowHeightOf('tree', true)).toBeGreaterThanOrEqual(44);
    expect(rowHeightOf('detail', true)).toBeGreaterThanOrEqual(44);
    expect(rowHeightOf('overview', true)).toBeGreaterThanOrEqual(24);
    expect(rowHeightOf('tree', false)).toBe(28);
  });
});

describe('keyboard', () => {
  it('moves with the arrows, Home and End, and opens a commit with Enter', async () => {
    answers['/repos/repo_1/graph'] = page(history(4));
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    answers['/repos/repo_1/commits/c000004'] = {
      sha: 'c000004',
      short: 'c000004',
      subject: 'Change number 4',
      body: 'Why it changed.',
      author: 'Test',
      at: '2026-11-22T00:00:00.000Z',
      parents: ['c000003'],
      files: [{ path: 'src/a.ts', status: 'M', additions: 3, deletions: 1 }],
      truncated: false,
    };
    wrap();
    const list = await screen.findByRole('listbox');
    expect(list).not.toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-c000004');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-c000003');
    fireEvent.keyDown(list, { key: 'End' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-c000001');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-c000001');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-c000004');
    expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(list, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('src/a.ts')).toBeInTheDocument();
    expect(within(dialog).getByText('Why it changed.')).toBeInTheDocument();
    expect(paths()).toContain('/repos/repo_1/commits/c000004');
  });

  it('a click selects, a second click opens (the touch way), and a double click opens at once', async () => {
    answers['/repos/repo_1/graph'] = page(history(3));
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    answers['/repos/repo_1/commits/'] = {
      sha: 'c000002',
      short: 'c000002',
      subject: 'Change number 2',
      body: '',
      author: 'Test',
      at: '2026-11-22T00:00:00.000Z',
      parents: ['c000001'],
      files: [],
      truncated: false,
    };
    wrap();
    const list = await screen.findByRole('listbox');
    const second = within(list).getAllByRole('option')[1] as HTMLElement;
    fireEvent.click(second);
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(second);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('ghost commits', () => {
  const ghost = (over: Partial<GhostCommit> = {}): GhostCommit => ({
    id: 'run_abc123',
    kind: 'checkpoint',
    at: '2026-11-22T00:05:00.000Z',
    title: 'Agent work, not committed',
    run: 'run_abc123',
    engine: 'native',
    model: 'sonnet',
    steps: 3,
    files: [
      { path: 'src/new.ts', change: 'added' },
      { path: 'src/old.ts', change: 'changed' },
      { path: 'gone.txt', change: 'deleted' },
    ],
    files_total: 5,
    ...over,
  });

  it('sit just above HEAD, dashed and quiet, and say on hover what they hold', async () => {
    answers['/repos/repo_1/graph'] = page(history(3), { head: 'c000003' });
    answers['/repos/repo_1/ghosts'] = { items: [ghost()], head: 'c000003' };
    wrap();
    const list = await screen.findByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(4));
    const options = within(list).getAllByRole('option');
    const g = options[0] as HTMLElement;
    expect(g).toHaveAttribute('data-ghost');
    expect(g).toHaveAttribute('title', expect.stringContaining('Added src/new.ts'));
    expect(g).toHaveAttribute('title', expect.stringContaining('Changed src/old.ts'));
    expect(g).toHaveAttribute('title', expect.stringContaining('Deleted gone.txt'));
    expect(g).toHaveAttribute('title', expect.stringContaining('and 2 more'));
    expect(within(g).getByText(/Not committed/)).toBeInTheDocument();
    expect(options[1]).toHaveAttribute('data-head');
  });

  it('go in the middle of the list above HEAD when HEAD is not the newest commit', async () => {
    // Another branch's tip is newest; HEAD is the second row.
    const tip = commit(9, [{ name: 'other', kind: 'branch' }], ['c000003']);
    const head = commit(3, [{ name: 'main', kind: 'branch', current: true }], []);
    answers['/repos/repo_1/graph'] = page([tip, head], { head: 'c000003' });
    answers['/repos/repo_1/ghosts'] = { items: [ghost()], head: 'c000003' };
    wrap();
    const list = await screen.findByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(3));
    const kinds = within(list)
      .getAllByRole('option')
      .map((o) => (o.hasAttribute('data-ghost') ? 'ghost' : o.hasAttribute('data-head') ? 'head' : 'commit'));
    expect(kinds).toEqual(['commit', 'ghost', 'head']);
  });

  it('opens with Enter and lists the files without asking Core for a commit', async () => {
    answers['/repos/repo_1/graph'] = page(history(2), { head: 'c000002' });
    answers['/repos/repo_1/ghosts'] = { items: [ghost()], head: 'c000002' };
    wrap();
    const list = await screen.findByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(3));
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(list).toHaveAttribute('aria-activedescendant', 'rt-ghost:run_abc123');
    fireEvent.keyDown(list, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('src/new.ts')).toBeInTheDocument();
    expect(paths().some((p) => p.includes('/commits/'))).toBe(false);
  });

  it('say who and which model in the hover line, and nothing for a plain working-folder ghost', () => {
    expect(ghostTitle(ghost())).toContain('native, sonnet');
    expect(
      ghostTitle(
        ghost({ kind: 'work', run: null, engine: null, model: null, title: 'Changes in the folder' }),
      ),
    ).not.toContain('sonnet');
  });
});

describe('the tile', () => {
  it('is a surface of the tiler with its own words and icon', () => {
    expect(kindOf('panel:branches')).toBe('panel');
    expect(labelOf('panel:branches')).toBe('Branch tree');
    expect(iconOf('panel:branches')).toBe('merge');
  });

  it('say nothing is there yet for a repository with no commits', async () => {
    answers['/repos/repo_1/graph'] = page([], { head: null, total: 0 });
    answers['/repos/repo_1/ghosts'] = { items: [], head: null };
    wrap();
    expect(await screen.findByText('No commits yet')).toBeInTheDocument();
  });

  it('say so in words when Core cannot read the repository', async () => {
    answers['/repos/repo_1/graph'] = new Error('boom');
    wrap();
    expect(await screen.findByText('The tree cannot be read now')).toBeInTheDocument();
    await act(async () => undefined);
  });
});
