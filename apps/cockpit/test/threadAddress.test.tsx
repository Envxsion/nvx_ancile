/**
 * ------------------------------------------------------------------
 *  Title    |  A thread's view lives in its address
 *  Ref      |  ROADMAP W1 · thread/threadUrl.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  /t/<id>?panel=sources&m=<message>: a reload, Back,
 *           |  Forward and a copied link land on the same tab of the
 *           |  side panel and the same message, which scrolls into
 *           |  view and is marked once.
 *  How      |  The hook against the real router (memory history) and
 *           |  the real UI store; then the real thread screen given
 *           |  the message the address names.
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
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: () => () => {} }));

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { parseSearch, stringifySearch, validateThreadSearch } from '../src/lib/viewState';
import { useUi } from '../src/state/ui';
import { FLASH_MS, ThreadView } from '../src/thread/ThreadView';
import { useThreadViewUrl } from '../src/thread/threadUrl';

const get = vi.mocked(api.get);

/** The hook on a page of its own, in the app's codec, with what it reports on screen. */
function mount(path: string) {
  const root = createRootRoute();
  let remember: (id: string) => void = () => undefined;
  function Probe() {
    const v = useThreadViewUrl('thr_1');
    remember = v.rememberMessage;
    return <output data-testid="message">{v.message ?? ''}</output>;
  }
  const thread = createRoute({
    getParentRoute: () => root,
    path: '/t/$threadId',
    validateSearch: validateThreadSearch,
    component: Probe,
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({
    routeTree: root.addChildren([thread]),
    history,
    parseSearch,
    stringifySearch,
  });
  render(<RouterProvider router={router} />);
  return {
    router,
    history,
    href: () => router.history.location.href,
    message: () => screen.getByTestId('message').textContent,
    remember: (id: string) => act(() => remember(id)),
  };
}

beforeEach(() => {
  useUi.setState({ drawerTab: 'sources', drawerOpen: true, drawerTabAt: 0 });
  // The router scrolls to the top on a new page; jsdom has no scrollTo.
  window.scrollTo = vi.fn();
});
afterEach(() => queryClient.clear());

describe('the side panel’s tab', () => {
  it('opens the tab the address names, and keeps it through the thread’s own reset', async () => {
    useUi.setState({ drawerTab: 'sources', drawerOpen: false });
    const t = mount('/t/thr_1?panel=notes');
    await screen.findByTestId('message');
    expect(useUi.getState().drawerTab).toBe('notes');
    expect(useUi.getState().drawerOpen).toBe(true);
    // Opening a thread resets the tab to the setting, unless one was just asked for.
    act(() => useUi.getState().resetDrawerTab());
    expect(useUi.getState().drawerTab).toBe('notes');
    expect(t.href()).toBe('/t/thr_1?panel=notes');
  });

  it('writes a tab someone chooses into the address, replacing the entry', async () => {
    const t = mount('/t/thr_1');
    await screen.findByTestId('message');
    const length = t.history.length;
    act(() => useUi.getState().openDrawer('evidence'));
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?panel=evidence'));
    act(() => useUi.getState().openDrawer('tree'));
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?panel=tree'));
    expect(t.history.length).toBe(length);
  });

  it('writes nothing for a tab chosen earlier in the session: a plain address stays plain', async () => {
    useUi.setState({ drawerTab: 'evidence', drawerTabAt: Date.now() - 60_000 });
    const t = mount('/t/thr_1');
    await screen.findByTestId('message');
    await act(async () => {});
    expect(t.href()).toBe('/t/thr_1');
  });

  it('takes ?panel= out of the address when the panel is closed', async () => {
    const t = mount('/t/thr_1?panel=sources');
    await screen.findByTestId('message');
    expect(useUi.getState().drawerOpen).toBe(true);
    act(() => useUi.getState().toggleDrawer());
    await waitFor(() => expect(t.href()).toBe('/t/thr_1'));
  });

  it('does not close what the address has just opened, even when the panel was closed before', async () => {
    useUi.setState({ drawerOpen: false });
    const t = mount('/t/thr_1?panel=tree');
    await screen.findByTestId('message');
    await act(async () => {});
    expect(useUi.getState().drawerOpen).toBe(true);
    expect(t.href()).toBe('/t/thr_1?panel=tree');
  });

  it('Back and Forward move the tab with the address', async () => {
    const t = mount('/t/thr_1?panel=sources');
    await screen.findByTestId('message');
    await act(async () => {
      await t.router.navigate({
        to: '/t/$threadId',
        params: { threadId: 'thr_1' },
        search: { panel: 'tree' },
      });
    });
    await waitFor(() => expect(useUi.getState().drawerTab).toBe('tree'));
    await act(async () => {
      t.history.back();
      await t.router.load();
    });
    await waitFor(() => expect(useUi.getState().drawerTab).toBe('sources'));
    await act(async () => {
      t.history.forward();
      await t.router.load();
    });
    await waitFor(() => expect(useUi.getState().drawerTab).toBe('tree'));
  });

  it('ignores a tab it does not know', async () => {
    useUi.setState({ drawerTab: 'notes', drawerOpen: true });
    mount('/t/thr_1?panel=banana');
    await screen.findByTestId('message');
    expect(useUi.getState().drawerTab).toBe('notes');
  });
});

describe('the selected message', () => {
  it('reports the message the address names', async () => {
    const t = mount('/t/thr_1?m=msg_5');
    await screen.findByTestId('message');
    expect(t.message()).toBe('msg_5');
  });

  it('reports nothing for an id that is not a plain identifier', async () => {
    const t = mount('/t/thr_1?m=..%2F..');
    await screen.findByTestId('message');
    expect(t.message()).toBe('');
  });

  it('writes a message selected here into the address, and does not report it back (no jump to what you just clicked)', async () => {
    const t = mount('/t/thr_1');
    await screen.findByTestId('message');
    const length = t.history.length;
    t.remember('msg_7');
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?m=msg_7'));
    expect(t.message()).toBe('');
    t.remember('msg_8');
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?m=msg_8'));
    expect(t.history.length).toBe(length);
  });

  it('keeps the panel when it writes the message, and the message when the panel changes', async () => {
    const t = mount('/t/thr_1?panel=notes');
    await screen.findByTestId('message');
    t.remember('msg_7');
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?panel=notes&m=msg_7'));
    act(() => useUi.getState().openDrawer('evidence'));
    await waitFor(() => expect(t.href()).toBe('/t/thr_1?panel=evidence&m=msg_7'));
  });

  it('reports a message from the address again when it points somewhere new (a link, Back)', async () => {
    const t = mount('/t/thr_1');
    await screen.findByTestId('message');
    t.remember('msg_7');
    await waitFor(() => expect(t.href()).toContain('m=msg_7'));
    await act(async () => {
      await t.router.navigate({
        to: '/t/$threadId',
        params: { threadId: 'thr_1' },
        search: { m: 'msg_2' },
      });
    });
    await waitFor(() => expect(t.message()).toBe('msg_2'));
  });
});

/* ---- The screen: scroll to it, select it, mark it once ------------------------ */

const wireMessage = (i: number) => ({
  id: `m${i}`,
  thread_id: 't1',
  parent_id: i ? `m${i - 1}` : null,
  role: i % 2 ? 'assistant' : 'user',
  model_id: i % 2 ? 'offline/echo' : null,
  requested_model_id: null,
  status: 'complete',
  edit_of_id: null,
  provenance: {},
  usage: null,
  run_id: null,
  trace_id: '0'.repeat(32),
  created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  parts: [{ type: 'text', text: `Words of message ${i}.` }],
});

function threadOf(n: number) {
  const messages = Array.from({ length: n }, (_, i) => wireMessage(i));
  return {
    thread: {
      id: 't1',
      title: 'T',
      notebook_id: null,
      active_head_id: null,
      settings: {},
      pinned_at: null,
      archived_at: null,
      created_at: '',
      updated_at: '',
    },
    head_id: messages.at(-1)?.id ?? null,
    messages,
    active_run: null,
    total: n,
    start: 0,
    has_more: false,
  };
}

describe('the thread screen given the message the address names', () => {
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-mid="${id}"]`);
  const article = (id: string) => row(id)?.querySelector<HTMLElement>('article.msg') ?? null;

  type Props = { urlMessage?: string; onSelectMessage?: (id: string) => void };

  /** The screen on a page of the real router (it reads the address and has links). */
  function screenAt(props: Props) {
    let setProps: (p: Props) => void = () => undefined;
    function Host() {
      const [p, set] = useState(props);
      setProps = set;
      return (
        <QueryClientProvider client={queryClient}>
          <Tooltip.Provider>
            <ThreadView threadId="t1" {...p} />
          </Tooltip.Provider>
        </QueryClientProvider>
      );
    }
    const root = createRootRoute();
    const index = createRoute({ getParentRoute: () => root, path: '/', component: Host });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
      parseSearch,
      stringifySearch,
    });
    get.mockImplementation(async (p: string) =>
      p.startsWith('/threads/t1/path') ? threadOf(14) : { items: [], next_cursor: null },
    );
    const r = render(<RouterProvider router={router} />);
    return { ...r, again: (p: Props) => act(() => setProps(p)) };
  }

  beforeEach(() => {
    get.mockReset();
    useUi.setState({ demo: false });
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('scrolls to it, selects it, marks it, and the mark goes after a moment', async () => {
    const { findByRole } = screenAt({ urlMessage: 'm3' });
    await findByRole('list', { name: 'Conversation' });
    await waitFor(() => expect(article('m3')).toHaveAttribute('data-flash'));
    expect(article('m3')).toHaveAttribute('data-selected');
    expect(article('m4')).not.toHaveAttribute('data-flash');
    // It was brought into view, in the middle of the screen.
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'center' }));
    // Once: the ring is there for a moment and then it is gone.
    await waitFor(() => expect(article('m3')).not.toHaveAttribute('data-flash'), {
      timeout: FLASH_MS + 1500,
    });
    expect(article('m3')).toHaveAttribute('data-selected');
  }, 10_000);

  it('does not mark anything when the address names no message', async () => {
    const { findByRole } = screenAt({});
    await findByRole('list', { name: 'Conversation' });
    await act(async () => {});
    expect(document.querySelector('[data-flash]')).toBeNull();
  });

  it('does not mark again when the screen redraws with the same message', async () => {
    const { findByRole, again } = screenAt({ urlMessage: 'm3' });
    await findByRole('list', { name: 'Conversation' });
    await waitFor(() => expect(article('m3')).toHaveAttribute('data-flash'));
    await waitFor(() => expect(article('m3')).not.toHaveAttribute('data-flash'), {
      timeout: FLASH_MS + 1500,
    });
    again({ urlMessage: 'm3' });
    await act(async () => {});
    expect(article('m3')).not.toHaveAttribute('data-flash');
  }, 10_000);

  it('tells the address when a message is selected here', async () => {
    const selected = vi.fn();
    const { findByRole } = screenAt({ onSelectMessage: selected });
    await findByRole('list', { name: 'Conversation' });
    const a = article('m5') as HTMLElement;
    fireEvent.pointerDown(a);
    expect(selected).toHaveBeenCalledWith('m5');
    expect(a).toHaveAttribute('data-selected');
  });
});
