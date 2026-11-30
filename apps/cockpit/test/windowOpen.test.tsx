/**
 * ------------------------------------------------------------------
 *  Title    |  Open in a new window
 *  Ref      |  ROADMAP W1 · lib/newWindow.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Shift+click on a thread or notebook, the row's menu,
 *           |  Shift+Enter and the palette's action panel all open the
 *           |  same address in a window of their own: a new tab in a
 *           |  browser, a real window in the desktop app. Holding
 *           |  Shift shows what a click will do, and the click answers.
 *  How      |  The real rail with window.open replaced. The desktop
 *           |  shell hears window.open (its new-window handler); the
 *           |  Cockpit has no native command to call, so the test
 *           |  mocks window.open and nothing else.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const params = vi.hoisted(() => ({}) as Record<string, string | undefined>);

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useParams: () => params,
    useNavigate: () => vi.fn(),
    useRouterState: () => '/',
    useSearch: () => ({}),
    Link: ({
      children,
      to,
      params: p,
      // TanStack-only props never reach the anchor.
      preload: _preload,
      ...rest
    }: {
      children: ReactNode;
      to: string;
      params?: Record<string, string>;
      preload?: unknown;
      [k: string]: unknown;
    }) => (
      <a href={p ? to.replace(/\$\w+/, Object.values(p)[0] ?? '') : to} {...rest}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { flashLaunch, installShiftHint, isSitePath, LAUNCH_MS, openInNewWindow } from '../src/lib/newWindow';
import { queryClient } from '../src/lib/query';
import { Rail } from '../src/shell/Rail';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';
import { read, stripComments } from './tokenCss';

const get = vi.mocked(api.get);

const thread = (i: number) => ({
  id: `thr_${i}`,
  title: `Thread ${i}`,
  notebook_id: null,
  active_head_id: null,
  settings: {},
  pinned_at: null,
  archived_at: null,
  created_at: '',
  updated_at: new Date(Date.now() - i * 4 * 3_600_000).toISOString(),
  branches: 1,
  live: false,
  waiting: false,
  unread: false,
});
const notebook = (i: number) => ({
  id: `nb_${i}`,
  title: `Notebook ${i}`,
  description: '',
  icon: null,
  color: null,
  pinned: false,
  archived_at: null,
  grounded: false,
  counts: { sources: 2, threads: 0 },
  created_at: '',
  updated_at: '',
});

function mountRail() {
  get.mockImplementation(async (path: string) => {
    if (path.startsWith('/threads?')) return { items: [1, 2, 3, 4, 5].map(thread), next_cursor: null };
    if (path === '/notebooks') return { items: [notebook(1)], next_cursor: null };
    return { items: [], next_cursor: null };
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <Rail />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

const linkOf = (id: string) => document.querySelector<HTMLElement>(`a[data-thread="${id}"]`) as HTMLElement;
const notebookLink = (id: string) =>
  document.querySelector<HTMLElement>(`a[data-notebook="${id}"]`) as HTMLElement;

let opened: ReturnType<typeof vi.fn>;
beforeEach(() => {
  for (const k of Object.keys(params)) delete params[k];
  useUi.setState({ demo: false, railOpen: true });
  useNotify.setState({ toasts: [], history: [] });
  Element.prototype.scrollIntoView = vi.fn();
  get.mockReset();
  // A tab or window was opened.
  opened = vi.fn(() => ({}) as Window);
  window.open = opened as unknown as typeof window.open;
  delete window.__NVX_DESKTOP__;
});
afterEach(() => {
  queryClient.clear();
  delete window.__NVX_DESKTOP__;
});

describe('Shift+click on a row', () => {
  it('opens a thread in a new window, on its own address, and does not open it here', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    const go = vi.fn();
    document.addEventListener('click', go);
    const notPrevented = fireEvent.click(linkOf('thr_3'), { shiftKey: true });
    document.removeEventListener('click', go);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith(`${window.location.origin}/t/thr_3`, '_blank');
    // The click was taken: the link does not also navigate this window.
    expect(notPrevented).toBe(false);
    // And it is not the start of a selection.
    expect(document.querySelector('[data-selected]')).toBeNull();
  });

  it('opens a notebook in a new window', async () => {
    mountRail();
    await screen.findByText('Notebook 1');
    const notPrevented = fireEvent.click(notebookLink('nb_1'), { shiftKey: true });
    expect(opened).toHaveBeenCalledWith(`${window.location.origin}/n/nb_1`, '_blank');
    expect(notPrevented).toBe(false);
  });

  it('leaves the other clicks alone: plain opens here, Ctrl selects, neither opens a window', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    const stay = (e: Event) => e.preventDefault();
    document.addEventListener('click', stay);
    fireEvent.click(linkOf('thr_3'));
    fireEvent.click(notebookLink('nb_1'));
    document.removeEventListener('click', stay);
    fireEvent.click(linkOf('thr_2'), { ctrlKey: true });
    fireEvent.click(linkOf('thr_4'), { metaKey: true, shiftKey: true });
    expect(opened).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-selected]').length).toBeGreaterThan(0);
  });

  it('with threads already selected, Shift+click still takes the range', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    fireEvent.click(linkOf('thr_1'), { ctrlKey: true });
    fireEvent.click(linkOf('thr_4'), { shiftKey: true });
    expect(opened).not.toHaveBeenCalled();
    expect(
      [...document.querySelectorAll('[data-selected]')].map((e) => e.getAttribute('data-thread')).sort(),
    ).toEqual(['thr_1', 'thr_2', 'thr_3', 'thr_4']);
  });

  it('answers: the clicked row is marked for a moment, then settles', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    vi.useFakeTimers();
    try {
      fireEvent.click(linkOf('thr_3'), { shiftKey: true });
      expect(linkOf('thr_3')).toHaveAttribute('data-launched');
      expect(linkOf('thr_2')).not.toHaveAttribute('data-launched');
      act(() => {
        vi.advanceTimersByTime(LAUNCH_MS + 1);
      });
      expect(linkOf('thr_3')).not.toHaveAttribute('data-launched');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not mark a row whose window never opened', async () => {
    window.open = vi.fn(() => null) as unknown as typeof window.open;
    mountRail();
    await screen.findByText('Thread 3');
    fireEvent.click(linkOf('thr_3'), { shiftKey: true });
    expect(linkOf('thr_3')).not.toHaveAttribute('data-launched');
  });
});

describe('Shift+Enter on a row', () => {
  it('is Shift+click for the keyboard', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    linkOf('thr_3').focus();
    fireEvent.focus(linkOf('thr_3'));
    fireEvent.keyDown(linkOf('thr_3'), { key: 'Enter', shiftKey: true });
    expect(opened).toHaveBeenCalledWith(`${window.location.origin}/t/thr_3`, '_blank');
  });

  it('on a notebook row opens the notebook', async () => {
    mountRail();
    await screen.findByText('Notebook 1');
    notebookLink('nb_1').focus();
    fireEvent.focus(notebookLink('nb_1'));
    fireEvent.keyDown(notebookLink('nb_1'), { key: 'Enter', shiftKey: true });
    expect(opened).toHaveBeenCalledWith(`${window.location.origin}/n/nb_1`, '_blank');
  });
});

describe('the thread row’s menu', () => {
  it('offers "Open in a new window", first, and it opens the thread', async () => {
    mountRail();
    await screen.findByText('Thread 3');
    const row = linkOf('thr_3').closest('.rail__row') as HTMLElement;
    fireEvent.keyDown(within(row).getByRole('button', { name: 'More for Thread 3' }), { key: 'Enter' });
    const items = await screen.findAllByRole('menuitem');
    // The quick row comes first: its first cell is Open in a new window.
    expect(items[0]).toHaveAccessibleName('Open in a new window');
    fireEvent.click(items[0] as HTMLElement);
    await waitFor(() => expect(opened).toHaveBeenCalledWith(`${window.location.origin}/t/thr_3`, '_blank'));
  });
});

describe('where a window cannot open', () => {
  it('a browser that blocks the pop-up says what to allow', () => {
    window.open = vi.fn(() => null) as unknown as typeof window.open;
    expect(openInNewWindow('/t/thr_1')).toBe(false);
    const [toast] = useNotify.getState().toasts;
    expect(toast?.title).toBe('Your browser blocked the new window');
    expect(toast?.body).toMatch(/Allow pop-ups/);
  });

  it('the desktop app answers window.open with nothing (it opens its own), which is not a failure', () => {
    window.__NVX_DESKTOP__ = { version: '0.2.0' };
    window.open = vi.fn(() => null) as unknown as typeof window.open;
    expect(openInNewWindow('/t/thr_1')).toBe(true);
    expect(useNotify.getState().toasts).toHaveLength(0);
    expect(window.open).toHaveBeenCalledWith(`${window.location.origin}/t/thr_1`, '_blank');
  });

  it('never opens anything that is not a path on this site', () => {
    for (const bad of [
      'https://evil.example/t/1',
      '//evil.example/t/1',
      '/\\evil.example',
      'javascript:alert(1)',
      't/1',
      '',
      '/t/1\n/../x',
    ]) {
      expect(isSitePath(bad), bad).toBe(false);
      expect(openInNewWindow(bad)).toBe(false);
    }
    expect(opened).not.toHaveBeenCalled();
    expect(isSitePath('/t/thr_1?panel=sources&m=msg_2')).toBe(true);
    expect(isSitePath('/')).toBe(true);
  });

  it('cuts the new window loose from this one', () => {
    const handle = { opener: window } as unknown as Window;
    window.open = vi.fn(() => handle) as unknown as typeof window.open;
    expect(openInNewWindow('/n/nb_1')).toBe(true);
    expect(handle.opener).toBeNull();
  });
});

describe('holding Shift', () => {
  it('marks the page while Shift is down and not a moment longer', () => {
    const off = installShiftHint();
    const root = document.documentElement;
    expect(root).not.toHaveAttribute('data-shift');
    fireEvent.keyDown(window, { key: 'Shift', shiftKey: true });
    expect(root).toHaveAttribute('data-shift');
    fireEvent.keyUp(window, { key: 'Shift', shiftKey: false });
    expect(root).not.toHaveAttribute('data-shift');
    // Released while another window had focus: the blur clears it.
    fireEvent.keyDown(window, { key: 'Shift', shiftKey: true });
    fireEvent.blur(window);
    expect(root).not.toHaveAttribute('data-shift');
    fireEvent.keyDown(window, { key: 'Shift', shiftKey: true });
    off();
    expect(root).not.toHaveAttribute('data-shift');
  });

  it('flashLaunch marks an element and only an element', () => {
    vi.useFakeTimers();
    try {
      const el = document.createElement('a');
      flashLaunch(el);
      expect(el).toHaveAttribute('data-launched');
      vi.advanceTimersByTime(LAUNCH_MS);
      expect(el).not.toHaveAttribute('data-launched');
      expect(() => flashLaunch(null)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the styles that answer a hand (window.css)', () => {
  const css = stripComments(read('../src/styles/window.css'));

  it('shows the window mark only while Shift is held over a row, in place of the row’s meta', () => {
    expect(css).toMatch(/\.rail__window\s*\{[^}]*opacity:\s*0/);
    expect(css).toMatch(
      /html\[data-shift\]\s+\.rail__item:is\(:hover,\s*:focus-visible\)\s+\.rail__window\s*\{[^}]*opacity:\s*1/,
    );
    expect(css).toMatch(/html\[data-shift\][^{]*\.rail__meta\s*\{[^}]*opacity:\s*0/);
  });

  it('uses the motion tokens, never a literal duration, for what answers a hand', () => {
    const rail = css.slice(css.indexOf('.rail__window'), css.indexOf('.msg[data-flash]'));
    expect(rail).not.toMatch(/\b\d+(\.\d+)?m?s\b/);
    expect(rail).toMatch(/var\(--d-micro\)/);
    expect(rail).toMatch(/var\(--d-medium\)/);
  });

  it('has a Reduced motion answer for each movement: a held shade, a static ring, an instant line', () => {
    // The launch: the nudge is a keyframe (stopped by Reduced motion); the shade is a plain colour that stays.
    expect(css).toMatch(/\.rail__item\[data-launched\]\s*\{[^}]*background:\s*rgb\(var\(--ink-rgb\)/);
    expect(css).toMatch(/\.rail__item\[data-launched\]\s+\.rail__window\s*\{[^}]*opacity:\s*1/);
    // The ring on a message: the animation is dropped and the ring simply stays while it is marked.
    expect(css).toMatch(
      /:root\[data-motion='reduced'\]\s+\.msg\[data-flash\]\s*\{[^}]*outline-color:\s*rgb\(var\(--ink-rgb\)[^}]*animation:\s*none/,
    );
  });

  it('reads the material tokens only: no literal colour, and none of the older fg, mute, chalk or edge names', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d/i);
    expect(css).not.toMatch(/var\(--(fg|mute|chalk|edge|lift|void)/);
  });

  it('says it in 12 px, with a token, and never in violet', () => {
    expect(css).toMatch(/\.thread__also\s*\{[^}]*font-size:\s*var\(--t-meta\)/);
    expect(css).not.toMatch(/signal/);
  });
});
