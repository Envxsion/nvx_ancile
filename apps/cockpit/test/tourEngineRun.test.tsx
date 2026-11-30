/**
 * H4: the engine over a screen. Steps wait and move on; a step for another branch is passed over; one whose
 * state is already true is marked done; a step that waits offers Skip after 30 s; Stop keeps the place and
 * the tour resumes there; an approval pauses the tour and the gate wins; a vanished target is skipped with
 * one line; "Do it for me" does what the click does and offers Undo.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => navigate,
    useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
      select({ location: { pathname: '/' } }),
  };
});
vi.mock('../src/flows/api', () => ({ useFlows: () => ({ data: [], isError: false }) }));
vi.mock('../src/lib/data', () => ({
  useNotebooks: () => ({ data: [], isError: false }),
  useThreads: () => ({ data: [], isError: false }),
  useModels: () => ({ data: [], isError: false }),
  useApprovals: () => ({ data: [], isError: false }),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});
// The facts are the test's to set; the rest of useTourFacts is its own.
const base = {
  ready: true,
  experience: null as 'beginner' | 'experienced' | null,
  pro: false,
  desktop: false,
  privateOpen: false,
  models: 1,
  approvals: 0,
  notebooks: 0,
  threads: 0,
  paletteOpen: false,
  paletteScope: 'all',
};
let facts = { ...base };
vi.mock('../src/help/useTourFacts', () => ({
  useTourFacts: () => facts,
  offerGates: () => ({ runActive: false, focus: false, dnd: false, hintsOff: false }),
}));

import { cancelHelp, useHelp } from '../src/help/store';
import { GONE_MS, IDLE_MS, TourOverlay } from '../src/help/TourOverlay';
import { TOURS } from '../src/help/tours';
import type { Tour } from '../src/help/tourTypes';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const ui = () => (
  <QueryClientProvider client={client}>
    <TourOverlay />
  </QueryClientProvider>
);

function target(name: string) {
  const el = document.createElement('button');
  el.dataset.tour = name;
  document.body.appendChild(el);
  return el;
}

const lab = (steps: Tour['steps']): Tour => ({
  id: 'lab',
  title: 'Lab tour',
  minutes: 1,
  start: null,
  steps,
});
const toasts = () => useNotify.getState().toasts.map((t) => t.title);

beforeEach(() => {
  facts = { ...base };
  navigate.mockClear();
  useNotify.setState({ toasts: [], history: [] });
  useHelp.getState().resetHelp();
  cancelHelp();
});
afterEach(() => {
  act(() => useHelp.setState({ tour: null }));
  for (const el of document.querySelectorAll('[data-tour]')) el.remove();
  delete TOURS.lab;
  vi.useRealTimers();
  cancelHelp();
});

describe('branches and states', () => {
  it('passes over the step for another branch', async () => {
    target('model-chip');
    target('composer');
    target('approvals');
    facts = { ...facts, experience: 'experienced' };
    render(ui());
    act(() => useHelp.getState().startTour('first-run'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Ask anything');
    act(() => useHelp.getState().stepTour(1));
    // The beginner's step, with its clip and its button, is not shown to someone who knows their way.
    const card = await screen.findByRole('dialog');
    expect(card).toHaveTextContent('M changes the model for this thread');
    expect(card).not.toHaveTextContent('Do it for me');
  });

  it('starts with adding a model when there is none, and moves on once there is one', async () => {
    vi.useFakeTimers();
    target('model-chip');
    target('composer');
    facts = { ...facts, models: 0 };
    const view = render(ui());
    act(() => useHelp.getState().startTour('first-run'));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Add a model first');
    facts = { ...facts, models: 1 };
    view.rerender(ui());
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Ask anything');
  });

  it('marks a step done and moves on when its state is already true', async () => {
    vi.useFakeTimers();
    target('composer');
    TOURS.lab = lab([
      { target: 'model-chip', title: 'Add a model', body: 'Add one.', done: 'has-model' },
      { target: 'composer', title: 'Ask', body: 'Ask.' },
    ]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Ask');
    expect(useHelp.getState().tour?.step).toBe(1);
  });
});

describe('waiting, and never blocking', () => {
  it('offers Skip after 30 seconds without a move, and a press starts the count again', async () => {
    vi.useFakeTimers();
    target('composer');
    TOURS.lab = lab([{ target: 'composer', title: 'Ask', body: 'Ask.', waitFor: 'sent' }]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByText(/Still here when you are/)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(IDLE_MS - 1_000);
    });
    fireEvent.pointerDown(document.body);
    await act(async () => {
      vi.advanceTimersByTime(IDLE_MS - 1_000);
    });
    expect(screen.queryByText(/Still here when you are/)).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByText(/Still here when you are/)).toBeTruthy();
    // Skip is there the whole time and never blocks.
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(useHelp.getState().tour).toBeNull();
  });
});

describe('stopping, resuming and pausing', () => {
  it('keeps the place when stopped and carries on there', async () => {
    target('composer');
    target('model-chip');
    TOURS.lab = lab([
      { target: 'composer', title: 'One', body: '1.' },
      { target: 'model-chip', title: 'Two', body: '2.' },
      { target: 'composer', title: 'Three', body: '3.' },
    ]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('One');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Two');
    fireEvent.click(screen.getByRole('button', { name: 'Stop the tour' }));
    expect(useHelp.getState().tour).toBeNull();
    expect(useHelp.getState().progress.lab).toBe(1);
    // Stopped is not skipped: the tour is not marked, and nothing pops up to ask about it.
    expect(useHelp.getState().tours.lab).toBeUndefined();
    expect(toasts()).toEqual([]);
    act(() => useHelp.getState().startTour('lab', useHelp.getState().progress.lab ?? 0));
    await screen.findByText('Two');
  });

  it('stops on Escape too', async () => {
    target('composer');
    TOURS.lab = lab([{ target: 'composer', title: 'One', body: '1.' }]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('One');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useHelp.getState().progress.lab).toBe(0);
  });

  it('pauses while an approval is waiting, and resumes at the same step after', async () => {
    target('composer');
    TOURS.lab = lab([{ target: 'composer', title: 'One', body: '1.' }]);
    const view = render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('One');
    facts = { ...facts, approvals: 1 };
    view.rerender(ui());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Tour paused while an approval is waiting');
    expect(useHelp.getState().tour?.step).toBe(0);
    facts = { ...facts, approvals: 0 };
    view.rerender(ui());
    expect(await screen.findByRole('dialog')).toHaveTextContent('One');
  });
});

describe('a target that is gone', () => {
  it('is skipped with one line, and the tour moves on', async () => {
    vi.useFakeTimers();
    const gone = target('model-chip');
    target('composer');
    TOURS.lab = lab([
      { target: 'model-chip', title: 'Chip', body: 'Chip.', gone: 'skip' },
      { target: 'composer', title: 'Ask', body: 'Ask.' },
    ]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Chip');
    gone.remove();
    await act(async () => {
      vi.advanceTimersByTime(GONE_MS + 300);
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('Ask');
    expect(toasts()).toContain('Skipped: Chip');
  });
});

describe('Do it for me', () => {
  it('does what the click does and offers Undo', async () => {
    target('model-chip');
    TOURS.lab = lab([
      {
        target: 'model-chip',
        title: 'Pick',
        body: 'Pick.',
        until: 'model-picker-open',
        doIt: { action: 'model-and-effort' },
      },
    ]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('Pick');
    fireEvent.click(screen.getByRole('button', { name: 'Do it for me' }));
    expect(useUi.getState().paletteOpen).toBe(true);
    expect(useUi.getState().paletteScope).toBe('models');
    const notice = useNotify.getState().toasts.find((t) => t.title === 'Done: Pick');
    expect(notice?.undo).toBeTypeOf('function');
    act(() => notice?.undo?.());
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('is not offered on a step with nothing to do', async () => {
    target('composer');
    TOURS.lab = lab([{ target: 'composer', title: 'One', body: '1.' }]);
    render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('One');
    expect(screen.queryByRole('button', { name: 'Do it for me' })).toBeNull();
  });
});

describe('a clip', () => {
  it('shows a captioned still, never an auto-playing video, when there is no clip yet', async () => {
    target('composer');
    TOURS.lab = lab([
      { target: 'composer', title: 'One', body: '1.', clip: { caption: 'Press Enter to send.' } },
    ]);
    const { container } = render(ui());
    act(() => useHelp.getState().startTour('lab'));
    await screen.findByText('One');
    expect(screen.getByText('Press Enter to send.')).toBeTruthy();
    expect(container.ownerDocument.querySelector('video')).toBeNull();
  });
});
