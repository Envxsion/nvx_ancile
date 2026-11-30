/**
 * ------------------------------------------------------------------
 *  Title    |  A run in its own folder: the card (RP2a)
 *  Ref      |  apps/cockpit/src/worktrees/WorktreeCard.tsx
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A run that shared the folder draws nothing; a finished
 *           |  one offers review, merge, keep and discard; a merge
 *           |  over a file changed meanwhile asks first; discarding
 *           |  work that is in no other branch asks first; the card
 *           |  always says a worktree is not a sandbox.
 *  How      |  The card on its own, and the card for a run against a
 *           |  stand-in Core (the api module is replaced).
 * ------------------------------------------------------------------
 */

import { WORKTREE_NOT_SANDBOX, type WorktreeCard } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { WorktreeCardView, WorktreeRunCard } from '../src/worktrees/WorktreeCard';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const post = api.post as unknown as ReturnType<typeof vi.fn>;

const card = (over: Partial<WorktreeCard> = {}): WorktreeCard => ({
  id: 'wt_1',
  run_id: 'run_1',
  engine: 'builtin',
  model: null,
  mode: 'worktree',
  status: 'finished',
  branch: 'ancile/run1-fix',
  base_branch: 'main',
  base_sha: 'a'.repeat(40),
  path: 'C:/data/worktrees/x',
  rel: '',
  project_dir: 'C:/work/project',
  created_at: '2026-11-23T01:00:00.000Z',
  ended_at: '2026-11-23T01:20:00.000Z',
  setup: { state: 'none', command: null, exit_code: null, output_tail: null, reason: null },
  notes: [],
  changes: {
    files: 2,
    additions: 5,
    deletions: 1,
    commits: 1,
    uncommitted: false,
    unmerged: true,
    overlap: [],
  },
  layout: {
    kind: 'split',
    on: null,
    why: 'It works on different files from the other run, so it has its own folder.',
  },
  resources: [],
  overlaps: [],
  queue: null,
  offers: ['review', 'merge', 'keep', 'discard'],
  not_sandbox: WORKTREE_NOT_SANDBOX,
  ...over,
});

const apiError = (code: string, title: string, hint: string, detail?: string) =>
  new ApiCallError(409, {
    error: {
      code,
      title,
      hint,
      retryable: false,
      trace_id: 't',
      attempts: [],
      context: {},
      ...(detail && { detail }),
    },
  });

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  queryClient.clear();
  get.mockReset();
  post.mockReset();
});
afterEach(cleanup);

describe('the card', () => {
  it('a finished run offers the four things, says what it changed, and says it is not a sandbox', () => {
    const act = vi.fn();
    render(<WorktreeCardView card={card()} onAct={act} />);
    expect(screen.getByText('Finished in its own folder')).toBeTruthy();
    expect(screen.getByText('2 files changed, 5 added and 1 removed, in 1 commit.')).toBeTruthy();
    expect(screen.getByText(WORKTREE_NOT_SANDBOX)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Merge into main' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'merge' });
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep the branch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(act.mock.calls.map((c) => (c[0] as { op: string }).op)).toEqual([
      'merge',
      'review',
      'keep',
      'discard',
    ]);
  });

  it('an interrupted run says what it kept; a run that is still working offers nothing yet', () => {
    const { rerender } = render(<WorktreeCardView card={card({ status: 'interrupted' })} onAct={vi.fn()} />);
    expect(screen.getByText(/Stopped before it finished/)).toBeTruthy();
    rerender(
      <WorktreeCardView card={card({ status: 'running', changes: null, offers: [] })} onAct={vi.fn()} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(WORKTREE_NOT_SANDBOX)).toBeTruthy();
  });

  it('a copy of a folder without git says so on its button; a discarded one draws nothing', () => {
    const { container, rerender } = render(
      <WorktreeCardView card={card({ mode: 'snapshot', branch: null, base_branch: null })} onAct={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Copy changes back' })).toBeTruthy();
    rerender(<WorktreeCardView card={card({ status: 'discarded' })} onAct={vi.fn()} />);
    expect(container.textContent).toBe('');
  });

  it('files changed in your folder meanwhile are named before the merge', () => {
    render(
      <WorktreeCardView
        card={card({ changes: { ...card().changes!, overlap: ['src/login.ts'] } })}
        onAct={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/Also changed in your folder since this run started: src\/login\.ts\./),
    ).toBeTruthy();
  });

  it('the setup command waits for a click, and says so', () => {
    const act = vi.fn();
    render(
      <WorktreeCardView
        card={card({
          setup: {
            state: 'needs_approval',
            command: 'make deps',
            exit_code: null,
            output_tail: null,
            reason: null,
          },
        })}
        onAct={act}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run setup' }));
    expect(act).toHaveBeenCalledWith({ op: 'setup' });
  });
});

describe('overlaps, stacking and the merge queue', () => {
  const overlapping = card({
    status: 'running',
    changes: null,
    offers: ['pause', 'stack'],
    overlaps: [{ run_id: 'run_other', branch: 'ancile/other-fix', files: ['src/login.ts'] }],
  });

  it('runs heading for the same file are said on the card, with Pause this run and Move it onto the other run', () => {
    const act = vi.fn();
    render(<WorktreeCardView card={overlapping} onAct={act} />);
    expect(screen.getByText(/overlaps another run's in src\/login\.ts/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause this run' }));
    fireEvent.click(screen.getByRole('button', { name: "Move it onto the other run's branch" }));
    expect(act.mock.calls.map((c) => c[0])).toEqual([
      { op: 'pause' },
      { op: 'stack', onto_run: 'run_other' },
    ]);
  });

  it('a stacked run says why; a finished run can be added to the merge queue', () => {
    const act = vi.fn();
    render(
      <WorktreeCardView
        card={card({
          layout: { kind: 'stacked', on: 'run_other', why: "It starts from that run's work." },
          offers: ['review', 'merge', 'queue'],
        })}
        onAct={act}
      />,
    );
    expect(screen.getByText("It starts from that run's work.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the merge queue' }));
    expect(act).toHaveBeenCalledWith({ op: 'queue' });
  });

  it('files joined by code are shown and wait for a yes; a conflict is left for the resolver', () => {
    const act = vi.fn();
    const queue = (over: object) => ({
      state: 'needs_confirm' as const,
      position: null,
      joins: [],
      conflicts: [],
      approval: null,
      output_tail: null,
      note: null,
      ...over,
    });
    const { rerender } = render(
      <WorktreeCardView
        card={card({
          offers: ['review', 'confirm'],
          queue: queue({
            joins: [{ path: 'src/index.ts', hunks: 1, preview: '1 place where both sides added lines' }],
          }),
        })}
        onAct={act}
      />,
    );
    expect(screen.getByText(/src\/index\.ts: 1 place where both sides added lines/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep both and continue' }));
    expect(act).toHaveBeenCalledWith({ op: 'confirm' });
    rerender(
      <WorktreeCardView
        card={card({
          offers: ['review', 'queue'],
          queue: queue({
            state: 'needs_resolution',
            conflicts: ['a.txt'],
            note: 'a.txt conflicts with main.',
          }),
        })}
        onAct={act}
      />,
    );
    expect(screen.getByText('a.txt conflicts with main.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep both and continue' })).toBeNull();
  });
});

describe('the card for a run, against Core', () => {
  it('a run that shared its folder draws nothing', async () => {
    get.mockResolvedValue({ items: [] });
    const { container } = wrap(<WorktreeRunCard runId="run_1" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/worktrees?run_id=run_1'));
    expect(container.textContent).toBe('');
  });

  it('a merge over a file changed meanwhile asks first, and "Merge anyway" sends the acknowledgement', async () => {
    get.mockResolvedValue({ items: [card()] });
    post
      .mockRejectedValueOnce(
        apiError(
          'worktree.overlap',
          '1 file was changed here since this run started',
          'Review them.',
          'a.txt',
        ),
      )
      .mockResolvedValueOnce({
        card: card({ status: 'merged', offers: [] }),
        merge: { output: 'ok', conflicts: [] },
      });
    wrap(<WorktreeRunCard runId="run_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Merge into main' }));
    expect(await screen.findByText(/a\.txt was changed in your folder since this run started/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Merge anyway' }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith('/worktrees/wt_1/actions', {
        op: 'merge',
        acknowledge_overlap: true,
      }),
    );
  });

  it('discarding work that is in no other branch asks, and only "Discard anyway" confirms', async () => {
    get.mockResolvedValue({ items: [card()] });
    post
      .mockRejectedValueOnce(
        apiError(
          'worktree.unmerged',
          'This run has 1 commit that is in no other branch',
          'Merge them first.',
        ),
      )
      .mockResolvedValueOnce({ card: card({ status: 'discarded', offers: [] }) });
    wrap(<WorktreeRunCard runId="run_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(await screen.findByText(/1 commit that is in no other branch/)).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard anyway' }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith('/worktrees/wt_1/actions', {
        op: 'discard',
        confirm_unmerged: true,
      }),
    );
  });

  it('Review changes lists the files', async () => {
    get.mockResolvedValue({ items: [card()] });
    post.mockResolvedValueOnce({
      card: card(),
      review: {
        id: 'wt_1',
        files: [{ path: 'src/login.ts', status: 'M', additions: 3, deletions: 1 }],
        more: 0,
        commits: [],
      },
    });
    wrap(<WorktreeRunCard runId="run_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review changes' }));
    expect(await screen.findByText('src/login.ts')).toBeTruthy();
  });
});
