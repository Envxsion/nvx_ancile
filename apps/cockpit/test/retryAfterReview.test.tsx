/**
 * ------------------------------------------------------------------
 *  Title    |  Retry after review shows the resume check
 *  Ref      |  spec SB16 (item 1, HO2d)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The thread's notice asks Core to retry without the
 *           |  acknowledgement first, shows the lines when Core holds
 *           |  the run, and sends the acknowledgement only on the
 *           |  second press. A line that blocks leaves "Check again".
 * ------------------------------------------------------------------
 */

import type { ResumeCheck } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { RunAttentionNotice } from '../src/thread/RunAttentionNotice';

const post = (api as unknown as { post: ReturnType<typeof vi.fn> }).post;
afterEach(() => {
  cleanup();
  post.mockReset();
});

const check = (over: Partial<ResumeCheck>): ResumeCheck => ({
  run_id: 'run_1',
  thread_id: 'thr_1',
  checked_at: '2026-11-04T00:00:00Z',
  status: 'interrupted',
  clear: false,
  lines: [],
  may_have_run: [],
  regated: [],
  can_resume: true,
  needs_folder: false,
  ...over,
});
const attention = { state: 'interrupted', run_id: 'run_1', effects: [], effects_total: 0 } as never;
const wrap = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <RunAttentionNotice attention={attention} />
    </QueryClientProvider>,
  );

describe('Retry after review (HO2d)', () => {
  it('shows the lines that ask, and sends the acknowledgement only on the second press', async () => {
    post
      .mockResolvedValueOnce({
        resumed: false,
        check: check({
          lines: [
            {
              code: 'file_changed',
              severity: 'asks',
              text: 'a.ts changed.',
              todo: 'Read it again.',
              subject: 'a.ts',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({ resumed: true, check: check({}) });
    wrap();
    fireEvent.click(screen.getByRole('button', { name: 'Retry after review' }));
    await screen.findByText('a.ts changed.');
    expect(post).toHaveBeenLastCalledWith('/runs/run_1/retry-after-review', { acknowledged: false });
    fireEvent.click(screen.getByRole('button', { name: 'Retry anyway' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith('/runs/run_1/retry-after-review', { acknowledged: true });
    await waitFor(() => expect(screen.queryByText('a.ts changed.')).toBeNull());
  });

  it('offers only Check again while a line blocks', async () => {
    post.mockResolvedValue({
      resumed: false,
      check: check({
        can_resume: false,
        lines: [
          {
            code: 'approval_open',
            severity: 'blocks',
            text: 'An approval is still open.',
            todo: 'Answer it first.',
            subject: null,
          },
        ],
      }),
    });
    wrap();
    fireEvent.click(screen.getByRole('button', { name: 'Retry after review' }));
    await screen.findByText('An approval is still open.');
    expect(screen.queryByRole('button', { name: 'Retry anyway' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith('/runs/run_1/retry-after-review', { acknowledged: false });
  });
});
