/**
 * ------------------------------------------------------------------
 *  Title    |  The Task tab's actions
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8, 6, HO2c)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The check lists every line with what to do and stops
 *           |  at a line that blocks; Resume goes on only when the
 *           |  lines were read; a critical handover that waits says
 *           |  so and offers the confirmation; Hand to Claude Code
 *           |  names what goes as text before anything is sent; Resume
 *           |  and the waiting note show only when they apply.
 * ------------------------------------------------------------------
 */

import type { ResumeCheck, TaskStateView } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ResumeLines } from '../src/drawer/ResumeLines';
import { TaskPanel } from '../src/drawer/TaskPanel';
import { api } from '../src/lib/api';
import { checkHeadline } from '../src/lib/handover';
import { queryClient } from '../src/lib/query';
import { useUi } from '../src/state/ui';

const get = (api as unknown as { get: ReturnType<typeof vi.fn> }).get;
const post = (api as unknown as { post: ReturnType<typeof vi.fn> }).post;
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

function state(over: Record<string, unknown> = {}) {
  return {
    v: 1,
    goal: { text: 'Move the login to the new API', source: 'model' },
    plan: [],
    plan_source: null,
    next_source: null,
    dismissed: [],
    decisions: [{ seq: 2, what: 'Keep the cookie name', why: 'Other apps read it' }],
    files: [],
    notes: [],
    memory_proposals: [],
    sources: [],
    approvals: [],
    items: [],
    next: 'Run the login tests',
    steps: [],
    handoff: null,
    resume: null,
    env: null,
    summary_ids: [],
    refreshed_seq: null,
    refresh_failed_seq: null,
    folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
    last_seq: 10,
    ...over,
  };
}
const view = (over: Record<string, unknown> = {}): TaskStateView =>
  ({
    thread_id: 'thr_1',
    run_id: 'run_1',
    rev: 4,
    shown: true,
    state: state(over),
    render: {
      text: 'x',
      tokens: 100,
      folded: { decisions: 0, closed_items: 0, files: 0, plan: 0, open_items: 0 },
      over: false,
    },
    refreshed_at: null,
    refresh_failed: false,
    head_id: 'msg_1',
    changed_since: [],
    private_unrefreshed: false,
  }) as TaskStateView;

const check = (over: Partial<ResumeCheck> = {}): ResumeCheck => ({
  run_id: 'run_1',
  thread_id: 'thr_1',
  checked_at: '2026-11-04T00:00:00.000Z',
  status: 'interrupted',
  clear: true,
  lines: [],
  may_have_run: [],
  regated: [],
  can_resume: true,
  needs_folder: false,
  ...over,
});

/** Core's answers by path. */
function core(o: { status?: string; state?: Record<string, unknown> } = {}) {
  get.mockImplementation(async (path: string) => {
    if (path.startsWith('/threads/thr_1/task-state')) return view(o.state ?? {});
    if (path === '/runs/run_1') return { run_id: 'run_1', status: o.status ?? 'succeeded' };
    if (path === '/threads/thr_1')
      return { id: 'thr_1', title: 'T', notebook_id: null, messages: [], settings: {} };
    throw new Error(`unexpected GET ${path}`);
  });
}

beforeEach(() => {
  queryClient.clear();
  get.mockReset();
  post.mockReset();
});
afterEach(cleanup);

describe('the actions under the next step', () => {
  it('offers three ways to carry on, and Resume only for a run that was cut off', async () => {
    core();
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByRole('button', { name: 'Continue on another model' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hand to…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask the agent that did this' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check before resuming' })).toBeNull();
    // SB16: one line opens the guide article on what a run records.
    fireEvent.click(screen.getByRole('button', { name: 'What a run records' }));
    expect(useUi.getState().helpOpen).toBe(true);
    expect(useUi.getState().helpArticle).toBe('run-record');
    // Nothing waiting on you either: no new words for a thread that has no handover.
    expect(screen.queryByText(/has no tools until you confirm/)).toBeNull();
  });

  it('shows the resume block when the run is interrupted, and says nothing is read until you ask', async () => {
    core({ status: 'interrupted' });
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByRole('button', { name: 'Check before resuming' })).toBeTruthy();
    expect(screen.getByText('This run was cut off and is waiting for you.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('the resume check', () => {
  it('lists what differs with what to do, and a line that blocks leaves no Resume button', async () => {
    core({ status: 'interrupted' });
    post.mockResolvedValue(
      check({
        clear: false,
        can_resume: false,
        needs_folder: true,
        lines: [
          {
            code: 'folder_gone',
            severity: 'blocks',
            text: 'The project folder is gone or cannot be read: C:/work/app.',
            todo: 'Choose the folder again in the notebook. Nothing is guessed.',
            subject: 'C:/work/app',
          },
          {
            code: 'file_changed',
            severity: 'asks',
            text: 'src/login.ts is not the file the run left. It was changed after the run.',
            todo: 'The file on disk wins. Read it again before the run builds on it.',
            subject: 'src/login.ts',
          },
        ],
      }),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check before resuming' }));
    expect(await screen.findByText(/The project folder is gone/)).toBeTruthy();
    expect(screen.getByText('Choose the folder again in the notebook. Nothing is guessed.')).toBeTruthy();
    expect(screen.getByText(/src\/login.ts is not the file the run left/)).toBeTruthy();
    expect(screen.getByText(/1 thing stops this run resuming, and 1 more is for you to read/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Resume the run/ })).toBeNull();
    expect(post).toHaveBeenCalledWith('/runs/run_1/resume-check');
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('resumes only after the check, and says "anyway" when a line asked', async () => {
    core({ status: 'interrupted' });
    post.mockImplementation(async (path: string) => {
      if (path.endsWith('/resume-check'))
        return check({
          clear: false,
          lines: [
            {
              code: 'may_have_run',
              severity: 'asks',
              text: 'Step 2 (shell) may have run before the run stopped.',
              todo: 'Check its result. It will not run again unless you ask for it.',
              subject: '2',
            },
          ],
        });
      return { run_id: 'run_1', resumed: true, check: check() };
    });
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check before resuming' }));
    expect(await screen.findByText('May have run')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume the run anyway' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/runs/run_1/resume', { acknowledged: true }));
  });

  it('says a clear check is clear', () => {
    wrap(<ResumeLines check={check()} />);
    expect(screen.getByText('Nothing differs from when the run stopped.')).toBeTruthy();
    expect(checkHeadline(check())).toBe('Nothing differs from when the run stopped.');
  });
});

describe('a critical handover that waits on you', () => {
  it('says so, and the button confirms and offers tools', async () => {
    core({
      state: { handoff: { to: 'claude-sonnet', critical: true, confirmed: false } },
    });
    post.mockResolvedValue({ thread_id: 'thr_1', waiting: null });
    wrap(<TaskPanel threadId="thr_1" />);
    expect(await screen.findByText(/Handed to claude-sonnet\./)).toBeTruthy();
    expect(screen.getByText(/has no tools until you confirm/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and offer tools' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/threads/thr_1/handover/confirm'));
  });

  it('is quiet once confirmed, and for a handover that was not critical', async () => {
    core({ state: { handoff: { to: 'claude-sonnet', critical: true, confirmed: true } } });
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByRole('button', { name: 'Continue on another model' });
    expect(screen.queryByText(/Handed to/)).toBeNull();
    cleanup();
    queryClient.clear();
    core({ state: { handoff: { to: 'claude-sonnet', critical: false, confirmed: false } } });
    wrap(<TaskPanel threadId="thr_1" />);
    await screen.findByRole('button', { name: 'Continue on another model' });
    expect(screen.queryByText(/Handed to/)).toBeNull();
  });
});

describe('Hand to Claude Code', () => {
  it('names what goes as text before anything is sent', async () => {
    core();
    post.mockResolvedValue({
      harness: 'claude_code',
      run_id: 'run_1',
      note: '2 open items and 1 decision were given as text.',
      left_out: [],
      text: 'x',
    });
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hand to…' }));
    expect(await screen.findByText('2 open items and 1 decision were given as text.')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/runs/run_1/hand-to', { harness: 'claude_code', preview: true });
    // Nothing was sent to Claude Code by looking.
    expect(post.mock.calls.some((c) => String(c[0]).includes('/turns'))).toBe(false);
    // A notebook with no project folder is told so, and cannot start.
    expect((screen.getByRole('button', { name: 'Start in Claude Code' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows what Core refuses in Core's words", async () => {
    core();
    const { ApiCallError } = await import('../src/lib/api');
    post.mockRejectedValue(
      new ApiCallError(403, {
        error: {
          code: 'handover.model_not_allowed',
          title: "That model can't take this thread's task state",
          hint: "This thread's data stays on this machine.",
          retryable: false,
          trace_id: 't',
        },
      } as never),
    );
    wrap(<TaskPanel threadId="thr_1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hand to…' }));
    expect(await screen.findByText(/That model can't take this thread's task state/)).toBeTruthy();
  });
});
