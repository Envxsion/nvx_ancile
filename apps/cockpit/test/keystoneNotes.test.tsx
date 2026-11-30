/**
 * NK2b, item 3, in the real bar: capture what you typed as a note, add it to a note, find words in your notes,
 * and ask a question about the open note (which reads only that note). Nothing is written, searched on the
 * model's side or sent until Enter on a row, and each row says what Enter does.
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

import { DEFAULT_PREFERENCES, type KeystoneAnswerEvent, type Note } from '@nvx/contracts';
import {
  noteActionsProvider,
  noteFindProvider,
  readNoteIntent,
  titleFrom,
} from '../src/keystone/noteActions';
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

const note = (over: Partial<Note> = {}): Note => ({
  id: 'not_1',
  notebook_id: 'nb_r',
  kind: 'human',
  title: 'Pump notes',
  content_md: 'Prime the pump first.\n\nThe pump seal is replaced every 600 running hours.',
  from_message_id: null,
  pinned: false,
  revision: 1,
  created_at: '2026-11-22T09:00:00.000Z',
  updated_at: '2026-11-22T09:00:00.000Z',
  ...over,
});

/** Core's answers by path. */
function core(answers: Record<string, unknown>) {
  net.get.mockImplementation(async (path: string) => {
    const hit = Object.keys(answers)
      .sort((a, b) => b.length - a.length)
      .find((p) => path.startsWith(p));
    if (hit === undefined) throw new Error('offline');
    return answers[hit];
  });
}

const line = (e: KeystoneAnswerEvent) => `${JSON.stringify(e)}\n`;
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
  net.post.mockReset().mockResolvedValue(note());
  queryClient.setQueryData(keys.threads, { pages: [{ items: [], next: null }], pageParams: [null] });
  queryClient.setQueryData(keys.notebooks, [
    { id: 'nb_r', title: 'Research', sources: 2, threads: 1, updatedAt: '2026-11-06' },
  ]);
  queryClient.setQueryData(keys.approvals, []);
  queryClient.setQueryData(keys.notes('nb_r'), [note()]);
  nav.navigate.mockReset();
  nav.pathname = '/n/nb_r';
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  useUi.setState({
    demo: false,
    paletteOpen: true,
    paletteScope: 'all',
    paletteQuery: '',
    noteOpen: null,
    noteFocus: null,
  });
  resetSignals();
  setWebState('no');
});
afterEach(() => {
  useUi.setState({ paletteOpen: false, noteOpen: null });
  vi.unstubAllGlobals();
});

const input = () => screen.getByRole('combobox');
const type = async (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  await act(() => new Promise((r) => setTimeout(r, 400)));
};

describe('reading what was typed', () => {
  it('knows capture, add and find, and leaves everything else a search', () => {
    expect(readNoteIntent('note buy a seal kit')).toEqual({ do: 'capture', text: 'buy a seal kit' });
    expect(readNoteIntent('Capture: check the gauge')).toEqual({ do: 'capture', text: 'check the gauge' });
    expect(readNoteIntent('jot - call Sam')).toEqual({ do: 'capture', text: 'call Sam' });
    expect(readNoteIntent('add check gauge to pump notes')).toEqual({
      do: 'append',
      text: 'check gauge',
      target: 'pump notes',
    });
    // The last " to " splits: the words may hold one.
    expect(readNoteIntent('add move the pump to site B to Pump notes')).toEqual({
      do: 'append',
      text: 'move the pump to site B',
      target: 'Pump notes',
    });
    expect(readNoteIntent('append check the gauge')).toEqual({
      do: 'append',
      text: 'check the gauge',
      target: null,
    });
    expect(readNoteIntent('find in notes seal kit')).toEqual({ do: 'find', query: 'seal kit' });
    expect(readNoteIntent('search notes for pump')).toEqual({ do: 'find', query: 'pump' });
    for (const plain of [
      'pump seal',
      'notes',
      'note',
      'add',
      'notebook settings',
      'additional notes about it',
    ])
      expect(readNoteIntent(plain), plain).toBeNull();
  });

  it('makes a title from the first words, cut at a word', () => {
    expect(titleFrom('Buy a new seal kit')).toBe('Buy a new seal kit');
    expect(titleFrom('# Heading first\nthen more')).toBe('Heading first');
    expect(titleFrom('word '.repeat(30)).length).toBeLessThanOrEqual(62);
    expect(titleFrom('   ')).toBe('Untitled note');
  });
});

describe('capture and add, in the bar', () => {
  it('offers to capture what you typed, writes nothing until Enter, then makes the note', async () => {
    wrap(<Palette />);
    await type('note buy a new seal kit');
    const row = await screen.findByRole('option', { name: /Capture “buy a new seal kit” as a note/ });
    expect(row).toHaveTextContent('In Research');
    expect(net.post).not.toHaveBeenCalledWith('/notebooks/nb_r/notes', expect.anything());
    fireEvent.click(row);
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/notebooks/nb_r/notes', {
        title: 'buy a new seal kit',
        content_md: 'buy a new seal kit',
      }),
    );
  });

  it('says to open a notebook first when none is in view, and does not offer to write', async () => {
    nav.pathname = '/';
    wrap(<Palette />);
    await type('note buy a new seal kit');
    const row = await screen.findByRole('option', { name: /Capture “buy a new seal kit” as a note/ });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row).toHaveTextContent('Open a notebook first');
  });

  it('adds your words to the note you name, and only on Enter', async () => {
    core({ '/notebooks/nb_r/notes': { items: [note(), note({ id: 'not_2', title: 'Kitchen rota' })] } });
    wrap(<Palette />);
    await type('add check the gauge to pump notes');
    const row = await screen.findByRole('option', { name: /Add “check the gauge” to “Pump notes”/ });
    expect(row).toHaveTextContent('At the end of the note');
    expect(screen.queryByRole('option', { name: /Kitchen rota/ })).toBeNull();
    expect(net.post).not.toHaveBeenCalledWith('/notes/not_1/append', expect.anything());
    fireEvent.click(row);
    await waitFor(() =>
      expect(net.post).toHaveBeenCalledWith('/notes/not_1/append', { text: 'check the gauge' }),
    );
  });

  it('adds to the open note when none is named', async () => {
    core({ '/notebooks/nb_r/notes': { items: [note(), note({ id: 'not_2', title: 'Kitchen rota' })] } });
    useUi.setState({ noteOpen: 'not_2' });
    wrap(<Palette />);
    await type('append buy milk');
    const row = await screen.findByRole('option', { name: /Add “buy milk” to “Kitchen rota”/ });
    fireEvent.click(row);
    await waitFor(() => expect(net.post).toHaveBeenCalledWith('/notes/not_2/append', { text: 'buy milk' }));
  });
});

describe('finding words in notes', () => {
  it('lists notes whose words match, with the passage, and opens one', async () => {
    core({
      '/notes/search': {
        items: [
          {
            note_id: 'not_1',
            notebook_id: 'nb_r',
            title: 'Pump notes',
            snippet: 'The pump seal is replaced every 600 running hours.',
            score: 1,
          },
        ],
      },
    });
    wrap(<Palette />);
    await type('find in notes seal');
    const row = await screen.findByRole('option', { name: /Pump notes/ });
    expect(row).toHaveTextContent(/600 running hours/);
    expect(net.get).toHaveBeenCalledWith('/notes/search?q=seal&notebook_id=nb_r');
    fireEvent.click(row);
    expect(useUi.getState().noteOpen).toBe('not_1');
  });

  it('does not search the notes for a capture or an add', async () => {
    wrap(<Palette />);
    await type('note seal kit order');
    await screen.findByRole('option', { name: /Capture “seal kit order”/ });
    expect(net.get).not.toHaveBeenCalledWith(expect.stringContaining('/notes/search'));
  });

  it('has nothing to offer with sample data, where there is no Core to write to', async () => {
    useUi.setState({ demo: true });
    expect(
      await noteActionsProvider.search('note buy a seal kit', {
        scope: 'all',
        notebookId: 'nb_r',
        privateNotebook: false,
        demo: true,
        notebooks: [],
      }),
    ).toEqual([]);
    expect(
      await noteFindProvider.search('seal kit', {
        scope: 'all',
        notebookId: 'nb_r',
        privateNotebook: false,
        demo: true,
        notebooks: [],
      }),
    ).toEqual([]);
  });
});

describe('Ask about this note', () => {
  const CITE = {
    n: 1,
    kind: 'note',
    title: 'Pump notes, ¶2',
    snippet: 'The pump seal is replaced every 600 running hours.',
    notebook_id: 'nb_r',
    note_id: 'not_1',
    paragraph: 2,
  } as const;
  const ANSWER: KeystoneAnswerEvent[] = [
    {
      type: 'start',
      model: { id: 'box/small', name: 'Small model', tier: 'fast', local: false },
      private: false,
      read: { notebook: false, thread: false, note: true },
      citations: [CITE],
    },
    { type: 'delta', text: 'Every 600 running hours [1].' },
    { type: 'done', model_id: 'box/small', cited: [1], input_tokens: 10, output_tokens: 9, cost_usd: 0.0001 },
  ];

  it('appears only with a note open, says it reads only that note, and sends that note and nothing else', async () => {
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('how often is the seal replaced?');
    // No note open: the ordinary answer only.
    await screen.findByRole('option', { name: /Answer “how often is the seal replaced\?”/ });
    expect(screen.queryByRole('option', { name: /Ask about/ })).toBeNull();

    useUi.setState({ noteOpen: 'not_1' });
    await type('how often is the seal replaced');
    await type('how often is the seal replaced?');
    const row = await screen.findByRole('option', { name: /Ask about “Pump notes”/ });
    expect(row).toHaveTextContent('Reads only this note');
    expect(s.fn).not.toHaveBeenCalled();
    fireEvent.click(row);
    await waitFor(() => expect(document.querySelector('.keystone__ask-text')).toHaveTextContent(/Every 600/));
    expect(s.asked[0]?.body).toMatchObject({
      question: 'how often is the seal replaced?',
      note_id: 'not_1',
      read: { notebook: false, thread: false, note: true },
    });
    expect(screen.getByText(/read only this note/)).toBeInTheDocument();
  });

  it('opens the note at the cited paragraph from the answer', async () => {
    streaming(ANSWER);
    useUi.setState({ noteOpen: 'not_1' });
    wrap(<Palette />);
    await type('how often is the seal replaced?');
    fireEvent.click(await screen.findByRole('option', { name: /Ask about “Pump notes”/ }));
    const cite = await screen.findAllByRole('button', { name: /Source 1: Pump notes, ¶2/ });
    fireEvent.click(cite[0] as HTMLElement);
    expect(useUi.getState().noteFocus).toMatchObject({ noteId: 'not_1', paragraph: 2 });
    expect(useUi.getState().noteOpen).toBe('not_1');
    expect(useUi.getState().viewer).toBeNull();
  });
});
