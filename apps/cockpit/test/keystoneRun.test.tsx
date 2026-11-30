/**
 * K4a, items 2 to 4, in the real bar: a request shows the rung that decides it and its Undo before it runs, and
 * the Undo works after; a command you marked asks for a hold or its name first (alone, and inside a chain); a
 * chain shows every step, runs them one at a time, and stops at a step that asks.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn(), pathname: '/' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: nav.pathname } }),
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
const net = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: net.get,
      post: net.post,
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});
const exporter = vi.hoisted(() => ({ exportMany: vi.fn(async () => undefined) }));
vi.mock('../src/shell/BulkBar', () => exporter);

import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import { setWebState } from '../src/keystone/providers';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { Palette } from '../src/palette/Palette';
import { resetSignals } from '../src/runtime/signals';
import { useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { useTerminalUi } from '../src/terminal/store';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const withFriction = (friction: Record<string, 'hold' | 'type'>) =>
  usePrefs.setState({
    prefs: { ...DEFAULT_PREFERENCES, keyboard: { ...DEFAULT_PREFERENCES.keyboard, friction } },
  });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  queryClient.clear();
  net.get.mockReset().mockRejectedValue(new Error('offline'));
  net.post.mockReset().mockRejectedValue(new Error('offline'));
  exporter.exportMany.mockClear();
  queryClient.setQueryData(keys.threads, {
    pages: [
      {
        items: [
          { id: 't1', title: 'Tide tables', notebookId: 'nb_r', updatedAt: '2026-11-06', branches: 1 },
          { id: 't2', title: 'Kite plans', notebookId: null, updatedAt: '2026-11-05', branches: 1 },
        ],
        next: null,
      },
    ],
    pageParams: [null],
  });
  queryClient.setQueryData(keys.notebooks, [
    { id: 'nb_r', title: 'Research', sources: 2, threads: 1, updatedAt: '2026-11-06' },
    { id: 'nb_g', title: 'nvx-gauges', sources: 0, threads: 0, updatedAt: '2026-11-01' },
  ]);
  queryClient.setQueryData(keys.approvals, []);
  nav.navigate.mockReset();
  nav.pathname = '/';
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  useUi.setState({ demo: false, paletteOpen: true, paletteScope: 'all', paletteQuery: '', focusMode: false });
  useTerminalUi.setState({ open: false });
  useNotify.setState({ toasts: [], history: [] });
  resetSignals();
  setWebState('no');
});
afterEach(() => {
  useUi.setState({ paletteOpen: false });
  vi.useRealTimers();
});

const input = () => screen.getByRole('combobox');
const type = async (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  await act(() => new Promise((r) => setTimeout(r, 40)));
};

describe('a command with a preview and an undo', () => {
  it('says who decides it and that it can be undone, before it runs', async () => {
    wrap(<Palette />);
    await type('open the terminal in nvx-gauges');
    const row = await screen.findByRole('option', { name: /Open nvx-gauges, then show the terminal/ });
    expect(row).toHaveTextContent(/Decided by you, when you press Enter/);
    expect(row).toHaveTextContent(/You can undo it/);
  });

  it('puts it back when Undo is chosen after it ran', async () => {
    wrap(<Palette />);
    await type('open the terminal in nvx-gauges');
    fireEvent.click(await screen.findByRole('option', { name: /Open nvx-gauges, then show the terminal/ }));
    expect(useTerminalUi.getState().open).toBe(true);
    const notice = useNotify.getState().toasts.find((t) => t.undo);
    expect(notice?.title).toMatch(/Open nvx-gauges/);
    notice?.undo?.();
    expect(useTerminalUi.getState().open).toBe(false);
  });

  it('says a destructive request is decided by a second Enter', async () => {
    nav.pathname = '/t/t1';
    vi.spyOn(await import('../src/lib/models'), 'useThreadIdFromRoute').mockReturnValue('t1');
    wrap(<Palette />);
    await type('delete this thread');
    const row = await screen.findByRole('option', { name: /Delete the thread Tide tables/ });
    expect(row).toHaveTextContent(/Decided by you, with a second Enter/);
  });
});

describe('friction by choice', () => {
  it('is set from the action panel on a command, and kept as a preference', async () => {
    wrap(<Palette />);
    await type('focus mode');
    await screen.findAllByRole('option', { name: /^Focus mode/ });
    // The command's own row (a plan row and a Top match may say the same words).
    fireEvent.pointerMove(document.querySelector('[cmdk-item][data-value="command focus"]') as HTMLElement);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    fireEvent.keyDown(input(), { key: 'Tab' });
    fireEvent.click(await screen.findByRole('option', { name: /Ask me to hold Enter first/ }));
    await waitFor(() => expect(usePrefs.getState().prefs.keyboard.friction).toEqual({ focus: 'hold' }));
  });

  it('asks a marked command for its name before it runs, and runs it when typed', async () => {
    withFriction({ focus: 'type' });
    wrap(<Palette />);
    await type('turn on focus mode');
    fireEvent.click(await screen.findByRole('option', { name: /Turn on focus mode/ }));
    expect(await screen.findByText(/Type “focus mode” to run step 1/)).toBeInTheDocument();
    expect(useUi.getState().focusMode).toBe(false);
    const box = screen.getByLabelText(/Type focus mode to run it/);
    fireEvent.change(box, { target: { value: 'open' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    expect(await screen.findByText(/Type “focus mode” exactly to run it/)).toBeInTheDocument();
    expect(useUi.getState().focusMode).toBe(false);
    fireEvent.change(box, { target: { value: 'Focus mode' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(useUi.getState().focusMode).toBe(true));
    // One command that had to ask is over once it ran: the bar closes, and its Undo is a notice.
    await waitFor(() => expect(useUi.getState().paletteOpen).toBe(false));
    useNotify
      .getState()
      .toasts.find((t) => t.undo)
      ?.undo?.();
    expect(useUi.getState().focusMode).toBe(false);
  });

  it('asks for a hold, and only a held Enter runs it', async () => {
    withFriction({ focus: 'hold' });
    wrap(<Palette />);
    await type('turn on focus mode');
    fireEvent.click(await screen.findByRole('option', { name: /Turn on focus mode/ }));
    const hold = await screen.findByRole('button', { name: /Hold Enter to run this step/ });
    vi.useFakeTimers();
    // Let go early: nothing runs.
    fireEvent.keyDown(hold, { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(300));
    fireEvent.keyUp(hold, { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(useUi.getState().focusMode).toBe(false);
    // Held through: it runs.
    fireEvent.keyDown(hold, { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(useUi.getState().focusMode).toBe(true);
  });

  it('is listed in Settings with its own way to take it off', async () => {
    const { FrictionControl } = await import('../src/keystone/FrictionControl');
    const onChange = vi.fn();
    render(<FrictionControl value={{ focus: 'hold', archive: 'type' }} onChange={onChange} />);
    expect(screen.getByText('Archive this thread')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove Archive this thread/ }));
    expect(onChange).toHaveBeenCalledWith({ focus: 'hold' });
  });
});

describe('a chain in the bar', () => {
  it('shows every step and what decides it, then runs them one at a time', async () => {
    wrap(<Palette />);
    await type('threads about tide › export as markdown');
    const row = await screen.findByRole('option', { name: /2 steps/ });
    expect(row).toHaveTextContent(/1\. Decided by you, when you press Enter/);
    expect(row).toHaveTextContent(/2\. Decided by you, when you press Enter/);
    fireEvent.click(row);
    await waitFor(() => expect(exporter.exportMany).toHaveBeenCalledWith(['t1']));
    expect(await screen.findByText('All steps ran.')).toBeInTheDocument();
  });

  it('stops at a step you marked, and does not run it until it is answered', async () => {
    withFriction({ export: 'type' });
    wrap(<Palette />);
    await type('threads about tide › export as markdown');
    fireEvent.click(await screen.findByRole('option', { name: /2 steps/ }));
    expect(await screen.findByText(/Type “export as markdown” to run step 2/)).toBeInTheDocument();
    expect(exporter.exportMany).not.toHaveBeenCalled();
    const box = screen.getByLabelText(/Type export as markdown to run it/);
    fireEvent.change(box, { target: { value: 'export as markdown' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(exporter.exportMany).toHaveBeenCalledWith(['t1']));
  });

  it('asks again when a mark was added after the preview, and says what changed', async () => {
    wrap(<Palette />);
    await type('threads about tide › export as markdown');
    const row = await screen.findByRole('option', { name: /2 steps/ });
    // The person marks Export after seeing the preview, before choosing it.
    withFriction({ export: 'type' });
    fireEvent.click(row);
    expect(await screen.findByText(/Step 2 changed since you saw it/)).toBeInTheDocument();
    expect(exporter.exportMany).not.toHaveBeenCalled();
  });

  it('steps back to the list on Esc', async () => {
    withFriction({ export: 'type' });
    wrap(<Palette />);
    await type('threads about tide › export as markdown');
    fireEvent.click(await screen.findByRole('option', { name: /2 steps/ }));
    await screen.findByText(/to run step 2/);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByRole('option', { name: /2 steps/ })).toBeInTheDocument();
    expect(useUi.getState().paletteOpen).toBe(true);
    expect(exporter.exportMany).not.toHaveBeenCalled();
  });

  it('does not read a comparison as a chain', async () => {
    wrap(<Palette />);
    await type('5 > 3');
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(screen.queryByRole('option', { name: /steps/ })).toBeNull();
  });
});
