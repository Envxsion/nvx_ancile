/**
 * ------------------------------------------------------------------
 *  Title    |  The repository workspace, phase A (RP1a)
 *  Ref      |  RP1a · docs/repos.md
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The Repo panel shows one Sync button with the single
 *           |  next step; a push stops to show what the check found;
 *           |  a merge shows its conflicts first and Abort after;
 *           |  switching with changes asks; parts and lines of a file
 *           |  can be staged; an agent's commit is marked and the top
 *           |  unpushed commit can be undone with its message coming
 *           |  back to the box.
 *  How      |  The components against a stood-in Core: the calls they
 *           |  make are the ones the routes in services/core/src/repos
 *           |  answer (those are tested there against real git).
 * ------------------------------------------------------------------
 */

import type { RepoStatus } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { BranchBar } from '../src/repos/BranchBar';
import { CommitLog, madeBy } from '../src/repos/CommitLog';
import { CompareDialog } from '../src/repos/CompareDialog';
import { useCommitDrafts } from '../src/repos/draft';
import { HunkPicker, selectionOf } from '../src/repos/HunkPicker';
import { previewWords } from '../src/repos/MergeDialog';
import { OperationNote } from '../src/repos/RepoPanel';
import { useRepoRun } from '../src/repos/run';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const post = api.post as unknown as ReturnType<typeof vi.fn>;
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const status = (over: Partial<RepoStatus> = {}): RepoStatus => ({
  branch: 'main',
  head: 'abc1234',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  files: [],
  operation: null,
  remotes: [{ name: 'origin', url: 'https://example.test/a/b.git' }],
  github: null,
  checked_at: '2026-11-22T00:00:00.000Z',
  ...over,
});

const syncOf = (over: Record<string, unknown> = {}) => ({
  action: 'fetch',
  label: 'Fetch',
  detail: 'Up to date with origin/main. Look for new commits on the remote.',
  ahead: 0,
  behind: 0,
  merge_pull: false,
  disabled_reason: null,
  force: {
    available: false,
    reason: 'Force push is only offered after NVX Ancile has rewritten this branch.',
  },
  last_fetched: null,
  ...over,
});

/** Core's answers by path; anything not named is an empty list. */
let answers: Record<string, unknown>;
beforeEach(() => {
  queryClient.clear();
  answers = {};
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (path: string) => {
    const hit = Object.keys(answers).find((k) => path.startsWith(k));
    if (hit) return answers[hit];
    return { items: [] };
  });
  post.mockResolvedValue({ ok: true, output: '' });
  useCommitDrafts.setState({ drafts: {} });
});
afterEach(() => cleanup());

function Bar({ s = status() }: { s?: RepoStatus }) {
  const { busy, run, dialog } = useRepoRun('repo_1');
  return (
    <>
      <BranchBar repoId="repo_1" status={s} busy={busy} run={run} />
      {dialog}
    </>
  );
}

/** Opens the sync menu the way a press does: Radix opens on pointer down, then keys keep it open. */
const openMore = () => {
  const more = screen.getByRole('button', { name: 'More ways to sync' });
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.keyDown(more, { key: 'Enter' });
};

const opsPosted = () => post.mock.calls.map((c) => (c[1] as { op: string }).op);
const lastOp = () => post.mock.calls.at(-1)?.[1] as Record<string, unknown>;

describe('Sync shows the single next action', () => {
  it('one button, named for the step Core chose, that posts the sync operation', async () => {
    answers['/repos/repo_1/sync'] = syncOf({
      action: 'pull',
      label: 'Pull',
      behind: 2,
      ahead: 1,
      merge_pull: true,
      detail: 'Both sides have new commits.',
    });
    wrap(<Bar s={status({ ahead: 1, behind: 2 })} />);
    const btn = await screen.findByRole('button', { name: /^Pull/ });
    expect(btn).toBeEnabled();
    expect(btn).toHaveAttribute('title', 'Both sides have new commits.');
    // Never "Pull then push": Fetch, Pull and Push are not three buttons any more.
    expect(screen.queryByRole('button', { name: /^Push/ })).toBeNull();
    fireEvent.click(btn);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/repos/repo_1/actions', { op: 'sync' }));
  });

  it('reads Publish branch with no upstream, and is off with its reason when there is nothing to do', async () => {
    answers['/repos/repo_1/sync'] = syncOf({ action: 'publish', label: 'Publish branch' });
    const { unmount } = wrap(<Bar s={status({ upstream: null })} />);
    expect(await screen.findByRole('button', { name: /Publish branch/ })).toBeEnabled();
    unmount();
    queryClient.clear();
    answers['/repos/repo_1/sync'] = syncOf({
      action: 'none',
      label: 'Sync',
      detail: 'This repository has no remote. Add one to sync.',
      disabled_reason: 'This repository has no remote. Add one to sync.',
    });
    wrap(<Bar s={status({ remotes: [], upstream: null })} />);
    expect(await screen.findByRole('button', { name: /^Sync/ })).toBeDisabled();
    expect(await screen.findByText(/no remote/i)).toBeInTheDocument();
  });

  it('a force push is in the menu only when Core says the branch was rewritten, and asks first', async () => {
    answers['/repos/repo_1/sync'] = syncOf({ action: 'pull', label: 'Pull', behind: 1, ahead: 1 });
    const { unmount } = wrap(<Bar s={status({ ahead: 1, behind: 1 })} />);
    await screen.findByRole('button', { name: /^Pull/ });
    openMore();
    await screen.findByRole('menuitem', { name: /Compare branches/ });
    expect(screen.queryByRole('menuitem', { name: /Force push/ })).toBeNull();
    unmount();
    queryClient.clear();

    answers['/repos/repo_1/sync'] = syncOf({
      action: 'pull',
      label: 'Pull',
      behind: 1,
      ahead: 1,
      force: { available: true, reason: null },
    });
    wrap(<Bar s={status({ ahead: 1, behind: 1 })} />);
    await screen.findByRole('button', { name: /^Pull/ });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/repos/repo_1/sync'));
    openMore();
    fireEvent.click(await screen.findByRole('menuitem', { name: /Force push/ }));
    // A confirm comes first; nothing is sent until it is answered.
    expect(opsPosted()).not.toContain('force_push');
    fireEvent.click(await screen.findByRole('button', { name: 'Force push' }));
    await waitFor(() => expect(opsPosted()).toContain('force_push'));
  });
});

const refused = (code: string) =>
  new ApiCallError(409, {
    error: {
      code,
      title: 'Check before pushing',
      hint: 'Look at it.',
      retryable: false,
      trace_id: 't',
      attempts: [],
      context: { service: 'core' },
    },
  } as never);

describe('the check before a push', () => {
  it('stops to show what was found, without the secret, and pushes anyway only when you say so', async () => {
    answers['/repos/repo_1/sync'] = syncOf({ action: 'push', label: 'Push', ahead: 1 });
    answers['/repos/repo_1/push-check'] = {
      commits: 1,
      incomplete: false,
      findings: [
        {
          kind: 'secret',
          path: 'src/config.ts',
          commit: 'abc1234',
          detail: 'Looks like a key or token on line 2.',
        },
      ],
    };
    post.mockRejectedValueOnce(refused('repo.push_findings'));
    wrap(<Bar s={status({ ahead: 1 })} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Push/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('src/config.ts')).toBeInTheDocument();
    expect(within(dialog).getByText(/line 2/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Push anyway' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(lastOp()).toEqual({ op: 'sync', acknowledge: true });
  });

  it('Cancel sends nothing', async () => {
    answers['/repos/repo_1/sync'] = syncOf({ action: 'push', label: 'Push', ahead: 1 });
    answers['/repos/repo_1/push-check'] = {
      commits: 1,
      incomplete: false,
      findings: [
        { kind: 'large_file', path: 'big.bin', commit: 'abc1234', detail: '60 MB, over the 50 MB limit.' },
      ],
    };
    post.mockRejectedValueOnce(refused('repo.push_findings'));
    wrap(<Bar s={status({ ahead: 1 })} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Push/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('switching branch with changes', () => {
  const dirty = status({ files: [{ path: 'a.ts', staged: '.', unstaged: 'M' }] });
  const open = async () => {
    answers['/repos/repo_1/sync'] = syncOf();
    answers['/repos/repo_1/branches'] = {
      items: [
        { name: 'main', current: true, upstream: 'origin/main', remote: false },
        { name: 'other', current: false, upstream: null, remote: false },
      ],
    };
    wrap(<Bar s={dirty} />);
    fireEvent.click(await screen.findByTitle('Switch branch'));
    fireEvent.click(await screen.findByRole('button', { name: 'other' }));
    return screen.findByRole('dialog');
  };

  it('asks, and leaving them on this branch posts the choice', async () => {
    const dialog = await open();
    expect(within(dialog).getByText(/changes in 1 file/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave them on main' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'switch', branch: 'other', changes: 'leave' }));
  });

  it('bringing them along posts that choice, and Cancel posts nothing', async () => {
    let dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(post).not.toHaveBeenCalled();
    cleanup();
    queryClient.clear();
    dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bring them to other' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'switch', branch: 'other', changes: 'bring' }));
  });

  it('with a clean folder a switch just happens', async () => {
    answers['/repos/repo_1/sync'] = syncOf();
    answers['/repos/repo_1/branches'] = {
      items: [
        { name: 'main', current: true, upstream: null, remote: false },
        { name: 'other', current: false, upstream: null, remote: false },
      ],
    };
    wrap(<Bar />);
    fireEvent.click(await screen.findByTitle('Switch branch'));
    fireEvent.click(await screen.findByRole('button', { name: 'other' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'switch', branch: 'other' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers the changes left on a branch back when you return to it', async () => {
    answers['/repos/repo_1/sync'] = syncOf();
    answers['/repos/repo_1/stashes'] = {
      items: [{ sha: 'deadbee', branch: 'main', at: '2026-11-22T00:00:00.000Z', files: ['a.ts', 'b.ts'] }],
    };
    wrap(<Bar />);
    expect(await screen.findByText(/You left changes on main \(2 files\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bring them back' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'stash_apply', sha: 'deadbee' }));
  });
});

describe('merge with a preview', () => {
  const openMerge = async () => {
    answers['/repos/repo_1/sync'] = syncOf();
    answers['/repos/repo_1/branches'] = {
      items: [
        { name: 'main', current: true, upstream: null, remote: false },
        { name: 'side', current: false, upstream: null, remote: false },
      ],
    };
    wrap(<Bar />);
    await screen.findByRole('button', { name: /^Fetch/ });
    openMore();
    fireEvent.click(await screen.findByRole('menuitem', { name: /Merge a branch into main/ }));
    return screen.findByRole('dialog');
  };

  it('lists the conflicting files before anything is touched, then merges', async () => {
    answers['/repos/repo_1/merge-preview'] = {
      branch: 'side',
      into: 'main',
      supported: true,
      message: null,
      git_version: '2.50.0',
      state: 'conflicts',
      conflicts: ['a.txt', 'docs/b.md'],
      commits: 2,
    };
    const dialog = await openMerge();
    await within(dialog).findByRole('option', { name: 'side' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Branch to merge in' }), {
      target: { value: 'side' },
    });
    expect(await within(dialog).findByText('a.txt')).toBeInTheDocument();
    expect(within(dialog).getByText('docs/b.md')).toBeInTheDocument();
    expect(within(dialog).getByText(/2 files would conflict/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge side' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'merge', branch: 'side' }));
  });

  it('with an old Git says to update it, and still allows the merge', async () => {
    answers['/repos/repo_1/merge-preview'] = {
      branch: 'side',
      into: 'main',
      supported: false,
      message: 'Update Git to preview conflicts',
      git_version: '2.37.1',
      state: 'unknown',
      conflicts: [],
      commits: 1,
    };
    const dialog = await openMerge();
    await within(dialog).findByRole('option', { name: 'side' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Branch to merge in' }), {
      target: { value: 'side' },
    });
    expect(await within(dialog).findByText('Update Git to preview conflicts')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Merge side' })).toBeEnabled();
  });

  it('nothing to merge disables the button and says so', async () => {
    answers['/repos/repo_1/merge-preview'] = {
      branch: 'side',
      into: 'main',
      supported: true,
      message: 'main already has everything in side.',
      git_version: '2.50.0',
      state: 'up_to_date',
      conflicts: [],
      commits: 0,
    };
    const dialog = await openMerge();
    await within(dialog).findByRole('option', { name: 'side' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Branch to merge in' }), {
      target: { value: 'side' },
    });
    expect(await within(dialog).findByText('main already has everything in side.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Merge side' })).toBeDisabled();
  });

  it('says it in words for every state', () => {
    const base = { branch: 'x', into: 'main', supported: true, message: null, git_version: null, commits: 3 };
    expect(previewWords({ ...base, state: 'clean', conflicts: [] })).toBe(
      'No conflicts. 3 commits would come in.',
    );
    expect(previewWords({ ...base, state: 'fast_forward', conflicts: [], commits: 1 })).toBe(
      'No conflicts. main would move forward by 1 commit.',
    );
    expect(previewWords({ ...base, state: 'conflicts', conflicts: ['a'], commits: 1 })).toBe(
      '1 file would conflict. 1 commit would come in.',
    );
  });

  it('a merge that stopped on conflicts shows Abort, and Abort posts it', async () => {
    const s = status({
      operation: 'merge',
      files: [
        { path: 'a.txt', staged: 'U', unstaged: 'U' },
        { path: 'b.txt', staged: 'M', unstaged: '.' },
      ],
    });
    const H = () => {
      const { busy, run } = useRepoRun('repo_1');
      return <OperationNote status={s} busy={busy} run={run} />;
    };
    wrap(<H />);
    expect(screen.getByText(/Merge stopped: 1 file has conflicts/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abort merge' }));
    await waitFor(() => expect(lastOp()).toEqual({ op: 'merge_abort' }));
  });
});

describe('compare branches', () => {
  it('says how far apart two branches are and lists the files', async () => {
    answers['/repos/repo_1/branches'] = {
      items: [
        { name: 'main', current: true, upstream: null, remote: false },
        { name: 'feature', current: false, upstream: null, remote: false },
      ],
    };
    answers['/repos/repo_1/compare'] = {
      base: 'main',
      head: 'feature',
      ahead: 2,
      behind: 1,
      commits_ahead: [
        {
          sha: 'a'.repeat(40),
          short: 'aaaaaaa',
          subject: 'adds a thing',
          author: 'T',
          at: '2026-11-22T00:00:00.000Z',
        },
      ],
      commits_behind: [],
      files: [{ path: 'src/a.ts', status: 'M', additions: 3, deletions: 1 }],
      truncated: false,
    };
    wrap(<CompareDialog repoId="repo_1" current="main" open onClose={() => undefined} />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(await within(dialog).findByRole('combobox', { name: 'To' }), {
      target: { value: 'feature' },
    });
    expect(await within(dialog).findByText(/2 commits ahead of and 1 commit behind/)).toBeInTheDocument();
    expect(within(dialog).getByText('src/a.ts')).toBeInTheDocument();
    expect(within(dialog).getByText('adds a thing')).toBeInTheDocument();
  });
});

describe('stage by part or line', () => {
  const hunks = {
    path: 'big.txt',
    staged: false,
    patchable: true,
    reason: null,
    truncated: false,
    digest: 'abc123def456',
    hunks: [
      {
        index: 0,
        header: '@@ -1,3 +1,3 @@',
        old_start: 1,
        old_count: 3,
        new_start: 1,
        new_count: 3,
        whole_only: false,
        lines: [
          { kind: 'context', text: 'one', old_no: 1, new_no: 1 },
          { kind: 'del', text: 'two', old_no: 2, new_no: null },
          { kind: 'add', text: 'TWO', old_no: null, new_no: 2 },
          { kind: 'add', text: 'TWO and a half', old_no: null, new_no: 3 },
        ],
      },
      {
        index: 1,
        header: '@@ -20,2 +21,2 @@',
        old_start: 20,
        old_count: 2,
        new_start: 21,
        new_count: 2,
        whole_only: false,
        lines: [
          { kind: 'context', text: 'twenty', old_no: 20, new_no: 21 },
          { kind: 'add', text: 'twenty-one', old_no: null, new_no: 22 },
        ],
      },
    ],
  };
  const picker = (staged = false) => {
    const H = () => {
      const { busy, run } = useRepoRun('repo_1');
      return (
        <HunkPicker
          repoId="repo_1"
          path="big.txt"
          staged={staged}
          run={run}
          busy={busy}
          fallback={<p>PLAIN DIFF</p>}
        />
      );
    };
    return wrap(<H />);
  };

  it('ticking lines stages exactly those, with the digest of what was on screen', async () => {
    answers['/repos/repo_1/hunks'] = hunks;
    picker();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Remove line 2' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Add line 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stage 2 lines' }));
    await waitFor(() =>
      expect(lastOp()).toEqual({
        op: 'stage_patch',
        path: 'big.txt',
        selection: [{ hunk: 0, lines: [1, 2] }],
        digest: 'abc123def456',
      }),
    );
  });

  it('Stage part takes the whole hunk', async () => {
    answers['/repos/repo_1/hunks'] = hunks;
    picker();
    const buttons = await screen.findAllByRole('button', { name: 'Stage part' });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1] as HTMLElement);
    await waitFor(() =>
      expect(lastOp()).toEqual({
        op: 'stage_patch',
        path: 'big.txt',
        selection: [{ hunk: 1 }],
        digest: 'abc123def456',
      }),
    );
  });

  it('on a staged file the same controls take parts out', async () => {
    answers['/repos/repo_1/hunks'] = { ...hunks, staged: true };
    picker(true);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Unstage part' }))[0] as HTMLElement);
    await waitFor(() =>
      expect(lastOp()).toEqual({
        op: 'stage_patch',
        path: 'big.txt',
        selection: [{ hunk: 0 }],
        digest: 'abc123def456',
        unstage: true,
      }),
    );
  });

  it('a file that goes in whole says why and shows the plain diff', async () => {
    answers['/repos/repo_1/hunks'] = {
      ...hunks,
      patchable: false,
      reason: 'A binary file goes in whole.',
      hunks: [],
    };
    picker();
    expect(await screen.findByText('A binary file goes in whole.')).toBeInTheDocument();
    expect(screen.getByText('PLAIN DIFF')).toBeInTheDocument();
  });

  it('a hunk that ends a file with no newline cannot be ticked by line', async () => {
    const [first] = hunks.hunks;
    answers['/repos/repo_1/hunks'] = { ...hunks, hunks: [{ ...first, whole_only: true }] };
    picker();
    expect(await screen.findByRole('checkbox', { name: 'Remove line 2' })).toBeDisabled();
  });

  it('groups ticked lines by hunk', () => {
    expect(selectionOf(new Set(['1:3', '0:2', '1:1', '0:5']))).toEqual([
      { hunk: 0, lines: [2, 5] },
      { hunk: 1, lines: [1, 3] },
    ]);
  });
});

describe('who made a commit, and undo', () => {
  const commit = (over: Record<string, unknown> = {}) => ({
    sha: 'f'.repeat(40),
    short: 'fffffff',
    subject: 'feat: a thing',
    author: 'Test',
    at: '2026-11-22T00:00:00.000Z',
    ...over,
  });

  it('marks an agent commit with its run and model on hover, and says nothing about a person commit', () => {
    expect(madeBy(null)).toBeNull();
    expect(madeBy({ author: 'person', run: null, model: null, proposed_by: null })).toBeNull();
    expect(
      madeBy({
        author: 'agent:run_01HABCDEF',
        run: 'run_01HABCDEF',
        model: 'claude-sonnet-5-5',
        proposed_by: null,
      }),
    ).toEqual({
      label: 'Agent',
      title: 'An agent made this commit. Run run_01HABCDEF. Model claude-sonnet-5-5.',
    });
    expect(madeBy({ author: 'automation:nightly', run: null, model: null, proposed_by: null })?.label).toBe(
      'Automation',
    );
  });

  it('draws the mark in the row, and Undo on the top unpushed commit puts its message in the commit box', async () => {
    answers['/repos/repo_1/log'] = {
      items: [
        commit({
          authorship: {
            author: 'agent:run_01HABCDEF',
            run: 'run_01HABCDEF',
            model: 'claude-sonnet-5-5',
            proposed_by: null,
          },
        }),
        commit({ sha: 'e'.repeat(40), short: 'eeeeeee', subject: 'older, by hand' }),
      ],
    };
    answers['/repos/repo_1/undo-commit'] = {
      available: true,
      reason: null,
      sha: 'f'.repeat(40),
      subject: 'feat: a thing',
    };
    post.mockResolvedValueOnce({
      ok: true,
      output: 'Undid it.',
      undone: { sha: 'f'.repeat(40), subject: 'feat: a thing', message: 'feat: a thing\n\nThe long reason.' },
    });
    const H = () => {
      const { busy, run } = useRepoRun('repo_1');
      return <CommitLog repoId="repo_1" run={run} busy={busy} />;
    };
    wrap(<H />);
    const badge = await screen.findByText('Agent');
    expect(badge).toHaveAttribute('title', expect.stringContaining('run_01HABCDEF'));
    expect(screen.getAllByText('Agent')).toHaveLength(1);
    // Only the top row offers Undo.
    const undo = await screen.findAllByRole('button', { name: /^Undo "/ });
    expect(undo).toHaveLength(1);
    fireEvent.click(undo[0] as HTMLElement);
    await waitFor(() => expect(lastOp()).toEqual({ op: 'undo_commit' }));
    await waitFor(() =>
      expect(useCommitDrafts.getState().drafts.repo_1).toBe('feat: a thing\n\nThe long reason.'),
    );
  });

  it('offers no Undo on a pushed commit', async () => {
    answers['/repos/repo_1/log'] = { items: [commit()] };
    answers['/repos/repo_1/undo-commit'] = {
      available: false,
      reason: 'This commit has been pushed.',
      sha: null,
      subject: null,
    };
    const H = () => {
      const { busy, run } = useRepoRun('repo_1');
      return <CommitLog repoId="repo_1" run={run} busy={busy} />;
    };
    wrap(<H />);
    await screen.findByText('feat: a thing');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/repos/repo_1/undo-commit'));
    expect(screen.queryByRole('button', { name: /^Undo "/ })).toBeNull();
  });
});
