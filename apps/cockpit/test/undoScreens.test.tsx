/**
 * ------------------------------------------------------------------
 *  Title    |  The two undo screens
 *  Ref      |  spec SB16 (item 2)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  "Undo this file" beside a changed file and "Rewind
 *           |  files to here" on a checkpoint both ask first, name
 *           |  the files, call their route only after the yes, and
 *           |  make the Task tab stale (Core records reverted).
 * ------------------------------------------------------------------
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { previewRewind, rewindFilesTo } from '../src/lib/rewind';
import { LabChanges } from '../src/thread/LabChanges';
import { rewindCopy } from '../src/thread/rewindCopy';

const get = (api as unknown as { get: ReturnType<typeof vi.fn> }).get;
const post = (api as unknown as { post: ReturnType<typeof vi.fn> }).post;
afterEach(() => {
  cleanup();
  queryClient.clear();
  get.mockReset();
  post.mockReset();
});

describe('Undo this file (lab)', () => {
  it('names the file, calls undo-file only after the yes, and makes the Task tab stale', async () => {
    get.mockResolvedValue({
      undo: true,
      items: [
        { file: 'src/a.ts', additions: 3, deletions: 1, status: 'modified', patch: '' },
        { file: 'src/new.ts', additions: 5, deletions: 0, status: 'added', patch: '' },
      ],
    });
    post.mockResolvedValue({ run_id: 'run_1', path: 'src/new.ts', result: 'removed' });
    const stale = vi.spyOn(queryClient, 'invalidateQueries');
    render(
      <QueryClientProvider client={queryClient}>
        <LabChanges runId="run_1" undone={false} threadId="thr_1" />
      </QueryClientProvider>,
    );
    const buttons = await screen.findAllByRole('button', { name: /^Undo this file:/ });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1] as HTMLElement);
    // It asks first, naming the file and what becomes of it.
    await screen.findByText('Put src/new.ts back?');
    expect(screen.getByText(/The lab added this file, so it is removed/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Put file back' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/runs/run_1/undo-file', { path: 'src/new.ts' }));
    await waitFor(() =>
      expect(stale).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['task-state', 'thr_1'] })),
    );
  });

  it('does nothing when the person keeps the file', async () => {
    get.mockResolvedValue({
      undo: true,
      items: [{ file: 'src/a.ts', additions: 1, deletions: 1, status: 'modified', patch: '' }],
    });
    render(
      <QueryClientProvider client={queryClient}>
        <LabChanges runId="run_1" undone={false} threadId="thr_1" />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Undo this file:/ }));
    await screen.findByText('Put src/a.ts back?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Rewind files to here (Claude Code)', () => {
  it('lists the files with a dry run first, then rewinds, and the Task tab goes stale', async () => {
    post.mockResolvedValueOnce({ message_id: 'msg_1', preview: true, files: ['/app/a.ts', '/app/b.ts'] });
    expect(await previewRewind('thr_1', 'msg_1')).toEqual(['/app/a.ts', '/app/b.ts']);
    expect(post).toHaveBeenLastCalledWith('/claude-code/threads/thr_1/rewind-files', {
      message_id: 'msg_1',
      preview: true,
    });
    const stale = vi.spyOn(queryClient, 'invalidateQueries');
    post.mockResolvedValueOnce({ message_id: 'msg_1', preview: false, files: ['/app/a.ts', '/app/b.ts'] });
    expect(await rewindFilesTo('thr_1', 'msg_1')).toBe(true);
    expect(post).toHaveBeenLastCalledWith('/claude-code/threads/thr_1/rewind-files', {
      message_id: 'msg_1',
      preview: false,
    });
    expect(stale).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['task-state', 'thr_1'] }));
  });

  it('names the files in the question, and counts the ones past the first eight', () => {
    const files = Array.from({ length: 10 }, (_, i) => `/app/f${i}.ts`);
    const copy = rewindCopy(files);
    expect(copy.title).toBe('Put 10 files back to this prompt?');
    const { container } = render(<>{copy.body}</>);
    expect(container.textContent).toContain('/app/f0.ts');
    expect(container.textContent).toContain('and 2 more');
    expect(container.textContent).not.toContain('/app/f9.ts');
    expect(copy.action).toBe('Rewind files');
  });
});
