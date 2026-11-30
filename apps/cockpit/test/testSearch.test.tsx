/**
 * ------------------------------------------------------------------
 *  Title    |  Test search (SR3, M11)
 *  Ref      |  sources/TestSearch.tsx · docs/api.md (Test search)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  As a person uses it: type a question, search, read the
 *           |  passages in the order they ranked with their score
 *           |  parts and whether a turn would give each to the model;
 *           |  try the same question as another kind of turn; and
 *           |  when the search fails, be told what to do.
 * ------------------------------------------------------------------
 */

import type { SearchTestResponse } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ApiCallError, api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { TestSearch } from '../src/sources/TestSearch';

const get = (api as unknown as { get: ReturnType<typeof vi.fn> }).get;

const hit = (n: number, over: Record<string, unknown> = {}) => ({
  rank: n,
  chunk_id: `chk_${n}`,
  source_id: `src_${n}`,
  source_title: `Source ${n}`,
  page: n,
  kind: 'chunk',
  score: 0.9 - n * 0.1,
  rerank_score: n === 1 ? 0.97 : null,
  ranks: { vector: n, text: n === 2 ? null : n + 1 },
  excerpt: `Passage ${n} says the pump moves forty-two litres a minute.`,
  would_include: n < 3,
  left_out: n < 3 ? null : 'budget',
  ...over,
});

const answer = (mode: string): SearchTestResponse =>
  ({
    notebook_id: 'nbk_1',
    query: 'pump',
    mode,
    window: 32_000,
    search_mode: 'hybrid',
    embedder: 'local/test',
    ms: 7,
    evidence_budget: mode === 'deep' ? 5_760 : 3_200,
    hits: [hit(1), hit(2), hit(3), hit(4, { left_out: 'low_score' })],
  }) as SearchTestResponse;

const open = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <TestSearch notebookId="nbk_1" onDone={() => undefined} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
  get.mockReset();
  // The real client reads the body through the schema it is given; do the same.
  get.mockImplementation(async (path: string, schema?: { parse(v: unknown): unknown }) => {
    const mode = /mode=(\w+)/.exec(path)?.[1] ?? 'balanced';
    return schema ? schema.parse(answer(mode)) : answer(mode);
  });
});

describe('Test search', () => {
  it('shows nothing until asked, and does not search an empty question', () => {
    open();
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    expect(get).not.toHaveBeenCalled();
  });

  it('lists the passages in rank order with every score part, and whether each would go in', async () => {
    open();
    fireEvent.change(screen.getByLabelText('What to search for'), { target: { value: 'pump' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText(/set aside for passages/);
    expect(get).toHaveBeenCalledWith('/notebooks/nbk_1/search-test?q=pump&mode=balanced', expect.anything());
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(4);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText('Source 1, p. 1')).toBeInTheDocument();
    expect(first.getByText('Goes in')).toBeInTheDocument();
    expect(first.getByText(/score 0\.800 · reranked 0\.970 · meaning 1 · words 2/)).toBeInTheDocument();
    // A part Core did not have is said so, not shown as zero.
    expect(
      within(rows[1] as HTMLElement).getByText(/not reranked · meaning 2 · words none/),
    ).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText('Did not fit the room for passages')).toBeInTheDocument();
    expect(within(rows[3] as HTMLElement).getByText('Scored far below the best')).toBeInTheDocument();
    expect(screen.getByText(/3,200/)).toBeInTheDocument();
  });

  it('tries the same question as another kind of turn when the mode is changed', async () => {
    open();
    fireEvent.change(screen.getByLabelText('What to search for'), { target: { value: 'pump' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText(/3,200/);
    fireEvent.click(screen.getByRole('button', { name: 'Deep' }));
    await screen.findByText(/5,760/);
    expect(get).toHaveBeenLastCalledWith('/notebooks/nbk_1/search-test?q=pump&mode=deep', expect.anything());
    expect(screen.getByRole('button', { name: 'Deep' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says what happened and what to do when the sources cannot be searched', async () => {
    get.mockRejectedValue(
      new ApiCallError(503, {
        error: {
          code: 'knowledge.unavailable',
          title: 'Source search is unavailable',
          hint: 'Check that the Knowledge service is running, then try again.',
          trace_id: 't',
        },
      } as never),
    );
    open();
    fireEvent.change(screen.getByLabelText('What to search for'), { target: { value: 'pump' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Source search is unavailable');
    expect(alert).toHaveTextContent('Check that the Knowledge service is running');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled());
  });

  it('says so when nothing matched', async () => {
    get.mockImplementation(async (_p: string, schema?: { parse(v: unknown): unknown }) =>
      schema ? schema.parse({ ...answer('balanced'), hits: [] }) : { ...answer('balanced'), hits: [] },
    );
    open();
    fireEvent.change(screen.getByLabelText('What to search for'), { target: { value: 'pump' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Nothing in this notebook matched.')).toBeInTheDocument();
  });
});
