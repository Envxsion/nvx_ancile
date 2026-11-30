/**
 * W3: a source's details show what each saved transformation made of it, and can run one now. Nothing shows for
 * someone with no transformation and no summary, and a run says what it kept or why it kept nothing.
 */
import type { SavedPrompt, SourceSummary, TransformationRun } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { SourceDetails } from '../src/sources/SourceDetails';
import { useNotify } from '../src/state/notify';

const mocked = api as unknown as Record<'get' | 'post', ReturnType<typeof vi.fn>>;

const source = {
  id: 's1',
  title: 'Tides',
  kind: 'text' as const,
  status: 'ready' as const,
  detail: '',
  contextLevel: 'full' as const,
  tags: [],
};

const transformation: SavedPrompt = {
  id: 'trf_1',
  kind: 'transformation',
  name: 'Key points',
  body: 'List the key points.',
  notebook_id: null,
  model: null,
  apply_to_new_sources: false,
  variables: [],
  created_at: '2026-11-22T01:00:00.000Z',
  updated_at: '2026-11-22T01:00:00.000Z',
};

const summary: SourceSummary = {
  id: 'ins_1',
  source_id: 's1',
  transformation_id: 'trf_1',
  content_md: '- Tides follow the moon.',
  model_id: 'ollama/llama',
  created_at: '2026-11-22T02:00:00.000Z',
};

function answers(prompts: SavedPrompt[], summaries: SourceSummary[]) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/prompts')) return { prompts };
    if (path.startsWith('/transformations/results')) return { summaries };
    return [];
  });
}

const open = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <SourceDetails s={source} onClose={vi.fn()} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
  mocked.get.mockReset();
  mocked.post.mockReset();
});

describe('summaries on a source', () => {
  it('shows nothing to someone with no transformation and no summary', async () => {
    answers([], []);
    open();
    await waitFor(() => expect(mocked.get).toHaveBeenCalledWith('/transformations/results?source=s1'));
    expect(screen.queryByRole('region', { name: 'Summaries from transformations' })).toBeNull();
  });

  it('lists each summary under its transformation and the model that wrote it', async () => {
    answers([transformation], [summary]);
    open();
    const head = (await screen.findByText(/ollama\/llama/)).closest('summary');
    expect(head?.textContent).toBe('Key points · ollama/llama');
    expect(screen.getByText('- Tides follow the moon.')).toBeInTheDocument();
  });

  it('a summary whose transformation was removed stays, and says so', async () => {
    answers([], [summary]);
    open();
    expect(await screen.findByText('A removed transformation')).toBeInTheDocument();
  });

  it('runs one on this source and says what it kept', async () => {
    answers([transformation], []);
    const run: TransformationRun = {
      status: 'saved',
      reason: null,
      insight_id: 'ins_9',
      model_id: 'ollama/llama',
      note: null,
    };
    mocked.post.mockResolvedValue(run);
    open();
    const pick = await screen.findByLabelText('Transformation to run on this source');
    const go = screen.getByRole('button', { name: 'Run' });
    expect(go).toBeDisabled();
    fireEvent.change(pick, { target: { value: 'trf_1' } });
    fireEvent.click(go);
    await waitFor(() =>
      expect(mocked.post).toHaveBeenCalledWith('/transformations/trf_1/run', { source_id: 's1' }),
    );
    await waitFor(() => expect(useNotify.getState().toasts.at(-1)?.title).toBe('Key points saved a summary'));
  });

  it('says why nothing was kept, as a warning, when the answer was cut off', async () => {
    answers([transformation], []);
    mocked.post.mockResolvedValue({
      status: 'skipped',
      reason: 'length',
      insight_id: null,
      model_id: 'ollama/llama',
      note: null,
    } satisfies TransformationRun);
    open();
    fireEvent.change(await screen.findByLabelText('Transformation to run on this source'), {
      target: { value: 'trf_1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(useNotify.getState().toasts.at(-1)?.level).toBe('warn'));
    expect(useNotify.getState().toasts.at(-1)?.title).toBe('The answer was cut off by the length limit');
  });
});
