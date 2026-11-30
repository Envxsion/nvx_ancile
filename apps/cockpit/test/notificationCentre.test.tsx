/**
 * ------------------------------------------------------------------
 *  Title    |  The notification centre: chips, keys, Do not disturb
 *  Ref      |  UX2 · NT2 (the Free part)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The chips filter and count; "Mark these read" marks
 *           |  what the chips show and no more; j, k and Enter move
 *           |  and open; Do not disturb lets approvals through and
 *           |  keeps everything else in the centre.
 *  How      |  The real Center and notice store, with Core answered
 *           |  by hand.
 * ------------------------------------------------------------------
 */

import { dndForHours } from '@nvx/contracts/dnd';
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return { ...real, useNavigate: () => vi.fn() };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn(async () => ({ items: [], unread: 0, next_cursor: null })),
      post: vi.fn(async () => ({})),
      put: vi.fn(),
      patch: vi.fn(),
      del: vi.fn(),
    },
  };
});

import { installKeys } from '../src/keys/dispatch';
import { api } from '../src/lib/api';
import { Center } from '../src/notify/Center';
import { type Notice, notify, routeOf, useNotify } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const post = vi.mocked(api.post);

const seed = (list: Array<Partial<Notice> & Pick<Notice, 'id' | 'title'>>) =>
  useNotify.setState({
    toasts: [],
    history: list.map((n, i) => ({ level: 'info', at: 1_000_000 - i, read: false, ...n })),
  });

const setPrefs = (notifications: Record<string, unknown>) =>
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      notifications: { ...DEFAULT_PREFERENCES.notifications, ...notifications },
    }),
  });

let off: () => void;
beforeEach(() => {
  off = installKeys();
  post.mockClear();
  setPrefs({});
  seed([
    { id: 'n1', title: 'Run finished', category: 'runs' },
    { id: 'n2', title: 'Run stopped', category: 'runs' },
    { id: 'n3', title: 'Asks to run a command', category: 'approvals' },
    { id: 'n4', title: 'Source added', category: 'sources', read: true },
    { id: 'n5', title: 'Something general' },
  ]);
  useUi.setState({ centerOpen: true });
});
afterEach(() => {
  off();
  useUi.setState({ centerOpen: false });
});

const chip = (name: RegExp) => screen.getByRole('button', { name });

describe('the chips', () => {
  it('count each kind of notice and filter the list to one', () => {
    render(<Center />);
    expect(within(chip(/^Runs/)).getByText('2')).toBeTruthy();
    expect(within(chip(/^Approvals/)).getByText('1')).toBeTruthy();
    expect(within(chip(/^Memory/)).getByText('0')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);

    fireEvent.click(chip(/^Runs/));
    expect(chip(/^Runs/).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Source added')).toBeNull();
    expect(screen.getByText('Run finished')).toBeTruthy();

    fireEvent.click(chip(/^Memory/));
    expect(screen.getByText(/Nothing under Memory yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(screen.getByText('Source added')).toBeTruthy();
  });

  it('Mark these read marks only what the chip shows', () => {
    render(<Center />);
    fireEvent.click(chip(/^Runs/));
    fireEvent.click(screen.getByRole('button', { name: 'Mark these read' }));
    const read = (id: string) => useNotify.getState().history.find((h) => h.id === id)?.read;
    expect(read('n1')).toBe(true);
    expect(read('n2')).toBe(true);
    expect(read('n3')).toBe(false);
    expect(read('n5')).toBe(false);
  });

  it('opening the centre does not mark anything read', () => {
    vi.useFakeTimers();
    render(<Center />);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    vi.useRealTimers();
    expect(useNotify.getState().history.filter((h) => !h.read)).toHaveLength(4);
  });
});

describe('j, k and Enter', () => {
  it('move through the notices and open the one you are on', () => {
    const run = vi.fn();
    seed([
      { id: 'n1', title: 'First', category: 'runs' },
      { id: 'n2', title: 'Second', category: 'runs', action: { label: 'Open the run', run } },
      { id: 'n3', title: 'Third', category: 'health' },
    ]);
    render(<Center />);
    const current = () => document.querySelector('.center__item[data-current]')?.textContent ?? '';
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'j' });
    expect(current()).toContain('First');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'j' });
    expect(current()).toContain('Second');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k' });
    expect(current()).toContain('First');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'j' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(run).toHaveBeenCalledOnce();
    expect(useNotify.getState().history.find((h) => h.id === 'n2')?.read).toBe(true);
    expect(useUi.getState().centerOpen).toBe(false);
  });

  it('Enter on a notice with nowhere to go marks it read', () => {
    render(<Center />);
    for (let i = 0; i < 5; i++) fireEvent.keyDown(document.activeElement ?? document.body, { key: 'j' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(useNotify.getState().history.find((h) => h.id === 'n5')?.read).toBe(true);
    expect(useUi.getState().centerOpen).toBe(true);
  });
});

describe('Do not disturb', () => {
  it('lets approvals through and keeps everything else quiet', () => {
    setPrefs({ dnd: dndForHours(false, 1) });
    expect(routeOf({ category: 'approvals' })).toBe('toast');
    for (const category of ['runs', 'sources', 'health', 'memory'] as const)
      expect(routeOf({ category })).toBe('centre');
    expect(routeOf({})).toBe('centre');
    // A choice you can take back is still shown.
    expect(routeOf({ undo: () => {} })).toBe('toast');

    useNotify.setState({ toasts: [], history: [] });
    notify({ level: 'info', title: 'Run finished', category: 'runs' });
    notify({ level: 'warn', title: 'Asks to run a command', category: 'approvals' });
    const { toasts, history } = useNotify.getState();
    expect(toasts.map((t) => t.title)).toEqual(['Asks to run a command']);
    expect(history).toHaveLength(2);
  });

  it('is off again once the hour is up', () => {
    setPrefs({
      dnd: { on: false, until: new Date(Date.now() - 1000).toISOString(), schedule: null, skip: null },
    });
    expect(routeOf({ category: 'runs' })).toBe('toast');
  });

  it('is turned on for an hour from the centre, and shows until when', () => {
    render(<Center />);
    fireEvent.click(screen.getByRole('button', { name: 'Do not disturb' }));
    fireEvent.click(screen.getByRole('button', { name: 'For 1 hour' }));
    const { dnd } = usePrefs.getState().prefs.notifications;
    expect(typeof dnd === 'object' && dnd.until).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/^On until/);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(screen.getByRole('status').textContent).toBe('Off');
  });
});
