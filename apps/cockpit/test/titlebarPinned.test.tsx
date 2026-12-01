/**
 * TB2: the title bar keeps Search and the bell at every width, and names where you are on a phone.
 *
 * At 390 px a chip reading "1 pane" took the room of Search and the bell, and at 834 a long thread name pushed
 * everything into "More"; the bar never named the thread on a phone. Search and the bell now sit outside the
 * overflow (so nothing can fold them), the panes chip is an overflow item after them, the crumbs give way first,
 * and under 600 px the wordmark goes and the last crumb takes its place. jsdom has no layout, so the widths are
 * read from the stylesheet and the order from the DOM.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: vi.fn(() => () => undefined) }));

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { Titlebar } from '../src/shell/Titlebar';
import { preloadLazyHosts } from '../src/ui/lazyHost';
import { useWorkspace } from '../src/workspace/store';

const CRUMBS = [
  { label: 'Kingsford depot retrofit', to: '/n/nbk_1' },
  { label: 'Sodium-ion or LFP for the depot buffer?' },
];

async function mount() {
  const root = createRootRoute({ component: () => <Titlebar crumbs={CRUMBS} /> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/'] }) });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <RouterProvider router={router} />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Quick settings' });
  return view;
}

beforeEach(async () => {
  vi.mocked(api.get).mockRejectedValue(new Error('Core is away'));
  await preloadLazyHosts();
});
afterEach(() => {
  act(() => useWorkspace.setState({ closed: [] }));
  queryClient.clear();
});

const css = readFileSync(join(__dirname, '../src/styles/shell.css'), 'utf8');

describe('the title bar', () => {
  it('draws Search and the bell as the lead of the overflow, so no width can fold them into More', async () => {
    await mount();
    const search = screen.getByRole('button', { name: 'Search or run a command' });
    const bell = screen.getByRole('button', { name: /^Notifications/ });
    for (const el of [search, bell]) {
      expect(el.closest('[data-bar-lead]'), el.getAttribute('aria-label') ?? '').not.toBeNull();
      expect(el.closest('[data-bar-item]')).toBeNull();
    }
    // The buttons that do fold are in the overflow.
    expect(screen.getByRole('button', { name: 'Quick settings' }).closest('.ap-bar__flex')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Open the guide' }).closest('.ap-bar__flex')).not.toBeNull();
  });

  it('puts the panes chip after Search and the bell, as an item that can fold, and says where it goes in More', async () => {
    act(() => useWorkspace.setState({ closed: ['activity'] }));
    await mount();
    const search = screen.getByRole('button', { name: 'Search or run a command' });
    const bell = screen.getByRole('button', { name: /^Notifications/ });
    const chip = screen.getByRole('button', { name: /pane/ });
    expect(chip.closest('[data-bar-item="panes"]')).not.toBeNull();
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(search, bell)).toBe(true);
    expect(follows(bell, chip)).toBe(true);
  });

  it('keeps room for Search, the bell and the More button, and lets the crumbs give way first', () => {
    expect(css).toMatch(/\.titlebar__actions\s*\{[^}]*min-width:\s*calc\(3 \* max\(32px,\s*var\(--hit/);
    expect(css).toMatch(/\.crumbs\s*\{[^}]*flex:\s*0 1 auto[^}]*min-width:\s*0/);
    // The old rule that hid the crumbs on every small window is gone.
    expect(css).not.toMatch(/@media \(max-width: 820px\)\s*\{[^@]*\.crumbs\s*\{\s*display:\s*none/);
  });

  it('on a phone drops the wordmark and shows the last crumb alone, in the room the actions leave', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 600px)'));
    expect(phone).toMatch(/\.titlebar \.wordmark\s*\{\s*display:\s*none/);
    expect(phone).toMatch(
      /\.crumbs__item:not\(:last-child\),\s*\.titlebar \.crumbs__sep\s*\{\s*display:\s*none/,
    );
  });

  it('still names the app for a screen reader when the wordmark is gone', async () => {
    await mount();
    expect(screen.getByRole('link', { name: /^NVX Ancile/ })).toBeInTheDocument();
    expect(screen.getByText('Sodium-ion or LFP for the depot buffer?')).toBeInTheDocument();
  });
});
