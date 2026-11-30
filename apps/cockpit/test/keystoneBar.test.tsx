/**
 * K2a in the real bar: prefixes become chips, a tool answers in place, a
 * plain-language request shows its preview and runs on Enter, a destructive
 * one asks for a second Enter, an ambiguous one asks one question, a question
 * about NVX Ancile is answered from the guide, Now fills the empty bar, trigger
 * words open their result, and a private notebook keeps everything here.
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
vi.mock('../src/lib/threads', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/threads')>();
  return {
    ...real,
    setPinned: vi.fn(async () => undefined),
    deleteThread: vi.fn(),
    setArchived: vi.fn(async () => undefined),
  };
});

import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import { registerChapter } from '../src/help/articles';
import { setWebState } from '../src/keystone/providers';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { deleteThread } from '../src/lib/threads';
import { Palette } from '../src/palette/Palette';
import { emit, resetSignals } from '../src/runtime/signals';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { useTerminalUi } from '../src/terminal/store';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

registerChapter({
  id: 'kbar',
  title: 'Test',
  articles: [
    {
      id: 'kbar-costs',
      title: 'Why an answer costs money',
      summary: 'What you pay for, per answer.',
      checked: '2026-10-30',
      body: `### What you pay for
A model you pay for by the token charges for what it reads and writes, so an answer costs money.`,
    },
  ],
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
  useUi.setState({ demo: false, paletteOpen: true, paletteScope: 'all', paletteQuery: '' });
  useTerminalUi.setState({ open: false });
  resetSignals();
  setWebState('no');
});
afterEach(() => useUi.setState({ paletteOpen: false }));

const input = () => screen.getByRole('combobox');
const type = async (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  await act(() => new Promise((r) => setTimeout(r, 40)));
};

describe('prefixes as chips', () => {
  it('shows the chips under an empty box, and a typed prefix becomes one that Backspace takes off', async () => {
    wrap(<Palette />);
    expect(screen.getByRole('button', { name: /Commands/, hidden: true })).toBeInTheDocument();
    await type('/');
    expect(screen.getByText('Settings', { selector: '.ap-cmd__scope > span' })).toBeInTheDocument();
    expect(input()).toHaveValue('');
    expect(input()).toHaveAttribute('placeholder', 'Find a setting');
    fireEvent.keyDown(input(), { key: 'Backspace' });
    await waitFor(() => expect(document.querySelector('.ap-cmd__scope')).toBeNull());
  });

  it('@ lists notebooks and agents', async () => {
    wrap(<Palette />);
    await type('@');
    expect(await screen.findByRole('option', { name: /Research/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Tide tables/ })).toBeNull();
  });
});

describe('tools in place', () => {
  it('answers a sum, and Enter copies it and stays open', async () => {
    const write = vi.fn();
    Object.assign(navigator, { clipboard: { writeText: write } });
    wrap(<Palette />);
    await type('12 * 12');
    const row = await screen.findByRole('option', { name: /= 144/ });
    // It arrived from its own chunk after the rest, and still takes the highlight: Enter does the sum.
    await waitFor(() => expect(row).toHaveAttribute('aria-selected', 'true'));
    fireEvent.click(row);
    expect(write).toHaveBeenCalledWith('144');
    expect(useUi.getState().paletteOpen).toBe(true);
  });
});

describe('plain-language commands', () => {
  it('shows what a request will do, and does it on Enter', async () => {
    wrap(<Palette />);
    await type('open the terminal in nvx-gauges');
    const row = await screen.findByRole('option', { name: /Open nvx-gauges, then show the terminal/ });
    expect(row).toHaveTextContent('Enter runs it');
    fireEvent.click(row);
    expect(nav.navigate).toHaveBeenCalledWith({ to: '/n/$notebookId', params: { notebookId: 'nb_g' } });
    expect(useTerminalUi.getState().open).toBe(true);
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('a find keeps the bar open with its filters set', async () => {
    wrap(<Palette />);
    await type('threads about tide in Research');
    fireEvent.click(await screen.findByRole('option', { name: /Find threads about “tide” in Research/ }));
    expect(useUi.getState().paletteOpen).toBe(true);
    expect(input()).toHaveValue('tide');
    expect(await screen.findByRole('option', { name: /Tide tables/ })).toBeInTheDocument();
    // Filters is a word in the input row, with how many are on.
    expect(screen.getByRole('button', { name: /Filters/ })).toHaveTextContent('1');
  });

  it('a destructive request asks for a second Enter', async () => {
    nav.pathname = '/t/t1';
    vi.spyOn(await import('../src/lib/models'), 'useThreadIdFromRoute').mockReturnValue('t1');
    wrap(<Palette />);
    await type('delete this thread');
    const row = await screen.findByRole('option', { name: /Delete the thread Tide tables/ });
    fireEvent.click(row);
    expect(deleteThread).not.toHaveBeenCalled();
    expect(await screen.findByText('Press Enter again to confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Delete the thread Tide tables/ }));
    await waitFor(() => expect(deleteThread).toHaveBeenCalled());
  });

  it('an ambiguous request asks one question with its choices', async () => {
    queryClient.setQueryData(keys.notebooks, [
      { id: 'nb_1', title: 'Drift one', sources: 0, threads: 0, updatedAt: 'x' },
      { id: 'nb_2', title: 'Drift two', sources: 0, threads: 0, updatedAt: 'x' },
    ]);
    wrap(<Palette />);
    await type('switch to drift');
    expect(await screen.findByRole('option', { name: /Which notebook\?/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Drift two/ }));
    expect(nav.navigate).toHaveBeenCalledWith({ to: '/n/$notebookId', params: { notebookId: 'nb_2' } });
  });
});

describe('questions about NVX Ancile', () => {
  it('quotes the guide and cites it, with the date it was checked', async () => {
    wrap(<Palette />);
    await type('?why did this answer cost money');
    // The quote is one option; the citation (title, checked date) is the next.
    expect(await screen.findByRole('option', { name: /“.*an answer costs money\..*”/ })).toBeInTheDocument();
    const cite = await screen.findByRole('option', {
      name: /Why an answer costs money.*Checked 30 Oct 2026/,
    });
    fireEvent.click(cite);
    expect(useUi.getState().helpOpen).toBe(true);
    // The guide opens at the section the quote came from.
    expect(useUi.getState().helpArticle).toBe('kbar-costs#what-you-pay-for');
    expect(useUi.getState().paletteOpen).toBe(false);
  });
});

describe('Now', () => {
  it('fills the empty bar with what is happening', async () => {
    queryClient.setQueryData(keys.approvals, [{ id: 'apr_1' }]);
    emit('agents.working', { count: 2 });
    wrap(<Palette />);
    expect(await screen.findByRole('option', { name: /1 approval waiting/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /2 agents working/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Tide tables/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /1 approval waiting/ }));
    expect(useUi.getState().approvalOpen).toBe(true);
  });
});

describe('trigger words', () => {
  it('are given from the action panel and open their result first', async () => {
    wrap(<Palette />);
    await type('kite');
    fireEvent.pointerMove(await screen.findByRole('option', { name: /Kite plans/ }));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    fireEvent.keyDown(input(), { key: 'Tab' });
    fireEvent.click(await screen.findByRole('option', { name: /Give this a trigger word/ }));
    const box = await screen.findByLabelText(/A trigger word for Kite plans/);
    fireEvent.change(box, { target: { value: 'kp' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(usePrefs.getState().prefs.keyboard.triggers).toEqual({ kp: 'thread:t2' }));
    expect(screen.getByText('“kp” now opens Kite plans.')).toBeInTheDocument();
    await type('kp');
    const row = await screen.findByRole('option', { name: /Kite plans.*Your trigger word/ });
    fireEvent.click(row);
    expect(nav.navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 't2' } });
  });
});

describe('a private notebook', () => {
  it('says nothing typed leaves this computer, and never offers the web', async () => {
    emit('privacy', { private: true });
    setWebState('yes');
    wrap(<Palette />);
    expect(screen.getByText(/Private notebook: nothing typed leaves this computer/)).toBeInTheDocument();
    await type('drift');
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(net.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/search\/web/));
  });
});

describe('Core away', () => {
  it('still finds what this window holds, and says so', async () => {
    const { useConnection } = await import('../src/lib/connection');
    useConnection.setState({ status: 'offline' });
    wrap(<Palette />);
    await type('tide');
    expect(await screen.findByRole('option', { name: /Tide tables/ })).toBeInTheDocument();
    expect(await screen.findByText(/Core is away/)).toBeInTheDocument();
    expect(net.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/threads\/search/));
    useConnection.setState({ status: 'online' });
  });
});
