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

/* ---- the answer drawn as markdown, and the find command ---- */

const answerWith = async (text: string) => {
  streaming([ANSWER[0] as KeystoneAnswerEvent, { type: 'delta', text }, ANSWER[3] as KeystoneAnswerEvent]);
  wrap(<Palette />);
  await type('why did the drift grow after March?');
  fireEvent.click(await screen.findByRole('option', { name: /Answer “why did the drift/ }));
  await waitFor(() => expect(document.querySelector('.keystone__ask-text')).not.toBeNull());
  await waitFor(() =>
    expect(document.querySelector('.keystone__ask-text')?.textContent?.length).toBeGreaterThan(5),
  );
  return document.querySelector('.keystone__ask-text') as HTMLElement;
};

describe('the Ctrl+K answer drawn as markdown', () => {
  it('keeps the underscores of a name (ANCILE_DATA_DIR is not ANCILE<em>DATA</em>DIR)', async () => {
    const el = await answerWith(
      'Set ANCILE_DATA_DIR and thread_message_id in the file my_notes_2026.md [1].',
    );
    expect(el.textContent).toContain('ANCILE_DATA_DIR');
    expect(el.textContent).toContain('thread_message_id');
    expect(el.textContent).toContain('my_notes_2026.md');
    expect(el.querySelector('em')).toBeNull();
  });

  it('numbers a list 1, 2, 3 when the model leaves a blank line (or a detail line) between the steps', async () => {
    const el = await answerWith(
      '1. Open Settings\n   It is in the title bar.\n\n2. Choose Models\n\n3. Add a key',
    );
    const numbers = [...el.querySelectorAll('ol')].flatMap((ol) =>
      [...ol.children].map((_, i) => Number(ol.getAttribute('start') ?? 1) + i),
    );
    expect(numbers).toEqual([1, 2, 3]);
  });

  it('keeps the lines of a fenced code block apart and shows no stray backticks', async () => {
    const el = await answerWith('Run these:\n\n```sh\npnpm install\npnpm start\n```');
    expect(el.textContent).not.toContain('``');
    const code = el.querySelector('pre, code');
    expect(code?.textContent).toMatch(/pnpm install\s*\n\s*pnpm start/);
  });
});

describe('an explicit find command', () => {
  it('"find the drift report" still leads with its Find row, so Enter finds and no model is asked', async () => {
    const s = streaming(ANSWER);
    wrap(<Palette />);
    await type('find the drift report');
    const find = await screen.findByRole('option', { name: /Find everything about/ });
    const rows = screen.getAllByRole('option');
    expect(rows[0]).toBe(find);
    fireEvent.keyDown(input(), { key: 'Enter' });
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(s.fn).not.toHaveBeenCalled();
  });
});
