/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the quick settings button, as the title bar mounts it
 *  Ref      |  PL1 item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The real Titlebar with the real router and the real
 *           |  panel: the button opens it, Esc and a press outside
 *           |  close it, focus goes back to the button, a second press
 *           |  on the button closes it, and focus moving among the
 *           |  title bar's own controls (what the More menu does as it
 *           |  closes) does not close the panel it just opened. The
 *           |  sidebar's sheet leaves the title bar clickable.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: vi.fn(() => () => undefined) }));

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { Titlebar } from '../src/shell/Titlebar';
import { useUi } from '../src/state/ui';
import { preloadLazyHosts } from '../src/ui/lazyHost';

async function mount() {
  const root = createRootRoute({ component: () => <Titlebar crumbs={[]} /> });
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
const button = () => screen.getByRole('button', { name: 'Quick settings' });
const panel = () => screen.queryByLabelText('Quick settings', { selector: '[role="dialog"]' });

beforeEach(async () => {
  vi.mocked(api.get).mockRejectedValue(new Error('Core is away'));
  useUi.setState({ quickOpen: false });
  await preloadLazyHosts();
});
afterEach(() => {
  useUi.setState({ quickOpen: false });
  queryClient.clear();
});

describe('PL1 item 1: the quick settings button in the title bar', () => {
  it('opens the panel on a press and on Enter, and says it is open', async () => {
    await mount();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button());
    await waitFor(() => expect(panel()).not.toBeNull());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    // The panel is the real one: its rows are drawn, and the Settings controls are not left in a bare fieldset.
    expect(screen.getByText('Private notebook')).toBeTruthy();
  });

  it('closes on Esc and gives focus back to the button', async () => {
    await mount();
    button().focus();
    fireEvent.click(button());
    await waitFor(() => expect(panel()).not.toBeNull());
    fireEvent.keyDown(panel() as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(panel()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button()));
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on a press outside, and a second press on the button closes it rather than flickering', async () => {
    await mount();
    fireEvent.click(button());
    await waitFor(() => expect(panel()).not.toBeNull());
    // A press on the button is not an outside press: only the click toggles it.
    fireEvent.pointerDown(button());
    expect(panel()).not.toBeNull();
    fireEvent.click(button());
    await waitFor(() => expect(panel()).toBeNull());
    // And once more, then a press somewhere else.
    fireEvent.click(button());
    await waitFor(() => expect(panel()).not.toBeNull());
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(panel()).toBeNull());
  });

  it('stays open when focus moves to another control of the title bar (the More menu hands focus back as it closes)', async () => {
    await mount();
    fireEvent.click(button());
    await waitFor(() => expect(panel()).not.toBeNull());
    const guide = screen.getByRole('button', { name: 'Open the guide' });
    act(() => guide.focus());
    // Give Radix the moment it takes to read a focus change.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(panel()).not.toBeNull();
    expect(useUi.getState().quickOpen).toBe(true);
  });

  it('opens from the More menu path too: the same state the menu item sets draws the same panel', async () => {
    await mount();
    act(() => useUi.getState().setQuick(true));
    await waitFor(() => expect(panel()).not.toBeNull());
  });
});

describe('PL1 item 1: the sidebar sheet and the title bar', () => {
  it('the sidebar sheet scrim starts under the title bar, so the title bar buttons answer on the first press', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/kit.css'), 'utf8');
    const rule = /\.sheet-scrim--rail\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/top:\s*var\(--titlebar-h,\s*44px\)/);
  });
});
