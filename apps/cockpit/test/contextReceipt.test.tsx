/**
 * ------------------------------------------------------------------
 *  Title    |  The Why panel's "What went into this answer" (M11)
 *  Ref      |  docs/api.md (Context receipts) · receipt/ContextReceipt.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  As a person meets it: open an answer's receipt, see the
 *           |  counts on one quiet line, open it, read each note in
 *           |  its own words and each passage by its source, and see
 *           |  why a left-out one was. An answer with no receipt, or
 *           |  one in a shape the Cockpit does not know, shows no such
 *           |  section and no error.
 * ------------------------------------------------------------------
 */

import type { ContextReceipt, Explain, Usage } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { toMessageView } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import type { MessageView } from '../src/lib/types';
import { Receipt } from '../src/receipt/Receipt';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get', ReturnType<typeof vi.fn>>;

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const usage: Usage = {
  input_tokens: 1000,
  output_tokens: 200,
  cached_tokens: 0,
  cost_usd: 0.01,
  billing: { kind: 'key', payer: 'anthropic' },
} as Usage;

const answer = (): MessageView =>
  toMessageView({
    id: 'a1',
    thread_id: 't1',
    parent_id: 'u1',
    role: 'assistant',
    parts: [{ type: 'text', text: 'Hello' }],
    model_id: 'anthropic/claude-opus-5-5',
    requested_model_id: null,
    status: 'complete',
    edit_of_id: null,
    provenance: { route: { kind: 'model', from: 'thread' } },
    usage,
    run_id: null,
    trace_id: 'tr',
    created_at: '2026-10-07T08:31:12Z',
  } as never) as MessageView;

const explain = {
  message_id: 'a1',
  thread_id: 't1',
  status: 'complete',
  trace_id: 'tr',
  run_id: null,
  model: { id: 'anthropic/claude-opus-5-5', name: 'Claude Opus 5.5', requested: null, chain: [] },
  attempts: [],
  memory: null,
  retrieval: null,
  retrieval_error: null,
  tools: [],
  compaction: null,
  usage: null,
  factcheck: null,
  error: null,
  recovered: [],
  flow: null,
  scope: null,
  links: [],
  origin: 'ancile',
  trace_url: '/admin/traces?trace=tr',
} as unknown as Explain;

const item = (id: string, over: Partial<ContextReceipt['items'][number]> = {}) => ({
  id,
  section: 'facts',
  part: 'memory',
  source: 'PROJECTS/pumps.md',
  page: null,
  marker: null,
  score: null,
  state: 'confirmed',
  tokens: 20,
  included: true,
  reason: null,
  form: 'full',
  ...over,
});

const receipt = {
  message_id: 'a1',
  thread_id: 't1',
  trace_id: 'tr',
  mode: 'balanced',
  mode_reason: 'default',
  window: 32_000,
  room: 6_400,
  sections: [
    { section: 'rules', budget: 960, used: 20, included: 1, left_out: 0 },
    { section: 'facts', budget: 1_600, used: 40, included: 2, left_out: 1 },
    { section: 'recent', budget: 640, used: 0, included: 0, left_out: 0 },
    { section: 'evidence', budget: 3_200, used: 388, included: 1, left_out: 1 },
  ],
  items: [
    item('AGENTS.md#h:r1', { section: 'rules', source: 'AGENTS.md' }),
    item('PROJECTS/pumps.md#h:f1'),
    item('PROJECTS/pumps.md#h:f2', { state: 'suggested', score: 0.62 }),
    item('chk_1', {
      section: 'evidence',
      part: 'evidence',
      source: 'P-300 datasheet',
      page: 3,
      marker: 1,
      score: 0.93,
    }),
    item('PROJECTS/pumps.md#h:f3', { included: false, reason: 'budget' }),
    item('chk_2', {
      section: 'evidence',
      part: 'evidence',
      source: 'Site notes',
      page: 1,
      score: 0.01,
      included: false,
      reason: 'low_score',
    }),
  ],
  counts: { included: 4, left_out: 2, by_reason: { budget: 1, low_score: 1 } },
  not_listed: 0,
  created_at: '2026-11-22T00:00:00.000Z',
  updated_at: '2026-11-22T00:00:00.000Z',
} as ContextReceipt;

const NOTES: Record<string, string> = {
  'h:r1': 'Always quote pump flow in litres a minute.',
  'h:f1': 'The commissioning date is the 14th.',
  'h:f2': 'The P-300 seal wore faster at the dusty site.',
  'h:f3': 'Site 12 moved to a service interval of 400 hours.',
};

/** Core's answers, read through the schema the real client reads them with. */
function serve(context: 'receipt' | 'none' | 'strange', served: ContextReceipt = receipt) {
  mocked.get.mockImplementation(async (path: string, schema?: { parse(v: unknown): unknown }) => {
    const reply = (): unknown => {
      if (path.endsWith('/explain')) return explain;
      if (path.endsWith('/context')) {
        if (context === 'receipt') return served;
        if (context === 'strange') return explain;
        throw new Error('404');
      }
      if (path.startsWith('/memory/files/'))
        return {
          path: decodeURIComponent(path.slice('/memory/files/'.length)),
          content: '',
          version: 'abc',
          entries: Object.entries(NOTES).map(([key, text]) => ({ key, text })),
        };
      throw new Error(`unexpected ${path}`);
    };
    const v = reply();
    return schema ? schema.parse(v) : v;
  });
}

beforeEach(() => {
  queryClient.clear();
  mocked.get.mockReset();
  window.scrollTo = vi.fn() as never;
  useUi.setState({ receiptOpen: 'a1', receiptScroll: null, demo: false });
});

describe('What went into this answer', () => {
  it('shows the counts on one quiet line and keeps the items folded', async () => {
    serve('receipt');
    wrap(<Receipt m={answer()} threadId="t1" />);
    expect(await screen.findByRole('heading', { name: 'What went into this answer' })).toBeInTheDocument();
    const fold = screen.getByRole('button', { name: '4 used, 2 left out' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Always quote pump flow in litres a minute.')).toBeNull();
  });

  it('opens to the mode, each section, the notes in their words and the reason for each left out', async () => {
    serve('receipt');
    wrap(<Receipt m={answer()} threadId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: '4 used, 2 left out' }));

    expect(screen.getByText(/Balanced mode/)).toBeInTheDocument();
    expect(screen.getByText(/6,400/)).toBeInTheDocument();
    for (const title of ['Your rules', 'Facts', 'Passages from your sources'])
      expect(screen.getByRole('heading', { name: new RegExp(title) })).toBeInTheDocument();
    // "Recent work" had nothing to say, so it is not drawn.
    expect(screen.queryByRole('heading', { name: /Recent work/ })).toBeNull();

    // The notes are read in their own words from their files.
    expect(await screen.findByText('Always quote pump flow in litres a minute.')).toBeInTheDocument();
    expect(await screen.findByText('The commissioning date is the 14th.')).toBeInTheDocument();
    // A note that is not confirmed says so, and the passage is named by its source, page and number.
    expect(screen.getByText(/unconfirmed/)).toBeInTheDocument();
    expect(screen.getByText('[1] P-300 datasheet, p. 3')).toBeInTheDocument();
    // What was left out says why.
    const left = (await screen.findByText('Site 12 moved to a service interval of 400 hours.')).closest('li');
    expect(within(left as HTMLElement).getByText('Did not fit')).toBeInTheDocument();
    const weak = screen.getByText('Site notes, p. 1').closest('li');
    expect(within(weak as HTMLElement).getByText('Scored far below the best')).toBeInTheDocument();
  });

  it('names a line from another conversation or a skill by where it came from, not as memory (RX1)', async () => {
    serve('receipt', {
      ...receipt,
      sections: [{ section: 'recent', budget: 640, used: 30, included: 1, left_out: 1 }],
      items: [
        item('threads:m1', { section: 'recent', part: 'retrieval', source: 'Pump commissioning' }),
        item('threads:m2', {
          section: 'recent',
          part: 'retrieval',
          source: 'A private conversation',
          included: false,
          reason: 'private',
        }),
      ],
      counts: { included: 1, left_out: 1, by_reason: { private: 1 } },
    } as ContextReceipt);
    wrap(<Receipt m={answer()} threadId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: '1 used, 1 left out' }));
    expect(screen.getByText('Pump commissioning')).toBeInTheDocument();
    const closed = screen.getByText('A private conversation').closest('li');
    expect(within(closed as HTMLElement).queryByText(/memory stays out/)).toBeNull();
    expect(screen.queryByText('Memory')).toBeNull();
  });
  it('is absent for an answer with no receipt, with no error shown', async () => {
    serve('none');
    wrap(<Receipt m={answer()} threadId="t1" />);
    await screen.findByText('Answered by');
    await vi.waitFor(() =>
      expect(mocked.get).toHaveBeenCalledWith('/messages/a1/context', expect.anything()),
    );
    expect(screen.queryByRole('heading', { name: 'What went into this answer' })).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it('is absent when Core answers in a shape this Cockpit does not know', async () => {
    serve('strange');
    wrap(<Receipt m={answer()} threadId="t1" />);
    await screen.findByText('Answered by');
    await vi.waitFor(() =>
      expect(mocked.get).toHaveBeenCalledWith('/messages/a1/context', expect.anything()),
    );
    expect(screen.queryByRole('heading', { name: 'What went into this answer' })).toBeNull();
  });
});
