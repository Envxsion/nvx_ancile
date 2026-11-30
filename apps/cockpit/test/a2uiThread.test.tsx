// biome-ignore-all lint/suspicious/noExplicitAny: A2UI messages and posts are read as plain JSON
/**
 * XP7a item 3 in the Cockpit: where A2UI comes from. An MCP step whose result is A2UI shows the surface in place of
 * the raw JSON; "Open an A2UI file" (the palette's action) and a drop on the thread put a file's surface in the
 * thread; anything that is not A2UI is told so in plain words; nothing is sent anywhere but Core's own route.
 */
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_IN_LIMITS,
  type A2uiMessage,
  ALL_ACTIONS,
  type Surface,
} from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => null,
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useNotify } from '../src/state/notify';
import {
  openA2uiFromDrop,
  openA2uiFromPicker,
  openA2uiInThread,
  threadOnScreen,
} from '../src/surfaces/a2ui/openFile';
import { outsideSurfaceId } from '../src/surfaces/a2ui/outsideId';
import { ThreadDrop } from '../src/surfaces/a2ui/ThreadDrop';
import { ToolStep } from '../src/thread/ToolStepCards';
import { loadToolStepCards } from '../src/thread/ToolStepLazy';
import { runLayoutAction } from '../src/workspace/commands';

await loadToolStepCards();

const ID = 'sf_0123456789abcdef';
const msgs: A2uiMessage[] = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 'demo',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{ id: 'root', component: 'Text', text: 'Table for two, tonight' }],
      dataModel: {},
    },
  } as A2uiMessage,
];
const outside = (): Surface =>
  ({
    id: ID,
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: 'run_1',
    kind: 'a2ui',
    spec: { messages: msgs },
    catalog: 0,
    source: 'outside',
    origin: { from: 'mcp', server: 'weather', tool: 'forecast' },
    private: false,
    tainted: true,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-24T00:00:00.000Z',
    answered_at: null,
  }) as Surface;

const posts = () => (api.post as Json).mock.calls as [string, any][];
const last = () => useNotify.getState().history[0];
const file = (name: string, text: string, type = 'application/json') => new File([text], name, { type });

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
  useNotify.setState({ toasts: [], history: [] });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('an MCP step whose result is A2UI', () => {
  const call = {
    type: 'tool_call' as const,
    call_id: 'c1',
    tool: 'weather__forecast',
    args: { city: 'Pune' },
  };
  const result = (r: unknown) => ({ type: 'tool_result' as const, call_id: 'c1', ok: true, result: r });
  const open = (c: HTMLElement) => {
    const d = c.querySelector('details');
    if (d && !d.open) d.setAttribute('open', '');
  };

  it('shows the surface it carried, from the server, in place of the raw JSON', async () => {
    vi.mocked(api.get).mockResolvedValue(outside());
    const raw = { ok: true, a2ui: true, surface_id: ID, text: 'Table for two, tonight', block: 'x' };
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ToolStep call={call} result={result(raw)} waiting={false} folded={false} />
      </QueryClientProvider>,
    );
    open(container);
    expect(await screen.findByText('Table for two, tonight')).toBeInTheDocument();
    expect(screen.getByText(/From weather/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(`/surfaces/${ID}`, expect.anything());
    // The JSON the server sent is not what is shown.
    expect(container.textContent).not.toContain('surface_id');
    expect(container.textContent).not.toContain('"a2ui"');
  });

  it('leaves any other MCP result as it was', () => {
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ToolStep call={call} result={result({ temperature: 21 })} waiting={false} folded={false} />
      </QueryClientProvider>,
    );
    open(container);
    expect(container.textContent).toContain('temperature');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('only a real surface id counts: a result that says a2ui with another id is not drawn', () => {
    expect(outsideSurfaceId({ a2ui: true, surface_id: 'sf_nope' })).toBeNull();
    expect(outsideSurfaceId({ a2ui: false, surface_id: ID })).toBeNull();
    expect(outsideSurfaceId(JSON.stringify({ a2ui: true, surface_id: ID }))).toBe(ID);
    expect(outsideSurfaceId('plain text')).toBeNull();
  });
});

describe('Open an A2UI file', () => {
  it('is an action in the registry, run by its id, and with no thread on screen it says to open one', () => {
    expect(ALL_ACTIONS.find((a) => a.id === 'open-a2ui-file')?.label).toBe('Open an A2UI file');
    expect(runLayoutAction('open-a2ui-file')).toBe(true);
    expect(last()?.title).toBe('Open a thread first');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('reads the thread from the address, and a file sent to Core goes only to the surfaces route', async () => {
    expect(threadOnScreen('/t/thr_abc123')).toBe('thr_abc123');
    expect(threadOnScreen('/n/nbk_1')).toBeNull();
    vi.mocked(api.post).mockResolvedValue({ surfaces: [outside()], ignored: 0 });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    expect(await openA2uiInThread('thr_1', file('cards.a2ui.json', '[]'))).toBe(true);
    expect(posts()).toEqual([
      ['/surfaces/a2ui/open', { thread_id: 'thr_1', name: 'cards.a2ui.json', text: '[]' }],
    ]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['thread', 'thr_1'] });
    expect(last()?.title).toBe('Opened in this thread');
    expect(last()?.body).toMatch(/outside content/);
  });

  it("says what is wrong with a file that is not A2UI, in Core's own words", async () => {
    vi.mocked(api.post).mockRejectedValue({
      title: "That isn't A2UI.",
      hint: 'That file is not JSON or JSON Lines, so it is not A2UI.',
    });
    expect(await openA2uiInThread('thr_1', file('x.json', 'nope'))).toBe(false);
    expect(last()).toMatchObject({ level: 'error', title: "That isn't A2UI." });
    expect(last()?.body).toMatch(/not JSON/);
  });

  it('refuses a file over the size cap before reading it', async () => {
    const big = file('big.json', 'x');
    Object.defineProperty(big, 'size', { value: A2UI_IN_LIMITS.bytes + 1 });
    const text = vi.fn(async () => 'x');
    Object.defineProperty(big, 'text', { value: text });
    expect(await openA2uiInThread('thr_1', big)).toBe(false);
    expect(text).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(last()?.title).toBe('That file is too large');
  });

  it('the picker opens a real file chooser for .json and .jsonl, once a thread is on screen', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const made: HTMLInputElement[] = [];
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = create(tag);
      if (tag === 'input') made.push(el as HTMLInputElement);
      return el;
    }) as never);
    expect(openA2uiFromPicker('thr_1')).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(made[0]?.type).toBe('file');
    expect(made[0]?.accept).toContain('.jsonl');
    vi.restoreAllMocks();
  });
});

describe('a file dropped on the thread', () => {
  it('takes .json and .jsonl, and leaves anything else for the message box', async () => {
    vi.mocked(api.post).mockResolvedValue({ surfaces: [outside()], ignored: 0 });
    expect(openA2uiFromDrop('thr_1', [file('notes.pdf', 'x', 'application/pdf')])).toBe(false);
    expect(openA2uiFromDrop('thr_1', [file('a.jsonl', '{}'), file('b.png', 'x', 'image/png')])).toBe(true);
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(posts()[0]?.[1].name).toBe('a.jsonl');
    await new Promise((r) => setTimeout(r, 10));
  });

  const drop = (target: Element, files: File[], prevented = false) => {
    const e = new Event('drop', { bubbles: true, cancelable: true }) as Json;
    e.dataTransfer = { files, types: ['Files'] };
    if (prevented) e.preventDefault();
    target.dispatchEvent(e);
    return e as Event;
  };

  it('opens it in that thread when it lands on the thread, not when the message box already took it, and not elsewhere', async () => {
    vi.mocked(api.post).mockResolvedValue({ surfaces: [outside()], ignored: 0 });
    document.body.innerHTML = '<div class="thread"><p id="in">hi</p></div><p id="out">elsewhere</p>';
    render(<ThreadDrop threadId="thr_1" />);
    const f = file('booking.a2ui.json', '[]');
    const e1 = drop(document.getElementById('in') as Element, [f]);
    expect(e1.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect((api.post as Json).mock.calls[0][1].thread_id).toBe('thr_1');
    drop(document.getElementById('in') as Element, [f], true);
    drop(document.getElementById('out') as Element, [f]);
    drop(document.getElementById('in') as Element, [file('x.pdf', 'x', 'application/pdf')]);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});

type Json = any;
