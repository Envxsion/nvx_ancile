/**
 * K4a, item 1, in the real bar: a question is offered an answer in place and nothing is sent until Enter; the
 * answer streams with its citations; "Open as a thread" carries it on; a notebook or thread is read only after
 * its switch is turned on; a private notebook with no model on this computer says so in plain words; Esc steps
 * back to the list before it closes the bar.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn(), pathname: '/' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: nav.pathname } }),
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

import { DEFAULT_PREFERENCES, type KeystoneAnswerEvent } from '@nvx/contracts';
import { setWebState } from '../src/keystone/providers';
import { keys } from '../src/lib/data';
import { queryClient } from '../src/lib/query';
import { Palette } from '../src/palette/Palette';
import { resetSignals } from '../src/runtime/signals';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const line = (e: KeystoneAnswerEvent) => `${JSON.stringify(e)}\n`;
const MODEL = { id: 'box/small', name: 'Small model', tier: 'fast', local: false } as const;
const CITE = {
  n: 1,
  kind: 'passage',
  title: 'Drift report',
  snippet: 'Drift grew after the March change.',
  notebook_id: 'nb_r',
  source_id: 'src_1',
  chunk_id: 'chk_1',
  char_start: 10,
  char_end: 60,
  version: 1,
} as const;
const ANSWER: KeystoneAnswerEvent[] = [
  {
    type: 'start',
    model: MODEL,
    private: false,
    read: { notebook: false, thread: false },
    citations: [CITE],
  },
  { type: 'delta', text: 'Drift grew after ' },
  { type: 'delta', text: 'the March change [1].' },
  { type: 'done', model_id: 'box/small', cited: [1], input_tokens: 10, output_tokens: 9, cost_usd: 0.0001 },
];

/** A fetch that streams these events, a line at a time, and remembers what it was asked. */
function streaming(events: KeystoneAnswerEvent[]) {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    asked.push({ url, body: JSON.parse(String(init.body)) });
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(c) {
          for (const e of events) c.enqueue(enc.encode(line(e)));
          c.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'application/x-ndjson' } },
    );
  });
  vi.stubGlobal('fetch', fn);
  return { fn, asked };
}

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
        items: [{ id: 't1', title: 'Tide tables', notebookId: 'nb_r', updatedAt: '2026-11-06', branches: 1 }],
        next: null,
      },
    ],
    pageParams: [null],
  });
  queryClient.setQueryData(keys.notebooks, [
    { id: 'nb_r', title: 'Research', sources: 2, threads: 1, updatedAt: '2026-11-06' },
  ]);
  queryClient.setQueryData(keys.approvals, []);
  nav.navigate.mockReset();
  nav.pathname = '/';
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  useUi.setState({ demo: false, paletteOpen: true, paletteScope: 'all', paletteQuery: '' });
  resetSignals();
  setWebState('no');
});
afterEach(() => {
  useUi.setState({ paletteOpen: false });
  vi.unstubAllGlobals();
});

const input = () => screen.getByRole('combobox');
const type = async (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  await act(() => new Promise((r) => setTimeout(r, 40)));
};

/** The streamed words have arrived in the answer's paragraph (not the source list, which quotes them too). */
const answered = () =>
  waitFor(() =>
    expect(document.querySelector('.keystone__ask-text')).toHaveTextContent(
      /Drift grew after the March change/,
    ),
  );

describe('an answer in the bar', () => {
  it('offers to answer a question and sends nothing until Enter', async () => {
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    const row = await screen.findByRole('option', { name: /Answer “why did the drift grow after March\?”/ });
    expect(row).toHaveTextContent(/cheapest model/i);
    expect(s.fn).not.toHaveBeenCalled();
  });

  it('puts the Answer row above a find that only repeats the words (where is ...)', async () => {
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('where is Vice Beach on the GTA 6 map');
    const answer = await screen.findByRole('option', { name: /Answer “where is Vice Beach/ });
    const find = screen.getByRole('option', { name: /Find everything about/ });
    const rows = screen.getAllByRole('option');
    expect(rows.indexOf(answer)).toBeLessThan(rows.indexOf(find));
    expect(rows[0]).toBe(answer);
    expect(s.fn).not.toHaveBeenCalled();
  });

  it('draws the answer as formatted text, keeping its source buttons', async () => {
    streaming([
      ANSWER[0] as KeystoneAnswerEvent,
      { type: 'delta', text: 'The **intake** stroke comes first [1].\n\n- intake\n- compression' },
      ANSWER[3] as KeystoneAnswerEvent,
    ]);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    await waitFor(() =>
      expect(document.querySelector('.keystone__ask-text strong')).toHaveTextContent('intake'),
    );
    const text = document.querySelector('.keystone__ask-text') as HTMLElement;
    expect(text).not.toHaveTextContent('**');
    expect(text.querySelectorAll('li')).toHaveLength(2);
    expect(await screen.findByRole('button', { name: /Source 1: Drift report/ })).toBeInTheDocument();
  });

  it('streams the answer with its sources, and cites them as buttons', async () => {
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    await answered();
    expect(s.asked[0]?.url).toBe('/api/v1/keystone/answer');
    expect(s.asked[0]?.body).toMatchObject({
      question: 'why did the drift grow after March?',
      read: { notebook: false, thread: false },
    });
    expect(await screen.findByRole('button', { name: /Source 1: Drift report/ })).toBeInTheDocument();
    expect(screen.getByText(/Small model · small/)).toBeInTheDocument();
    expect(useUi.getState().paletteOpen).toBe(true);
  });

  it('opens a cited passage in the viewer', async () => {
    streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    const cite = await screen.findAllByRole('button', { name: /Source 1: Drift report/ });
    fireEvent.click(cite[0] as HTMLElement);
    expect(useUi.getState().viewer).toMatchObject({ sourceId: 'src_1', start: 10, end: 60 });
  });

  it('carries the question and answer into a new thread, and opens it', async () => {
    streaming(ANSWER);
    net.post.mockResolvedValue({ thread_id: 'thr_new' });
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    const open = await screen.findByRole('button', { name: 'Open as a thread' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith(
        '/keystone/answer/thread',
        expect.objectContaining({
          question: 'why did the drift grow after March?',
          answer: 'Drift grew after the March change [1].',
          model_id: 'box/small',
        }),
      ),
    );
    await waitFor(() =>
      expect(nav.navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_new' } }),
    );
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('reads a notebook only after its switch is turned on, and asks again next time', async () => {
    nav.pathname = '/n/nb_r';
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    const sw = await screen.findByRole('option', { name: /Also read the notebook Research/ });
    expect(sw).toHaveTextContent('Off');
    fireEvent.click(sw);
    expect(await screen.findByRole('option', { name: /Also read the notebook Research/ })).toHaveTextContent(
      'On',
    );
    fireEvent.click(screen.getByRole('option', { name: /Answer “why did the drift/ }));
    await answered();
    expect(s.asked[0]?.body).toMatchObject({ notebook_id: 'nb_r', read: { notebook: true, thread: false } });
  });

  it('does not read a notebook when its switch was left off', async () => {
    nav.pathname = '/n/nb_r';
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    await answered();
    expect(s.asked[0]?.body).toMatchObject({ notebook_id: 'nb_r', read: { notebook: false, thread: false } });
  });

  it('says plainly that a private notebook needs a model on this computer', async () => {
    nav.pathname = '/n/nb_r';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 'keystone.needs_local_model',
                title: 'This notebook is private, so the answer needs a model on this computer',
                hint: 'Nothing was searched or sent. Pull a model with Ollama, then ask again.',
                retryable: false,
                trace_id: 'a'.repeat(32),
                attempts: [],
                context: {},
              },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );
    wrap(<Palette />);
    await type('what did the lab report say about the drift?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “what did the lab report/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/needs a model on this computer/);
    expect(screen.getByRole('alert')).toHaveTextContent(/Nothing was searched or sent/);
    expect(screen.getByRole('button', { name: 'Open as a thread' })).toBeDisabled();
  });

  it('keeps the focus in the answer, and lets Tab move through its buttons', async () => {
    streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    await answered();
    // Focus is on the answer's scroll region, inside the Answer region, so the arrow keys and Page Down scroll it.
    const body = screen.getByRole('region', { name: 'Answer details' });
    expect(document.activeElement).toBe(body);
    expect(screen.getByRole('region', { name: 'Answer' }).contains(body)).toBe(true);
    const open = await screen.findByRole('button', { name: 'Open as a thread' });
    // Tab is not taken for the action panel here: the event is left alone.
    expect(fireEvent.keyDown(open, { key: 'Tab' })).toBe(true);
    expect(screen.queryByText(/^Actions for/)).toBeNull();
  });

  it('steps back to the list on Esc before it closes the bar', async () => {
    streaming(ANSWER);
    wrap(<Palette />);
    await type('why did the drift grow after March?');
    fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
    await answered();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByRole('option', { name: /Answer “why did the drift/ })).toBeInTheDocument();
    expect(useUi.getState().paletteOpen).toBe(true);
  });

  it('offers nothing for a plain search', async () => {
    streaming(ANSWER);
    wrap(<Palette />);
    await type('drift report');
    await act(() => new Promise((r) => setTimeout(r, 40)));
    expect(screen.queryByRole('option', { name: /Answer “/ })).toBeNull();
  });

  it('offers to answer anything that reads as a question, first, and puts a command ahead of it', async () => {
    // "compare notion vs obsidian" once offered no answer, only web rows. Adaptive bar: no phrase list
    // decides what is a question; a command (or one of your own things that matches most of the words) comes first.
    streaming(ANSWER);
    wrap(<Palette />);
    await type('compare notion vs obsidian');
    expect(await screen.findByRole('option', { name: /Answer “compare notion vs obsidian”/ })).toBeTruthy();
    await type('the parts of a neuron');
    expect(await screen.findByRole('option', { name: /Answer “the parts of a neuron”/ })).toBeTruthy();
    await type('how does a four stroke engine work');
    const first = (await screen.findAllByRole('option'))[0];
    expect(first?.textContent).toMatch(/Answer “how does a four stroke engine work”/);
    await type('open the settings');
    await act(() => new Promise((r) => setTimeout(r, 40)));
    expect(screen.getAllByRole('option')[0]?.textContent).not.toMatch(/Answer “/);
  });
});
