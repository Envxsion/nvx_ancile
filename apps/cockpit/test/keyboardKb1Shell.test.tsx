/**
 * KB1 (Free), in the window: Ctrl+1 to 9 open pinned items (a number with nothing pinned says so), the recent
 * list follows you about, Ctrl+Tab (or the browser's Alt+Q) opens the switcher holding the right key, and F6
 * moves focus round the parts of the window that are there.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn(), path: '/t/thr_a' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: nav.path } }),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { KB1_BROWSER } from '../src/keys/browser';
import { installKeys } from '../src/keys/dispatch';
import { readRecent } from '../src/keys/places';
import { setBrowserSafe } from '../src/keys/registry';
import { useSwitcher } from '../src/keys/switcherState';
import { useKeyboardNav } from '../src/keys/useKeyboardNav';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { useNotify } from '../src/state/notify';

const press = (init: KeyboardEventInit & { key: string }) => fireEvent.keyDown(document.body, init);
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

let off: () => void = () => undefined;

beforeEach(() => {
  nav.navigate.mockClear();
  nav.path = '/t/thr_a';
  localStorage.clear();
  queryClient.clear();
  useSwitcher.getState().close();
  queryClient.setQueryData(keys.threads, {
    pages: [
      {
        items: [
          { id: 'thr_a', title: 'A', notebookId: null, updatedAt: '2026-10-29T00:00:00Z', branches: 1 },
          {
            id: 'thr_b',
            title: 'B',
            notebookId: null,
            updatedAt: '2026-10-28T00:00:00Z',
            branches: 1,
            pinned: true,
          },
        ],
        next: null,
      },
    ],
    pageParams: [null],
  });
  queryClient.setQueryData(keys.notebooks, [
    { id: 'nbk_1', title: 'N', sources: 0, threads: 0, updatedAt: '2026-10-28T00:00:00Z', pinned: true },
  ]);
  off = installKeys();
});

afterEach(() => {
  off();
  useSwitcher.getState().close();
  localStorage.clear();
});

describe('the keys in the window', () => {
  it('Ctrl+1 and Ctrl+2 open the first two pinned items; a number with nothing pinned says so', async () => {
    renderHook(() => useKeyboardNav(), { wrapper });
    press({ key: '1', ctrlKey: true });
    await waitFor(() =>
      expect(nav.navigate).toHaveBeenLastCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_b' } }),
    );
    press({ key: '2', ctrlKey: true });
    await waitFor(() =>
      expect(nav.navigate).toHaveBeenLastCalledWith({
        to: '/n/$notebookId',
        params: { notebookId: 'nbk_1' },
      }),
    );
    nav.navigate.mockClear();
    press({ key: '3', ctrlKey: true });
    await waitFor(() =>
      expect(useNotify.getState().toasts.some((t) => t.title === 'Nothing is pinned as number 3')).toBe(true),
    );
    expect(nav.navigate).not.toHaveBeenCalled();
  });

  it('keeps the recent list as you move about, and Ctrl+Tab opens the switcher holding Ctrl', async () => {
    const { rerender } = renderHook(() => useKeyboardNav(), { wrapper });
    nav.path = '/t/thr_b';
    rerender();
    await waitFor(() => expect(readRecent().map((p) => p.id)).toEqual(['thr_b', 'thr_a']));
    press({ key: 'Tab', ctrlKey: true });
    expect(useSwitcher.getState()).toMatchObject({ open: true, hold: 'mod' });
  });

  it('Alt+Q (the browser key) opens it holding Alt', () => {
    setBrowserSafe(KB1_BROWSER);
    try {
      renderHook(() => useKeyboardNav(), { wrapper });
      press({ key: 'q', altKey: true });
      expect(useSwitcher.getState()).toMatchObject({ open: true, hold: 'alt' });
    } finally {
      setBrowserSafe({});
    }
  });

  it('F6 moves focus round the parts of the window that are there, and Shift+F6 goes back', async () => {
    document.body.innerHTML = `
      <nav class="rail"><a href="#x">One</a></nav>
      <main id="main" tabindex="-1"><button type="button">Hello</button></main>
      <footer class="statusbar"></footer>`;
    const spy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 50, height: 20 } as DOMRect);
    try {
      renderHook(() => useKeyboardNav(), { wrapper });
      press({ key: 'F6' });
      await waitFor(() => expect(document.activeElement?.className).toBe('rail'));
      press({ key: 'F6' });
      await waitFor(() => expect(document.activeElement?.id).toBe('main'));
      press({ key: 'F6' });
      await waitFor(() => expect(document.activeElement?.className).toBe('statusbar'));
      press({ key: 'F6' });
      await waitFor(() => expect(document.activeElement?.className).toBe('rail'));
      press({ key: 'F6', shiftKey: true });
      await waitFor(() => expect(document.activeElement?.className).toBe('statusbar'));
    } finally {
      spy.mockRestore();
      document.body.innerHTML = '';
    }
  });
});
