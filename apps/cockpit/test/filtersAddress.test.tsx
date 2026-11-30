/**
 * ------------------------------------------------------------------
 *  Title    |  Filters in the address
 *  Ref      |  ROADMAP W1 · lib/useFilters.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A page's filters survive a reload, Back and Forward and
 *           |  travel in a link. Changing one replaces the history
 *           |  entry, so a search typed letter by letter is one entry,
 *           |  not nine, and Back leaves the page.
 *  How      |  The hooks and the Logs and Traces pages against the real
 *           |  router (memory history) in the app's codec.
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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: vi.fn(() => () => undefined) }));

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { openStream } from '../src/lib/sse';
import { useFilters, useTextFilter } from '../src/lib/useFilters';
import { parseSearch, stringifySearch, validateFilters } from '../src/lib/viewState';
import { LogsScreen } from '../src/ops/LogsScreen';
import { TracesScreen } from '../src/ops/TracesScreen';

const get = vi.mocked(api.get);

const searchOf = (href: string) => parseSearch(href.includes('?') ? href.slice(href.indexOf('?')) : '');

/** A panel on a page of its own in the app's codec, with the real router and its history (the address is only a stand-in). */
function page(path: string, Body: () => ReactNode) {
  const root = createRootRoute();
  const section = createRoute({
    getParentRoute: () => root,
    path: '/admin/$section',
    validateSearch: validateFilters,
    component: Body,
  });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <p>Home</p> });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({
    routeTree: root.addChildren([home, section]),
    history,
    parseSearch,
    stringifySearch,
  });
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
  get.mockReset();
  vi.mocked(openStream).mockClear();
});
afterEach(() => queryClient.clear());

describe('a search box', () => {
  function Box() {
    const [q, setQ] = useTextFilter('q', 25);
    return <input aria-label="box" value={q} onChange={(e) => setQ(e.target.value)} />;
  }
  const box = () => screen.getByLabelText('box') as HTMLInputElement;
  const type = (v: string) => fireEvent.change(box(), { target: { value: v } });

  it('answers at once, and the address follows when typing pauses, as one replaced entry', async () => {
    const p = page('/admin/logs', Box);
    await screen.findByLabelText('box');
    const length = p.history.length;
    for (const v of ['t', 'ti', 'tim', 'time', 'timeo']) type(v);
    expect(box().value).toBe('timeo');
    // Nothing has been written while the typing goes on.
    expect(p.href()).toBe('/admin/logs');
    await waitFor(() => expect(p.href()).toBe('/admin/logs?q=timeo'));
    expect(p.history.length).toBe(length);
  });

  it('opens with the words the address carries', async () => {
    page('/admin/logs?q=two%20words', Box);
    await screen.findByLabelText('box');
    expect(box().value).toBe('two words');
  });

  it('clearing the box takes it out of the address', async () => {
    const p = page('/admin/logs?q=old', Box);
    await screen.findByLabelText('box');
    type('');
    await waitFor(() => expect(p.href()).toBe('/admin/logs'));
  });

  it('follows the address when it changes under it (Back, a pasted link)', async () => {
    const p = page('/admin/logs?q=first', Box);
    await screen.findByLabelText('box');
    await act(async () => {
      await p.router.navigate({
        to: '/admin/$section',
        params: { section: 'logs' },
        search: { q: 'second' },
      });
    });
    await waitFor(() => expect(box().value).toBe('second'));
  });
});

describe('Back and Forward with a filter typed in between', () => {
  function Both() {
    const [q, setQ] = useTextFilter('q', 25);
    const { filters, set } = useFilters();
    return (
      <div>
        <input aria-label="box" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" onClick={() => set({ level: 'error' })}>
          Errors
        </button>
        <output data-testid="level">{filters.level ?? 'none'}</output>
      </div>
    );
  }

  it('Back goes to the page before, Forward returns with the words and the level', async () => {
    const root = createRootRoute();
    const logs = createRoute({
      getParentRoute: () => root,
      path: '/admin/$section',
      validateSearch: validateFilters,
      component: Both,
    });
    const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <p>Home</p> });
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const router = createRouter({
      routeTree: root.addChildren([home, logs]),
      history,
      parseSearch,
      stringifySearch,
    });
    render(<RouterProvider router={router} />);
    await screen.findByText('Home');
    await act(async () => {
      await router.navigate({ to: '/admin/$section', params: { section: 'logs' } });
    });
    const box = (await screen.findByLabelText('box')) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'timeout' } });
    fireEvent.click(screen.getByRole('button', { name: 'Errors' }));
    await waitFor(() =>
      expect(searchOf(router.history.location.href)).toEqual({ q: 'timeout', level: 'error' }),
    );

    await act(async () => {
      history.back();
      await router.load();
    });
    await screen.findByText('Home');

    await act(async () => {
      history.forward();
      await router.load();
    });
    expect(((await screen.findByLabelText('box')) as HTMLInputElement).value).toBe('timeout');
    expect(screen.getByTestId('level')).toHaveTextContent('error');
  });
});

describe('Settings → Health → Logs', () => {
  const emptyPage = { items: [], next_cursor: null, facets: { services: [], components: [] } };
  const queriesFor = () => get.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/logs?'));

  beforeEach(() => {
    get.mockImplementation(async () => emptyPage);
  });

  it('opens on the view the address describes: level, time window, search, and no live follow', async () => {
    page('/admin/logs?level=error&since=24h&find=timeout&follow=0', LogsScreen);
    await waitFor(() => expect(queriesFor().length).toBeGreaterThan(0));
    const q = queriesFor()[0] as string;
    expect(q).toContain('level=error');
    expect(q).toContain('q=timeout');
    expect(screen.getByRole('radio', { name: 'Errors' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Day' })).toBeChecked();
    expect((screen.getByLabelText('Search the logs') as HTMLInputElement).value).toBe('timeout');
    expect(screen.getByRole('switch', { name: 'Follow live' })).not.toBeChecked();
    // follow=0: no live stream is opened.
    expect(openStream).not.toHaveBeenCalled();
  });

  it('follows live unless told not to, and ?follow=1 says the same as saying nothing', async () => {
    page('/admin/logs?level=error&follow=1', LogsScreen);
    await waitFor(() => expect(openStream).toHaveBeenCalled());
    expect(screen.getByRole('switch', { name: 'Follow live' })).toBeChecked();
  });

  it('each choice goes into the address, replacing the entry; the defaults leave it', async () => {
    const p = page('/admin/logs', LogsScreen);
    await screen.findByRole('radio', { name: 'Errors' });
    const length = p.history.length;

    fireEvent.click(screen.getByRole('radio', { name: 'Errors' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs?level=error'));
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs?level=error&since=7d'));
    fireEvent.click(screen.getByRole('switch', { name: 'Follow live' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs?level=error&since=7d&follow=0'));
    // Back to the defaults: Info, an hour, live. The address is bare again.
    fireEvent.click(screen.getByRole('radio', { name: 'Info' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Hour' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Follow live' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs'));
    expect(p.history.length).toBe(length);
  });

  it('a value it does not know is the default, not an error', async () => {
    page('/admin/logs?level=loud&since=forever&follow=maybe', LogsScreen);
    await screen.findByRole('radio', { name: 'Info' });
    expect(screen.getByRole('radio', { name: 'Info' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Hour' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Follow live' })).toBeChecked();
  });

  it('keeps the trace it was opened from while a filter changes', async () => {
    const p = page('/admin/logs?trace=abc123def456', LogsScreen);
    await screen.findByText(/Lines from trace/);
    fireEvent.click(screen.getByRole('radio', { name: 'Errors' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs?trace=abc123def456&level=error'));
    fireEvent.click(screen.getByRole('button', { name: 'Show every trace' }));
    await waitFor(() => expect(p.href()).toBe('/admin/logs?level=error'));
  });
});

describe('Settings → Health → Runs and traces', () => {
  const trace = (id: string) => ({
    trace_id: id,
    name: `Trace ${id}`,
    start_at: new Date().toISOString(),
    duration_ms: 12,
    spans: 3,
    status: 'ok',
    run_id: null,
  });

  beforeEach(() => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/traces?')) return { items: [trace('aaa'), trace('bbb')] };
      // The picked trace's own page is not under test here.
      throw new Error('not under test');
    });
  });

  it('opens on errors only and the search the address carries', async () => {
    page('/admin/traces?status=error&find=model', TracesScreen);
    await waitFor(() =>
      expect(
        get.mock.calls.some((c) => String(c[0]).includes('errors=1') && String(c[0]).includes('q=model')),
      ).toBe(true),
    );
    expect((screen.getByLabelText('Find a trace') as HTMLInputElement).value).toBe('model');
  });

  it('errors only and the picked trace go into the address', async () => {
    const p = page('/admin/traces', TracesScreen);
    fireEvent.click(await screen.findByRole('switch', { name: 'Only traces with errors' }));
    await waitFor(() => expect(p.href()).toBe('/admin/traces?status=error'));
    fireEvent.click(await screen.findByRole('button', { name: /Trace bbb/ }));
    await waitFor(() => expect(p.href()).toBe('/admin/traces?status=error&trace=bbb'));
  });

  it('the trace in the address is the one shown', async () => {
    page('/admin/traces?trace=bbb', TracesScreen);
    const item = await screen.findByRole('button', { name: /Trace bbb/ });
    // UO1f: the row (a ListRow) carries the active state; its button says so to assistive tech.
    await waitFor(() => expect(item).toHaveAttribute('aria-current', 'true'));
  });
});
