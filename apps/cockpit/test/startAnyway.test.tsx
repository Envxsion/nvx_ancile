/**
 * ------------------------------------------------------------------
 *  Title    |  Start anyway on the composer's error row
 *  Ref      |  docs/errors.md (guard.memory_critical) · 0.2.0 row QF14 item 1
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The row appears only for guard.memory_critical; one click
 *           |  allows then sends exactly once; a second refusal shows the
 *           |  row again with no loop.
 * ------------------------------------------------------------------
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/run')>();
  return { ...real, attachRun: vi.fn() };
});

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { sendMessage } from '../src/lib/turns';
import { StartAnywayNotice } from '../src/thread/StartAnywayNotice';
import { useStartAnywayStore } from '../src/thread/start-anyway-store';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;

const refusal = (code: string) =>
  new ApiCallError(409, {
    error: { code, title: 't', hint: 'h', retryable: false, trace_id: 't', attempts: [] },
  } as never);

const turnPosts = () => mocked.post.mock.calls.filter((c) => String(c[0]).endsWith('/turns'));
const send = () => sendMessage({ threadId: 'thr_1', parentId: null, text: 'hello', model: 'x/y' });

beforeEach(() => {
  mocked.get.mockReset();
  mocked.post.mockReset();
  useStartAnywayStore.setState({ byThread: {} });
  queryClient.clear();
});
afterEach(() => cleanup());

describe('Start anyway', () => {
  it('shows only for guard.memory_critical', async () => {
    mocked.post.mockRejectedValueOnce(refusal('model.unavailable'));
    expect(await send()).toBe(false);
    expect(useStartAnywayStore.getState().byThread.thr_1).toBeUndefined();
    mocked.post.mockRejectedValueOnce(refusal('guard.memory_critical'));
    expect(await send()).toBe(false);
    expect(useStartAnywayStore.getState().byThread.thr_1).toBeDefined();
  });

  it('one click allows, then sends the message exactly once', async () => {
    mocked.post.mockRejectedValueOnce(refusal('guard.memory_critical'));
    await send();
    mocked.post.mockImplementation(async (path: string) =>
      path === '/guard/start-anyway'
        ? { until: 'x' }
        : { run_id: 'r1', user_message_id: 'u1', assistant_message_id: 'a1' },
    );
    render(<StartAnywayNotice threadId="thr_1" />);
    expect(turnPosts()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(turnPosts()).toHaveLength(2));
    expect(mocked.post.mock.calls.filter((c) => c[0] === '/guard/start-anyway')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await new Promise((r) => setTimeout(r, 30));
    expect(turnPosts()).toHaveLength(2);
  });

  it('a second refusal shows the row again and does not loop', async () => {
    mocked.post.mockRejectedValueOnce(refusal('guard.memory_critical'));
    await send();
    mocked.post.mockImplementation(async (path: string) => {
      if (path === '/guard/start-anyway') return { until: 'x' };
      throw refusal('guard.memory_critical');
    });
    render(<StartAnywayNotice threadId="thr_1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(turnPosts()).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start anyway' })).toBeTruthy());
    await new Promise((r) => setTimeout(r, 30));
    expect(turnPosts()).toHaveLength(2);
  });
});
