/**
 * CX1b + HI1: deleting a source or a notebook is Undo first. It is gone from every list at once and Core holds it
 * in Recently deleted straight away, so a reload or a restart inside the window changes nothing. A ten-second
 * Undo restores it from there, and Restore still finds it after. A notebook with a run going is never deleted.
 */
import type { NotebookLiveRuns } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api, OfflineError } from '../src/lib/api';
import { keys, useNotebooks, useSources } from '../src/lib/data';
import { useHeldDeletes } from '../src/lib/heldDeletes';
import {
  deleteNotebookWithUndo,
  deleteSourceWithUndo,
  liveRunsIn,
  startNotebookDelete,
  stopRuns,
} from '../src/lib/notebookDelete';
import { queryClient } from '../src/lib/query';
import { restoreQuietly } from '../src/lib/trash';
import type { NotebookView, SourceView } from '../src/lib/types';
import { DELETE_UNDO_MS, isHeld, resetHeldDeletes, undoDelete } from '../src/lib/undoDelete';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post' | 'del', ReturnType<typeof vi.fn>>;

const source = (id: string, title = id): SourceView =>
  ({ id, title, status: 'ready', notebookId: 'nbk_1' }) as unknown as SourceView;
const notebook = (id: string, title = id): NotebookView => ({ id, title }) as unknown as NotebookView;

function Sources() {
  const q = useSources('nbk_1');
  return (
    <ul>
      {(q.data ?? []).map((s) => (
        <li key={s.id}>{s.title}</li>
      ))}
    </ul>
  );
}
function Notebooks() {
  const q = useNotebooks();
  return (
    <ul>
      {(q.data ?? []).map((n) => (
        <li key={n.id}>{n.title}</li>
      ))}
    </ul>
  );
}
const shown = () => screen.queryAllByRole('listitem').map((li) => li.textContent);
const ui = (child: React.ReactNode) => (
  <QueryClientProvider client={queryClient}>{child}</QueryClientProvider>
);
const lastToast = () => useNotify.getState().toasts.at(-1);
const undoNow = async () => {
  await act(async () => {
    lastToast()?.undo?.();
    await vi.advanceTimersByTimeAsync(0);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  resetHeldDeletes();
  useNotify.setState({ toasts: [], history: [] });
  for (const f of Object.values(mocked)) f.mockReset();
  // Lists keep what the test put in them; nothing is read from Core.
  mocked.get.mockImplementation(() => new Promise(() => undefined));
  mocked.del.mockResolvedValue(undefined);
  queryClient.setQueryData(keys.sources('nbk_1'), [source('src_a', 'Alpha'), source('src_b', 'Beta')]);
  queryClient.setQueryData(keys.notebooks, [notebook('nbk_1', 'Pumps'), notebook('nbk_2', 'Gauges')]);
});
afterEach(() => {
  cleanup();
  resetHeldDeletes();
  vi.useRealTimers();
  queryClient.clear();
});

describe('a source', () => {
  it('is gone at once, Core has it in Recently deleted straight away, and an Undo toast stays', async () => {
    render(ui(<Sources />));
    expect(shown()).toEqual(['Alpha', 'Beta']);
    act(() => deleteSourceWithUndo(source('src_a', 'Alpha')));
    expect(shown()).toEqual(['Beta']);
    await vi.advanceTimersByTimeAsync(0);
    // HI1: the delete is done by Core now, not when the window ends.
    expect(mocked.del).toHaveBeenCalledWith('/sources/src_a');
    expect(lastToast()).toMatchObject({ title: 'Deleted Alpha', ttlMs: DELETE_UNDO_MS });
    expect(typeof lastToast()?.undo).toBe('function');
  });

  it('Undo restores it from Recently deleted', async () => {
    mocked.post.mockResolvedValue({});
    render(ui(<Sources />));
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    await vi.advanceTimersByTimeAsync(0);
    await undoNow();
    expect(mocked.post).toHaveBeenCalledWith('/trash/source/src_a/restore');
    expect(isHeld('source', 'src_a')).toBe(false);
    expect(useNotify.getState().toasts.some((t) => t.undo)).toBe(false);
  });

  it('a restore that fails says where to find it', async () => {
    mocked.post.mockRejectedValue(new Error('away'));
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    await vi.advanceTimersByTimeAsync(0);
    await undoNow();
    expect(useNotify.getState().history.some((n) => n.title === 'Alpha was not brought back')).toBe(true);
  });

  it('after the window the toast goes and the source stays deleted, still restorable from Recently deleted', async () => {
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS + 1);
    expect(mocked.del).toHaveBeenCalledTimes(1);
    expect(useHeldDeletes.getState().held.source).toEqual([]);
    expect(useNotify.getState().toasts.some((t) => t.undo)).toBe(false);
    // Restore after the window is the same call Recently deleted makes.
    mocked.post.mockResolvedValue({});
    expect(await restoreQuietly({ kind: 'source', id: 'src_a' })).toBe(true);
    expect(mocked.post).toHaveBeenCalledWith('/trash/source/src_a/restore');
  });

  it('a second press while it is held does nothing new', async () => {
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.del).toHaveBeenCalledTimes(1);
    expect(useNotify.getState().toasts.filter((t) => t.title === 'Deleted Alpha')).toHaveLength(1);
  });

  it('Core away: the delete could not run, so the source is back, not half-deleted', async () => {
    mocked.del.mockRejectedValue(new OfflineError(new Error('down')));
    render(ui(<Sources />));
    act(() => deleteSourceWithUndo(source('src_a', 'Alpha')));
    await vi.advanceTimersByTimeAsync(0);
    expect(isHeld('source', 'src_a')).toBe(false);
    queryClient.setQueryData(keys.sources('nbk_1'), [source('src_a', 'Alpha'), source('src_b', 'Beta')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual(['Alpha', 'Beta']);
    expect(useNotify.getState().history.some((n) => n.title === 'Alpha was not deleted')).toBe(true);
  });

  it('a window closed or reloaded inside the window changes nothing: Core already has the delete', async () => {
    deleteSourceWithUndo(source('src_a', 'Alpha'));
    await vi.advanceTimersByTimeAsync(0);
    // What a reload does to this window: its timers and its holds are gone. Core still has the delete.
    resetHeldDeletes();
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS * 2);
    expect(mocked.del).toHaveBeenCalledTimes(1);
  });
});

describe('a notebook', () => {
  it('is gone at once, Core deletes it now, and Undo restores it from Recently deleted', async () => {
    mocked.post.mockResolvedValue({});
    render(ui(<Notebooks />));
    act(() => deleteNotebookWithUndo({ id: 'nbk_1', title: 'Pumps' }));
    expect(shown()).toEqual(['Gauges']);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.del).toHaveBeenCalledWith('/notebooks/nbk_1');
    expect(lastToast()?.body).toMatch(/Recently deleted for 30 days/);
    await act(async () => {
      await undoDelete('notebook', 'nbk_1');
    });
    expect(mocked.post).toHaveBeenCalledWith('/trash/notebook/nbk_1/restore');
  });

  it('runs the plain delete and the one with its contents when asked, both at once', async () => {
    deleteNotebookWithUndo({ id: 'nbk_1', title: 'Pumps' });
    deleteNotebookWithUndo({ id: 'nbk_2', title: 'Gauges' }, { everything: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.del).toHaveBeenCalledWith('/notebooks/nbk_1');
    expect(mocked.del).toHaveBeenCalledWith('/notebooks/nbk_2?contents=delete');
  });

  it('Core away: it stays, with nothing deleted', async () => {
    mocked.del.mockRejectedValue(new OfflineError(new Error('down')));
    render(ui(<Notebooks />));
    deleteNotebookWithUndo({ id: 'nbk_1', title: 'Pumps' });
    await vi.advanceTimersByTimeAsync(0);
    expect(useHeldDeletes.getState().held.notebook).toEqual([]);
    expect(shown()).toEqual(['Pumps', 'Gauges']);
  });

  it('Undo can take you back where you were', async () => {
    mocked.post.mockResolvedValue({});
    const onUndone = vi.fn();
    deleteNotebookWithUndo({ id: 'nbk_1', title: 'Pumps' }, { onUndone });
    await vi.advanceTimersByTimeAsync(0);
    await undoNow();
    expect(onUndone).toHaveBeenCalledTimes(1);
  });
});

describe('a notebook with a run going', () => {
  const running: NotebookLiveRuns['items'] = [
    { run_id: 'run_1', thread_id: 'thr_1', title: 'Pump curves' },
    { run_id: 'run_2', thread_id: 'thr_2', title: 'Seal wear' },
  ];

  it('is not deleted or even held: it says which threads are answering', async () => {
    mocked.get.mockResolvedValue({ items: running });
    const blocked = vi.fn();
    const went = await startNotebookDelete({ id: 'nbk_1', title: 'Pumps' }, { blocked });
    expect(went).toBe('blocked');
    expect(blocked).toHaveBeenCalledWith(running);
    expect(mocked.get).toHaveBeenCalledWith('/notebooks/nbk_1/live-runs');
    expect(useHeldDeletes.getState().held.notebook).toEqual([]);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS * 2);
    expect(mocked.del).not.toHaveBeenCalled();
  });

  it('offers to stop the runs first, one cancel each', async () => {
    mocked.post.mockResolvedValue({});
    expect(await stopRuns(running)).toBe(true);
    expect(mocked.post.mock.calls.map((c) => c[0])).toEqual(['/runs/run_1/cancel', '/runs/run_2/cancel']);
  });

  it('with none going it is held at once', async () => {
    mocked.get.mockResolvedValue({ items: [] });
    const went = await startNotebookDelete({ id: 'nbk_1', title: 'Pumps' }, { blocked: vi.fn() });
    expect(went).toBe('held');
    expect(useHeldDeletes.getState().held.notebook).toEqual(['nbk_1']);
  });

  it('a Core that cannot say is left to refuse the delete itself', async () => {
    mocked.get.mockRejectedValue(new Error('no route'));
    expect(await liveRunsIn('nbk_1')).toEqual([]);
  });
});
