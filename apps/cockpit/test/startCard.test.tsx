/**
 * ------------------------------------------------------------------
 *  Title    |  The start card
 *  Ref      |  design note: calm chrome · apps/cockpit/src/help/StartCard.tsx
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  One card on Home that shows the next step or two, ticks
 *           |  a step off when it is done, and goes for good when the
 *           |  list is done or the card is hidden; hiding is undoable,
 *           |  and Settings and the guide bring it back.
 *  How      |  The real card over the help store, with threads and
 *           |  notebooks stood in. Each case fails if its rule goes:
 *           |  how many steps show, the tick that stays a moment, no
 *           |  tick for a workspace that is only now loading, the
 *           |  Undo, the one celebration.
 * ------------------------------------------------------------------
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hold = vi.hoisted(() => ({
  threads: [] as { id: string; branches: number; notebookId: string | null }[],
  notebooks: [] as { id: string; sources: number; archived: boolean }[],
  pending: false,
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return { ...real, useNavigate: () => vi.fn() };
});
vi.mock('../src/lib/data', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/data')>();
  return {
    ...real,
    useThreads: () => ({ data: hold.threads, isPending: hold.pending }),
    useNotebooks: () => ({ data: hold.notebooks, isPending: hold.pending }),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: { get: vi.fn(), post: vi.fn(), put: vi.fn(async () => ({})), patch: vi.fn(), del: vi.fn() },
  };
});

import { StartCard, StartCardControl, StartCelebration, StartList, TICK_MS } from '../src/help/StartCard';
import { STEPS } from '../src/help/steps';
import { cancelHelp, useHelp } from '../src/help/store';
import { useNotify } from '../src/state/notify';

const reset = (checklist: Record<string, boolean> = {}) => {
  cancelHelp();
  useHelp.setState({ checklist, tour: null });
};
const doneAll = Object.fromEntries(STEPS.map((s) => [s.id, true]));
const firstFour = Object.fromEntries(STEPS.slice(0, 4).map((s) => [s.id, true]));

beforeEach(() => {
  hold.threads = [];
  hold.notebooks = [];
  hold.pending = false;
  useNotify.setState({ toasts: [], history: [] });
  reset();
});
afterEach(() => {
  cancelHelp();
  vi.useRealTimers();
});

describe('the card on a first run', () => {
  it('shows the next step with its reason and the one after without, and how far along you are', () => {
    render(<StartCard />);
    const card = screen.getByRole('region', { name: 'Getting started' });
    expect(within(card).getByText('0 of 8')).toBeInTheDocument();
    const rows = within(card).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText(STEPS[0]?.label ?? '')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText(STEPS[0]?.why ?? '')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText(STEPS[1]?.label ?? '')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText(STEPS[1]?.why ?? '')).toBeNull();
  });

  it('has one button for each step it shows, and one to hide the card', () => {
    render(<StartCard />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Hide card',
      'Show me',
      'Show me',
    ]);
  });
});

describe('half way through', () => {
  it('shows the next two that are not done, not the first of the list', () => {
    reset(firstFour);
    render(<StartCard />);
    expect(screen.getByText('4 of 8')).toBeInTheDocument();
    expect(screen.getByText(STEPS[4]?.label ?? '')).toBeInTheDocument();
    expect(screen.getByText(STEPS[5]?.label ?? '')).toBeInTheDocument();
    expect(screen.queryByText(STEPS[0]?.label ?? '')).toBeNull();
    expect(screen.queryByText(STEPS[6]?.label ?? '')).toBeNull();
  });

  it('counts what the workspace already proves, so an old workspace is not asked to start again', () => {
    hold.threads = [{ id: 't', branches: 2, notebookId: null }];
    hold.notebooks = [{ id: 'n', sources: 3, archived: false }];
    render(<StartCard />);
    expect(screen.getByText('4 of 8')).toBeInTheDocument();
  });
});

describe('going for good', () => {
  it('draws nothing once every step is done', () => {
    reset(doneAll);
    const { container } = render(<StartCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('draws nothing once it is hidden, and keeps the progress', () => {
    reset({ ...firstFour, dismissed: true });
    const { container } = render(<StartCard />);
    expect(container).toBeEmptyDOMElement();
    expect(useHelp.getState().checklist['first-thread']).toBe(true);
  });

  it('hides on one press, says how to bring it back, and the notice undoes it', () => {
    render(<StartCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide card' }));
    expect(useHelp.getState().checklist.dismissed).toBe(true);
    expect(screen.queryByRole('region', { name: 'Getting started' })).toBeNull();
    const toast = useNotify.getState().toasts.at(-1);
    expect(toast?.title).toBe('Start card hidden');
    expect(toast?.body).toContain('guide');
    expect(toast?.body).toContain('Settings');
    expect(toast?.ttlMs).toBe(10_000);
    act(() => toast?.undo?.());
    expect(useHelp.getState().checklist.dismissed).toBe(false);
  });
});

describe('ticking itself off', () => {
  it('keeps a step that has just been done, ticked, for a moment, then gives its place to the next', () => {
    vi.useFakeTimers();
    render(<StartCard />);
    const label = STEPS[0]?.label ?? '';
    expect(screen.getByText(label).closest('li')).not.toHaveAttribute('data-done');
    act(() => useHelp.getState().done('first-thread'));
    // Still there, now ticked; the two unfinished steps are the next two.
    expect(screen.getByText(label).closest('li')).toHaveAttribute('data-done');
    expect(screen.getByText('1 of 8')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    act(() => {
      vi.advanceTimersByTime(TICK_MS + 50);
    });
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('does not tick a step the workspace only now proves, while it is still being read', () => {
    vi.useFakeTimers();
    hold.pending = true;
    const { rerender } = render(<StartCard />);
    hold.threads = [{ id: 't', branches: 1, notebookId: null }];
    hold.pending = false;
    rerender(<StartCard />);
    // "Ask your first question" is done because a thread exists; it is not shown ticked as if you had just done it.
    expect(screen.queryByText(STEPS[0]?.label ?? '')).toBeNull();
    expect(screen.getByText('1 of 8')).toBeInTheDocument();
  });
});

describe('the one celebration', () => {
  it('says so once when the last step is done, wherever it is done', () => {
    reset(Object.fromEntries(STEPS.slice(0, 7).map((s) => [s.id, true])));
    render(<StartCelebration />);
    expect(useNotify.getState().toasts).toHaveLength(0);
    act(() => useHelp.getState().done(STEPS[7]?.id ?? 'palette'));
    expect(useNotify.getState().toasts.map((t) => t.title)).toEqual(['You know your way around']);
  });

  it('says nothing for a list that was already done when the app opened', () => {
    reset(doneAll);
    render(<StartCelebration />);
    expect(useNotify.getState().toasts).toHaveLength(0);
  });
});

describe('the way back', () => {
  it('shows the full list in the guide, ticked, with the way to bring the card back only while it is hidden', () => {
    reset({ ...firstFour, dismissed: true });
    render(<StartList />);
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    expect(screen.getByText('4 of 8')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Show the start card on Home again' });
    fireEvent.click(button);
    expect(useHelp.getState().checklist.dismissed).toBe(false);
    expect(screen.queryByRole('button', { name: 'Show the start card on Home again' })).toBeNull();
  });

  it('says in Settings where the card stands, and hides or shows it from there', () => {
    render(<StartCardControl />);
    expect(screen.getByText('Showing on Home. 0 of 8 steps done.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the start card' }));
    expect(useHelp.getState().checklist.dismissed).toBe(true);
    expect(screen.getByText('Hidden. 0 of 8 steps done.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the start card' }));
    expect(useHelp.getState().checklist.dismissed).toBe(false);
  });

  it('says the card has gone once the list is done, and offers nothing to bring back', () => {
    reset(doneAll);
    render(<StartCardControl />);
    expect(screen.getByText('All 8 steps are done, so the card has gone.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
