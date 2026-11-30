/**
 * ------------------------------------------------------------------
 *  Title    |  Settings and Memory keep their view in the address
 *  Ref      |  ROADMAP W1 · lib/useFilters.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  /settings/models?q=key finds the setting again after a
 *           |  reload; /admin/memory?tab=history and ?file=USER.md
 *           |  (the link a receipt already made) open on that tab and
 *           |  that file. Choosing a tab or a file writes it back,
 *           |  replacing the entry.
 *  How      |  The real screens against the real router (memory
 *           |  history) in the app's codec; Core stood in for.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  const ok = () => Promise.resolve({});
  return {
    ...real,
    api: { get: vi.fn(ok), post: vi.fn(ok), put: vi.fn(ok), patch: vi.fn(ok), del: vi.fn(ok) },
  };
});
vi.mock('../src/lib/sse', () => ({ openStream: () => () => undefined }));
// A search in Settings draws every group at once; the groups that read Core are not under test here.
vi.mock('../src/auto/CheckReviewers', () => ({ CheckReviewers: () => <p>Check reviewers</p> }));
vi.mock('../src/claudecode/ClaudeCodeGroup', () => ({ ClaudeCodeGroup: () => <p>Claude Code</p> }));
vi.mock('../src/credentials/ApiKeys', () => ({ ApiKeysGroup: () => <p>API keys</p> }));
vi.mock('../src/decisions/DecisionsGroup', () => ({ DecisionsGroup: () => <p>Decisions</p> }));
vi.mock('../src/desktop/DesktopGroup', () => ({ DesktopGroup: () => <p>Desktop</p> }));
vi.mock('../src/lab/LabGroup', () => ({ LabGroup: () => <p>Lab</p> }));
vi.mock('../src/privacy/PrivateNotebooksGroup', () => ({
  PrivateNotebooksGroup: () => <p>Private notebooks</p>,
}));
vi.mock('../src/sources/SourcesGroup', () => ({ SourcesGroup: () => <p>Sources</p> }));
vi.mock('../src/telemetry/ShareStats', () => ({ PrivacyGroup: () => <p>Privacy</p> }));
vi.mock('../src/usage/UsageView', () => ({ UsageGroup: () => <p>Usage</p> }));
vi.mock('../src/routes/settings/StorageGroup', () => ({ StorageGroup: () => <p>Storage</p> }));
vi.mock('../src/routes/settings/Keyboard', () => ({ ShortcutsList: () => <p>Shortcuts</p> }));

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { parseSearch, stringifySearch, validateFilters } from '../src/lib/viewState';
import { useMemoryUi } from '../src/memory/api';
import { MemoryScreen } from '../src/memory/MemoryScreen';
import { SettingsScreen } from '../src/routes/settings/Settings';

const get = vi.mocked(api.get);

function at(path: string, route: string, Body: () => ReactNode) {
  const root = createRootRoute();
  const leaf = createRoute({
    getParentRoute: () => root,
    path: route,
    validateSearch: validateFilters,
    component: Body,
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree: root.addChildren([leaf]), history, parseSearch, stringifySearch });
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <RouterProvider router={router} />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  return { router, history, href: () => router.history.location.href };
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  queryClient.clear();
  useMemoryUi.setState({ tab: 'files', path: null });
});
afterEach(() => queryClient.clear());

describe('Settings', () => {
  it('opens with the search words the address carries, and shows the rows that match', async () => {
    at('/settings/look?q=zoom', '/settings/$group', SettingsScreen);
    const box = (await screen.findByLabelText('Search settings')) as HTMLInputElement;
    expect(box.value).toBe('zoom');
    expect(await screen.findByText(/Results for “zoom”/)).toBeInTheDocument();
  });

  it('typing writes the words into the address after a pause, replacing the entry', async () => {
    const p = at('/settings/look', '/settings/$group', SettingsScreen);
    const box = await screen.findByLabelText('Search settings');
    const length = p.history.length;
    fireEvent.change(box, { target: { value: 'k' } });
    fireEvent.change(box, { target: { value: 'ke' } });
    fireEvent.change(box, { target: { value: 'key' } });
    expect((box as HTMLInputElement).value).toBe('key');
    await waitFor(() => expect(p.href()).toBe('/settings/look?q=key'), { timeout: 2000 });
    expect(p.history.length).toBe(length);
    // Clearing it with Escape takes it out again.
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(p.href()).toBe('/settings/look'), { timeout: 2000 });
  });
});

describe('Memory', () => {
  beforeEach(() => {
    get.mockImplementation(async (path: string) => {
      if (path === '/memory/settings') return { capture: 'auto_confident', passive: true };
      if (path === '/memory/files')
        return {
          items: [
            {
              path: 'USER.md',
              title: 'About you',
              kind: 'user',
              entries: 2,
              auto: false,
              updated_at: '2026-10-20T00:00:00.000Z',
            },
          ],
        };
      if (path.startsWith('/memory/proposals')) return { items: [], pending: 0 };
      if (path.startsWith('/memory/files/USER.md'))
        return { path: 'USER.md', content: '', version: 'abc', entries: [] };
      return { items: [] };
    });
  });

  // The page's own tabs (an open file has tabs of its own).
  const tab = (name: RegExp) =>
    within(screen.getByRole('tablist', { name: 'Memory' })).getByRole('tab', { name });

  it('opens on the tab the address names', async () => {
    at('/admin/memory?tab=history', '/admin/$section', MemoryScreen);
    await waitFor(() => expect(tab(/History/)).toHaveAttribute('aria-selected', 'true'));
    expect(tab(/Files/)).toHaveAttribute('aria-selected', 'false');
  });

  it('choosing a tab writes it into the address, Files (the default) leaves it', async () => {
    const p = at('/admin/memory', '/admin/$section', MemoryScreen);
    await screen.findByRole('tablist', { name: 'Memory' });
    const length = p.history.length;
    fireEvent.click(tab(/Inbox/));
    await waitFor(() => expect(p.href()).toBe('/admin/memory?tab=inbox'));
    fireEvent.click(tab(/Files/));
    await waitFor(() => expect(p.href()).toBe('/admin/memory'));
    expect(p.history.length).toBe(length);
  });

  it('a link to a file (the one a receipt makes) opens on the Files tab with that file', async () => {
    // The store holds some other tab from an earlier visit: the link wins.
    useMemoryUi.setState({ tab: 'history', path: null });
    const p = at('/admin/memory?file=USER.md', '/admin/$section', MemoryScreen);
    await waitFor(() => expect(tab(/Files/)).toHaveAttribute('aria-selected', 'true'));
    expect(useMemoryUi.getState().path).toBe('USER.md');
    expect(p.href()).toBe('/admin/memory?file=USER.md');
  });

  it('a file chosen in the list goes into the address', async () => {
    const p = at('/admin/memory', '/admin/$section', MemoryScreen);
    await screen.findByRole('tablist', { name: 'Memory' });
    act(() => useMemoryUi.getState().open('USER.md'));
    await waitFor(() => expect(p.href()).toBe('/admin/memory?file=USER.md'));
    // Leaving the Files tab leaves the file behind: the address names the tab instead.
    fireEvent.click(tab(/History/));
    await waitFor(() => expect(p.href()).toBe('/admin/memory?tab=history'));
  });

  it('a tab it does not know is the default', async () => {
    at('/admin/memory?tab=banana', '/admin/$section', MemoryScreen);
    await screen.findByRole('tablist', { name: 'Memory' });
    await waitFor(() => expect(tab(/Files/)).toHaveAttribute('aria-selected', 'true'));
  });

  it('a tab chosen on an earlier visit is in the address when the page opens again', async () => {
    useMemoryUi.setState({ tab: 'inbox', path: null });
    const p = at('/admin/memory', '/admin/$section', MemoryScreen);
    await waitFor(() => expect(p.href()).toBe('/admin/memory?tab=inbox'));
  });
});
