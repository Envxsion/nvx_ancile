/**
 * ------------------------------------------------------------------
 *  Title    |  Ctrl K clarity pass: scope chip, Filters, hints, status
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Things that were hard to read in Ctrl K, held:
 *           |    the active scope is a chip in the input row with a
 *           |    way off (someone was once stuck in the Web scope
 *           |    without noticing);
 *           |    Filters is a labelled control, not a tiny funnel;
 *           |    the foot lists only the keys that work on the
 *           |    selected row;
 *           |    places that did not answer in time are a status
 *           |    line of their own, named, with Try again, and only
 *           |    while that is true.
 *  How      |  hintsFor and statusesFor as pure functions, then the
 *           |  real bar for the scope chip and Filters.
 * ------------------------------------------------------------------
 */
import { CommandInputRow } from '@nvx/aperture';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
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

import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import { setWebState } from '../src/keystone/providers';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { hintsFor } from '../src/palette/hints';
import { Palette } from '../src/palette/Palette';
import { PaletteFoot, statusesFor } from '../src/palette/PaletteFoot';
import { resetSignals } from '../src/runtime/signals';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { useTerminalUi } from '../src/terminal/store';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

describe('the keys that work on the selected row', () => {
  const base = { moves: true, emptyBox: false };
  const ids = (highlighted: string, over: Partial<Parameters<typeof hintsFor>[0]> = {}) =>
    hintsFor({ ...base, highlighted, ...over }).map((h) => h.id);

  it('a thread: open, open and stay, actions, move', () => {
    expect(ids('thread thr_1 Tide tables')).toEqual(['open', 'stay', 'actions', 'move']);
  });

  it('a setting has actions but staying open means nothing there', () => {
    expect(ids('setting look.effects Effects')).toEqual(['open', 'actions', 'move']);
  });

  it('a command says Run, a model says what it does, an answer says Answer', () => {
    const label = (v: string) => hintsFor({ ...base, highlighted: v }).find((h) => h.id === 'open')?.label;
    expect(label('command export-markdown')).toBe('Run');
    expect(label('model m_1 Small')).toBe('Use this model');
    expect(label('ask answer')).toBe('Answer');
    expect(label('guide-answer')).toBe('Read');
  });

  it('a row with no actions offers no Tab, and one row offers no arrows', () => {
    expect(ids('ask answer')).toEqual(['open', 'move']);
    expect(ids('ask answer', { moves: false })).toEqual(['open']);
  });

  it('offers Backspace only while the scope can come off: a scope, and an empty box', () => {
    expect(ids('setting a b', { scope: 'Settings', emptyBox: true })).toContain('unscope');
    expect(ids('setting a b', { scope: 'Settings', emptyBox: false })).not.toContain('unscope');
    expect(ids('setting a b', { emptyBox: true })).not.toContain('unscope');
  });

  it('draws nothing for the row when nothing is highlighted yet', () => {
    expect(ids('', { moves: false })).toEqual([]);
  });
});

describe('the status line', () => {
  const retry = vi.fn();
  const slow = ['Bookmarks', 'Sources', 'Automations', 'Flows', 'Memory', 'Runs', 'Activity', 'Approvals'];

  it('names three places and counts the rest, with the whole list as its title', () => {
    const [line] = statusesFor({ slow, away: false, privateHere: false, retry });
    expect(line?.text).toBe('Some places didn’t answer in time: Bookmarks, Sources, Automations and 5 more.');
    expect(line?.title).toContain('Approvals');
    expect(line?.retry).toBe(retry);
  });

  it('is never the old "took too long" squeezed into the hint row', () => {
    const { container } = render(
      <PaletteFoot
        statuses={statusesFor({ slow: ['Sources'], away: false, privateHere: false, retry })}
        hints={hintsFor({ highlighted: 'thread t Tide', moves: true, emptyBox: false })}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Some places didn’t answer in time: Sources.');
    // A line of its own, outside the foot that holds the hints.
    expect(container.querySelector('.ap-cmd__foot')?.contains(status)).toBe(false);
    expect(container.querySelector('.ap-cmd__foot')).not.toHaveTextContent(/too long|didn’t answer/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('draws nothing when nothing is wrong', () => {
    const { container } = render(
      <PaletteFoot statuses={statusesFor({ slow: [], away: false, privateHere: false, retry })} hints={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('says Core is away and that a private notebook keeps what is typed, without a retry', () => {
    const lines = statusesFor({ slow: [], away: true, privateHere: true, retry });
    expect(lines.map((l) => l.id)).toEqual(['away', 'private']);
    expect(lines.every((l) => !l.retry)).toBe(true);
  });
});

describe('the scope chip', () => {
  it('is a button that takes the scope off, with a name that says what it does', () => {
    const off = vi.fn();
    render(
      <CommandInputRow icon={<i />} scope="Web" onClearScope={off}>
        <input aria-label="Search" />
      </CommandInputRow>,
    );
    const chip = screen.getByRole('button', { name: 'Searching only Web. Remove' });
    fireEvent.click(chip);
    expect(off).toHaveBeenCalledOnce();
  });

  it('stays a plain label where nothing can take it off (the trigger-word form)', () => {
    render(
      <CommandInputRow icon={<i />} scope="Settings">
        <input aria-label="Search" />
      </CommandInputRow>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Settings')).toBeInTheDocument();
  });
});

describe('in the bar', () => {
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
          items: [{ id: 't1', title: 'Tide tables', notebookId: null, updatedAt: '2026-11-06', branches: 1 }],
          next: null,
        },
      ],
      pageParams: [null],
    });
    queryClient.setQueryData(keys.notebooks, []);
    queryClient.setQueryData(keys.approvals, []);
    usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
    useUi.setState({ demo: false, paletteOpen: true, paletteScope: 'all', paletteQuery: '' });
    useTerminalUi.setState({ open: false });
    resetSignals();
    setWebState('no');
  });
  afterEach(() => useUi.setState({ paletteOpen: false }));

  const type = async (text: string) => {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
    await act(() => new Promise((r) => setTimeout(r, 40)));
  };

  it('a prefix becomes a chip in the input row, and the chip takes it off again', async () => {
    wrap(<Palette />);
    await type('/effects');
    const chip = await screen.findByRole('button', { name: /Searching only Settings/ });
    expect(chip.closest('.ap-cmd__input')).not.toBeNull();
    fireEvent.click(chip);
    expect(screen.queryByRole('button', { name: /Searching only/ })).toBeNull();
  });

  it('Filters is a labelled chip in the input row once there are words to narrow, and opens its panel', async () => {
    wrap(<Palette />);
    expect(screen.queryByRole('button', { name: /Filters/ })).toBeNull();
    await type('tide tables');
    const filters = await screen.findByRole('button', { name: /Filters/ });
    expect(filters).toHaveTextContent('Filters');
    expect(filters.closest('.ap-cmd__input')).not.toBeNull();
    expect(filters).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(filters);
    expect(filters).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('group', { name: 'Narrow the search' })).toBeInTheDocument();
  });

  it('shows the keys for the row you are on in the foot', async () => {
    wrap(<Palette />);
    await type('tide');
    const row = await screen.findByRole('option', { name: /Tide tables/ });
    fireEvent.pointerMove(row);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    const foot = document.querySelector('.ap-cmd__foot');
    expect(foot).not.toBeNull();
    expect(foot).toHaveTextContent('Open');
  });
});
