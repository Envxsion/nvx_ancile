/**
 * ------------------------------------------------------------------
 *  Title    |  CC5: the Handoffs panel, as a person meets it
 *  Ref      |  docs/api.md (Handoff packs) · handoff/HandoffDialog.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Write a handoff from the thread menu's dialog, read
 *           |  the packs a thread has with who wrote each and when,
 *           |  be told when the repository moved on (with the commits)
 *           |  before loading, load into a new thread, and see a
 *           |  private thread's pack refuse Claude Code before
 *           |  anything is sent.
 *  How      |  The real dialog over a mocked Core client.
 * ------------------------------------------------------------------
 */

import type { HandoffPackView, PackStale } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/projectFolder', () => ({
  useProjectFolder: () => ({ data: { folder: { state: 'ready', path: 'C:/work/app' } } }),
}));
const navigate = vi.fn();
vi.mock('../src/router', () => ({ router: { navigate: (a: unknown) => navigate(a) } }));

import { HandoffDialog } from '../src/handoff/HandoffDialog';
import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';

const m = api as unknown as Record<'get' | 'post' | 'del', ReturnType<typeof vi.fn>>;

const pack = (over: Partial<HandoffPackView['pack']> = {}): HandoffPackView['pack'] => ({
  id: 'hop_1',
  thread_id: 'thr_1',
  notebook_id: 'nbk_1',
  run_id: null,
  written_at: new Date().toISOString(),
  trigger: 'person',
  written_by: 'state',
  model_id: null,
  built_from: 'task_state',
  private: false,
  outside_text: false,
  repo: { head: 'a1b2c3d4e5f6', branch: 'main', dirty: false },
  body: {
    goal: 'Rename the session cookie',
    decisions: [{ what: 'Keep both names for a release', why: 'Other apps read the old one' }],
    open_questions: ['Does mobile read it?'],
    left_to_do: ['Update the login test'],
    done: [],
    avoid: [],
    next_step: 'Change the writer',
    recap: '',
    sources: [],
  },
  redacted: 0,
  closed_todos: 0,
  text_hash: 'x',
  ...over,
});
const fresh: PackStale = {
  state: 'fresh',
  commits: [],
  total: 0,
  diverged: false,
  now_head: null,
  age_hours: 0,
};

function open(listed: HandoffPackView[]) {
  m.get.mockResolvedValue({ thread_id: 'thr_1', packs: listed });
  return render(
    <QueryClientProvider client={queryClient}>
      <HandoffDialog threadId="thr_1" title="Cookie work" notebookId="nbk_1" onClose={() => {}} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
});

describe('the Handoffs panel', () => {
  it('lists the packs with who wrote each and when, and opens one to its words', async () => {
    open([{ pack: pack(), stale: fresh }]);
    const row = await screen.findByRole('listitem');
    expect(within(row).getByText(/from the thread's task state/i)).toBeTruthy();
    expect(within(row).getByText(/\d{1,2}:\d{2} (am|pm)/)).toBeTruthy();
    // The words are behind a disclosure, not on show.
    expect(screen.queryByText('Change the writer')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: /read it/i }));
    expect(screen.getByText('Rename the session cookie')).toBeTruthy();
    expect(screen.getByText(/Keep both names for a release/)).toBeTruthy();
    expect(screen.getByText('Change the writer')).toBeTruthy();
  });

  it('says nothing about the repository while it is where it was', async () => {
    open([{ pack: pack(), stale: fresh }]);
    await screen.findByRole('listitem');
    expect(screen.queryByText(/moved on/i)).toBeNull();
  });

  it('writes a handoff and shows it, saying how many lines the secret check masked', async () => {
    open([]);
    const written = { pack: pack({ redacted: 2 }), stale: fresh };
    m.post.mockImplementationOnce(async () => {
      // Core now lists it.
      m.get.mockResolvedValue({ thread_id: 'thr_1', packs: [written] });
      return written;
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Write a handoff' }));
    await waitFor(() => expect(m.post).toHaveBeenCalledWith('/threads/thr_1/handoff-packs', { how: 'auto' }));
    expect(await screen.findByText(/2 lines? had secrets masked/i)).toBeTruthy();
  });

  it('lets the person write the goal and next step themselves', async () => {
    open([]);
    m.post.mockResolvedValueOnce({ pack: pack({ written_by: 'person' }), stale: fresh });
    fireEvent.click(await screen.findByRole('button', { name: /write it myself/i }));
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'Ship on Tuesday' } });
    fireEvent.change(screen.getByLabelText('Next step'), { target: { value: 'Ask Priya' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save this handoff' }));
    await waitFor(() =>
      expect(m.post).toHaveBeenCalledWith('/threads/thr_1/handoff-packs', {
        how: 'person',
        fields: { goal: 'Ship on Tuesday', next_step: 'Ask Priya' },
      }),
    );
  });

  it('starts a new thread from a pack and goes there', async () => {
    open([{ pack: pack(), stale: fresh }]);
    m.post.mockResolvedValueOnce({
      pack_id: 'hop_1',
      target: 'thread',
      thread_id: 'thr_new',
      notebook_id: 'nbk_1',
      stale: fresh,
    });
    fireEvent.click(await screen.findByRole('button', { name: /new thread from this/i }));
    await waitFor(() =>
      expect(m.post).toHaveBeenCalledWith('/handoff-packs/hop_1/load', { target: 'thread' }),
    );
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_new' } }),
    );
  });

  it('shows the commits that came since and loads only after the person says so', async () => {
    const moved: PackStale = {
      state: 'moved_on',
      commits: [
        { sha: 'f00dfeed1234', subject: 'Fix the cookie reader' },
        { sha: 'bad0c0de5678', subject: 'Add the cookie writer' },
      ],
      total: 2,
      diverged: false,
      now_head: 'f00dfeed1234',
      age_hours: 30,
    };
    open([{ pack: pack(), stale: moved }]);
    // The warning is on the row before anything is loaded.
    expect(await screen.findByText(/repository has moved on: 2 commits/i)).toBeTruthy();
    m.post
      .mockRejectedValueOnce(
        new ApiCallError(409, {
          error: {
            code: 'handoff.repo_moved',
            title: 'The repository has moved on since this handoff was written',
            hint: 'Read them.',
            context: { commits: moved.commits, total: 2, diverged: false },
          },
        } as never),
      )
      .mockResolvedValueOnce({
        pack_id: 'hop_1',
        target: 'thread',
        thread_id: 'thr_new',
        notebook_id: 'nbk_1',
        stale: moved,
      });
    fireEvent.click(screen.getByRole('button', { name: /new thread from this/i }));
    expect(await screen.findByText('Fix the cookie reader')).toBeTruthy();
    expect(screen.getByText('Add the cookie writer')).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Load it anyway' }));
    await waitFor(() =>
      expect(m.post).toHaveBeenLastCalledWith('/handoff-packs/hop_1/load', {
        target: 'thread',
        acknowledge_stale: true,
      }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalled());
  });

  it('does not offer Claude Code for a thread that keeps its data on this computer', async () => {
    open([{ pack: pack({ private: true }), stale: fresh }]);
    const row = await screen.findByRole('listitem');
    const cc = within(row).getByRole('button', { name: /use in claude code/i });
    expect(cc.hasAttribute('disabled') || cc.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(within(row).getByText(/stays on this computer/i)).toBeTruthy();
    fireEvent.click(cc);
    expect(m.post).not.toHaveBeenCalled();
  });

  it('removes a pack', async () => {
    open([{ pack: pack(), stale: fresh }]);
    m.del.mockResolvedValueOnce(undefined);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(m.del).toHaveBeenCalledWith('/handoff-packs/hop_1'));
  });

  it('says plainly that the packs did not load, never "none yet"', async () => {
    m.get.mockRejectedValue(new Error('down'));
    render(
      <QueryClientProvider client={queryClient}>
        <HandoffDialog threadId="thr_1" title="Cookie work" notebookId={null} onClose={() => {}} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/could not be loaded/i)).toBeTruthy();
    expect(screen.queryByText(/no handoffs yet/i)).toBeNull();
  });
});
