/**
 * CS1 in the Cockpit: the Stored in line says where a thread is kept, names each engine file with its
 * path, offers the clean-up only when there is something to clean, asks first, never ticks what is
 * yours from the terminal, and says plainly what happened or why nothing did.
 */
import type { StoredIn as StoredInData } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() }));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: net };
});

import { ApiCallError } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { BACKUPS_ENGINE_NOTE } from '../src/lib/storage';
import { useNotify } from '../src/state/notify';
import { cleanedWords, cleanPlan, KEEP_WORDS, StoredIn } from '../src/threadinfo/StoredIn';

const copy = (n: number, over: Partial<StoredInData['engines'][0]['copies'][0]> = {}) => ({
  engine: 'claude_code' as const,
  session_id: `0000000${n}-aaaa-bbbb-cccc-000000000000`,
  path: `/home/me/.claude/projects/p/0000000${n}.jsonl`,
  exists: true,
  bytes: 2048,
  cwd: '/work',
  made_here: true,
  keep: null,
  ...over,
});
const stored = (copies: ReturnType<typeof copy>[], over: Partial<StoredInData> = {}): StoredInData => ({
  ancile: { folder: '/data/ancile' },
  engines: copies.length
    ? [{ engine: 'claude_code', folder: '/home/me/.claude', always_saves: true, copies }]
    : [],
  model_mode_only: false,
  private_flag: false,
  ...over,
});

const show = (d: StoredInData) => {
  net.get.mockResolvedValue(d);
  return render(
    <QueryClientProvider client={queryClient}>
      <StoredIn threadId="thr_1" />
    </QueryClientProvider>,
  );
};
const last = () => useNotify.getState().history[0];

beforeEach(() => {
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  for (const f of Object.values(net)) f.mockReset();
});

describe('the Stored in line', () => {
  it('always names Ancile’s folder, and says API, RunPod and local models leave nothing elsewhere', async () => {
    show(stored([]));
    expect(await screen.findByText('/data/ancile')).toBeInTheDocument();
    expect(screen.getByText(/leave nothing outside NVX Ancile/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clean up/ })).toBeNull();
  });
  it('says Claude Code answered as a model and saved no session', async () => {
    show(stored([], { model_mode_only: true }));
    expect(await screen.findByText(/answered here as a model and saved no session/)).toBeInTheDocument();
  });
  it('names the engine folder and each session file with its size and who made it', async () => {
    show(stored([copy(1)]));
    expect(await screen.findByText('/home/me/.claude')).toBeInTheDocument();
    expect(screen.getByText('/home/me/.claude/projects/p/00000001.jsonl')).toBeInTheDocument();
    expect(screen.getByText(/2 KB. Made by NVX Ancile for this thread/)).toBeInTheDocument();
    expect(screen.getByText(/always saves a session when it works in a folder/)).toBeInTheDocument();
  });
  it('says a file that is gone is not on this computer, and offers no clean-up for it', async () => {
    show(stored([copy(1, { exists: false, path: null, bytes: null })]));
    expect(await screen.findByText(/The file is not on this computer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clean up/ })).toBeNull();
  });
  it('flags a private notebook whose engine copy sits outside Ancile', async () => {
    show(stored([copy(1)], { private_flag: true }));
    expect(await screen.findByRole('note')).toHaveTextContent('private, but Claude Code keeps its own copy');
  });
  it('says why a read failed and tries again on request', { timeout: 15000 }, async () => {
    net.get.mockRejectedValue(new Error('offline'));
    render(
      <QueryClientProvider client={queryClient}>
        <StoredIn threadId="thr_1" />
      </QueryClientProvider>,
    );
    const retry = await screen.findByRole('button', { name: /Try again/ }, { timeout: 9000 });
    net.get.mockResolvedValue(stored([]));
    fireEvent.click(retry);
    expect(await screen.findByText('/data/ancile')).toBeInTheDocument();
  });
});

describe('Clean up the engine’s copy', () => {
  it('asks first, names the files that go, and deletes nothing until you say so', async () => {
    show(stored([copy(1), copy(2, { made_here: false, keep: 'yours' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    expect(await screen.findByText('Delete 1 file in Claude Code’s folder?')).toBeInTheDocument();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('/home/me/.claude/projects/p/00000001.jsonl')).toBeInTheDocument();
    expect(screen.getByText(/It cannot be undone/)).toBeInTheDocument();
    expect(net.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(net.post).not.toHaveBeenCalled();
  });
  it('leaves a terminal session out unless it is ticked, and says it is left', async () => {
    show(stored([copy(1), copy(2, { made_here: false, keep: 'yours' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    const tick = await screen.findByRole('checkbox', {
      name: /Also delete 1 session you started in your terminal/,
    });
    expect(tick).not.toBeChecked();
    expect(
      within(screen.getByRole('dialog')).getByText(new RegExp(KEEP_WORDS.yours.slice(0, 30))),
    ).toBeInTheDocument();
    net.post.mockResolvedValue({
      deleted: ['0000001'],
      kept: [{ session_id: 's2', keep: 'yours' }],
      fresh_next: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete the engine’s copy' }));
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/threads/thr_1/stored-in/clean', {
        confirm: true,
        include_yours: false,
      }),
    );
    await waitFor(() => expect(last()?.title).toBe('Deleted 1 copy in the engine’s folder'));
    expect(last()?.body).toContain('starts a new session');
    expect(last()?.body).toContain('The thread itself is untouched');
  });
  it('sends include_yours only after the tick', async () => {
    show(stored([copy(1), copy(2, { made_here: false, keep: 'yours' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Also delete 1 session/ }));
    expect(screen.getByText('Delete 2 files in Claude Code’s folder?')).toBeInTheDocument();
    net.post.mockResolvedValue({ deleted: ['a', 'b'], kept: [], fresh_next: false });
    fireEvent.click(screen.getByRole('button', { name: 'Delete the engine’s copy' }));
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/threads/thr_1/stored-in/clean', {
        confirm: true,
        include_yours: true,
      }),
    );
  });
  it('the tick does not carry over to the next time the question is asked', async () => {
    show(stored([copy(1), copy(2, { made_here: false, keep: 'yours' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Also delete 1 session/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clean up the engine’s copy' }));
    expect(await screen.findByRole('checkbox', { name: /Also delete 1 session/ })).not.toBeChecked();
  });
  it('offers nothing to delete when everything is excluded or answering, and sends nothing', async () => {
    show(stored([copy(1, { keep: 'excluded' }), copy(2, { keep: 'busy' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    expect(await screen.findByText('Nothing here would be deleted')).toBeInTheDocument();
    expect(
      within(screen.getByRole('dialog')).getByText(new RegExp(KEEP_WORDS.excluded.slice(0, 25))),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(net.post).not.toHaveBeenCalled();
  });
  it('says the session is answering now when Core refuses, and that nothing was deleted', async () => {
    show(stored([copy(1)]));
    net.post.mockRejectedValue(
      new ApiCallError(409, {
        error: {
          code: 'stored_in.busy',
          title: 'This thread’s Claude Code session is answering now',
          hint: 'Try again when it finishes. Nothing was deleted.',
          retryable: true,
          trace_id: 't',
          attempts: [],
          context: {},
        },
      } as never),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the engine’s copy' }));
    await waitFor(() => expect(last()?.level).toBe('error'));
    expect(last()?.title).toContain('answering now');
    expect(last()?.body).toContain('Nothing was deleted');
  });
  it('names the files that could not be deleted', async () => {
    show(stored([copy(1)]));
    net.post.mockRejectedValue(
      new ApiCallError(500, {
        error: {
          code: 'stored_in.failed',
          title: 'Some of the engine’s files could not be deleted',
          hint: 'Close Claude Code if it has them open.',
          detail: '/home/me/.claude/projects/p/00000001.jsonl',
          retryable: true,
          trace_id: 't',
          attempts: [],
          context: {},
        },
      } as never),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the engine’s copy' }));
    await waitFor(() => expect(last()?.body).toContain('00000001.jsonl'));
  });
  it('says a plain line when Core was not reached', async () => {
    show(stored([copy(1)]));
    net.post.mockRejectedValue(new Error('offline'));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up the engine’s copy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the engine’s copy' }));
    await waitFor(() => expect(last()?.body).toContain('Nothing was deleted'));
  });
});

describe('the words', () => {
  it('plans what goes and what stays', () => {
    const a = copy(1);
    const b = copy(2, { keep: 'yours' });
    const c = copy(3, { exists: false });
    expect(cleanPlan([a, b, c], false)).toMatchObject({ goes: [a], stays: [b], yours: [b] });
    expect(cleanPlan([a, b, c], true).goes).toEqual([a, b]);
  });
  it('says nothing was deleted when nothing was', () => {
    expect(cleanedWords({ deleted: [], kept: [], fresh_next: false }).title).toBe('Nothing was deleted');
    expect(cleanedWords({ deleted: ['a', 'b'], kept: [], fresh_next: false }).title).toBe(
      'Deleted 2 copies in the engine’s folder',
    );
  });
  it('Backups says engine folders are not part of its backups', () => {
    expect(BACKUPS_ENGINE_NOTE).toMatch(/not part of these backups/);
  });
});
