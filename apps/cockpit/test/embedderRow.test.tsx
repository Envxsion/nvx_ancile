/**
 * SR4: Settings → Sources → Meaning search, in each state it can be in: loading, Knowledge down,
 * idle, running with numbers, paused for Ollama, failed with Core's hint, passages waiting, a
 * switch that was cancelled, the Pro card for a provider or node (its copy word for word), the
 * estimate dialog that sends estimate_id, and a model on this computer chosen at once.
 */
import type { EmbeddingEstimate } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { ApiCallError, api, localError } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { SearchContext } from '../src/routes/settings/rows';
import { EmbedderRow, REMOTE_PRO_COPY } from '../src/sources/EmbedderRow';
import { useEmbedderFocus, useEmbedStopped } from '../src/sources/embedder';
import { useNotify } from '../src/state/notify';
import {
  BGE_M3,
  BGE_SMALL,
  configOf,
  M3_KEY,
  OPENAI,
  runningStatus,
  SMALL_KEY,
  serve,
  statusOf,
} from './embedFixtures';

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);
const put = vi.mocked(api.put);

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

/** Every read the row makes, with the licence the free build has. */
function serveAll(routes: Record<string, () => unknown> = {}) {
  serve(get, {
    '/knowledge/embeddings': () => statusOf(),
    '/knowledge/embeddings/config': () => configOf(),
    '/license/details': () => ({ build: 'free', features: [] }),
    ...routes,
  });
}

const choice = () => screen.findByRole('combobox', { name: 'Search model' });
const pick = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const optionValue = (name: string) => screen.getByRole('option', { name }).getAttribute('value') ?? '';

const apiError = (status: number, code: string, title: string, hint: string) =>
  new ApiCallError(status, {
    error: { ...localError(code, title, hint, 't'.repeat(32)).error, retryable: false },
  });

beforeAll(() => {
  // A read that fails shows at once; the real client would try again a few times first.
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
});
beforeEach(() => {
  queryClient.clear();
  for (const m of [get, post, put]) m.mockReset();
  useEmbedStopped.getState().set(null);
  useEmbedderFocus.getState().clear();
  useNotify.setState({ toasts: [], history: [] });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('loading and failing to load', () => {
  it('shows a skeleton that says what it is checking, then the choice', async () => {
    let release: (v: unknown) => void = () => undefined;
    serveAll({ '/knowledge/embeddings': () => new Promise((r) => (release = r)) });
    wrap(<EmbedderRow />);
    expect(
      await screen.findByRole('status', { name: 'Checking the meaning-search model' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    release(statusOf());
    expect(await choice()).toHaveValue(BGE_SMALL.model_id);
    expect(screen.queryByRole('status', { name: 'Checking the meaning-search model' })).toBeNull();
  });

  it('says the knowledge service is not running, with Try again, and recovers', async () => {
    serveAll({
      '/knowledge/embeddings': () => {
        throw apiError(
          503,
          'knowledge.unavailable',
          'The knowledge service is not answering',
          'It starts with NVX Ancile.',
        );
      },
    });
    wrap(<EmbedderRow />);
    expect(await screen.findByText('The knowledge service is not running.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    serveAll();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await choice()).toBeInTheDocument();
    expect(screen.queryByText('The knowledge service is not running.')).toBeNull();
  });

  it("shows Core's own words for any other failure", async () => {
    serveAll({
      '/knowledge/embeddings/config': () => {
        throw apiError(500, 'core.broken', 'The model list is locked', 'Close the other window.');
      },
    });
    wrap(<EmbedderRow />);
    expect(await screen.findByText('The model list is locked')).toBeInTheDocument();
  });
});

describe('the status line', () => {
  it('says nothing when there is nothing to say, and keeps its place for the next thing', async () => {
    serveAll();
    wrap(<EmbedderRow />);
    await choice();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('says there is nothing to embed when the store is empty', async () => {
    serveAll({ '/knowledge/embeddings': () => statusOf({ active_model_key: null }) });
    wrap(<EmbedderRow />);
    expect(await screen.findByText('Nothing to embed yet.')).toBeInTheDocument();
  });

  it('reads a running switch with its numbers, as a progress bar with a text value, in violet', async () => {
    serveAll({ '/knowledge/embeddings': () => runningStatus() });
    wrap(<EmbedderRow />);
    const line = await screen.findByText(
      'Re-embedding 4,120 of 9,800 passages (42%). Search still uses BGE small.',
    );
    expect(line.closest('[role="status"]')).not.toBeNull();
    expect(line).toHaveAttribute('data-live', 'true');
    const bar = screen.getByRole('progressbar', { name: 'Re-embedding' });
    expect(bar).toHaveAttribute('aria-valuenow', '42');
    expect(bar).toHaveAttribute('aria-valuetext', '42%');
    // The choice is the model that was chosen; search still reads the old one.
    expect(await choice()).toHaveValue(BGE_SMALL.model_id);
  });

  it('a pause for Ollama is a quiet line, not a toast, and offers Cancel and Resume', async () => {
    serveAll({
      '/knowledge/embeddings': () =>
        statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'ollama_down' } }),
    });
    wrap(<EmbedderRow />);
    const line = await screen.findByText('Waiting for Ollama. Search still uses BGE small.');
    expect(line).not.toHaveAttribute('data-live');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel re-embedding' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume re-embedding' })).toBeInTheDocument();
    expect(useNotify.getState().history).toHaveLength(0);
  });

  it("a failure says what happened and what to do, in Core's words", async () => {
    serveAll({
      '/knowledge/embeddings': () =>
        statusOf({
          reembed: {
            status: 'failed',
            target_model_key: M3_KEY,
            error: {
              code: 'embed.model_missing',
              title: 'Could not switch to bge-m3',
              hint: 'Ollama has not pulled it. Pull it in Admin → Models, then choose it again.',
            },
          },
        }),
    });
    wrap(<EmbedderRow />);
    expect(
      await screen.findByText(
        'Could not switch to bge-m3. Ollama has not pulled it. Pull it in Admin → Models, then choose it again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel re-embedding' })).toBeNull();
    expect(useNotify.getState().history).toHaveLength(0);
  });

  it('counts the passages waiting for vectors', async () => {
    serveAll({ '/knowledge/embeddings': () => statusOf({ waiting: 310 }) });
    wrap(<EmbedderRow />);
    expect(await screen.findByText('310 passages waiting for vectors.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /re-embedding/ })).toBeNull();
  });

  it('puts the passage-context job on a second line, and only while it has something to say', async () => {
    const ctx = (state: 'working' | 'no_model', over = {}) => ({
      enabled: true,
      state,
      done: 1240,
      total: 8000,
      today: 100,
      per_day: 3000,
      ...over,
    });
    serveAll({ '/knowledge/embeddings': () => statusOf({ context: ctx('working') }) });
    const first = wrap(<EmbedderRow />);
    await choice();
    // The same words are under Details; the second line is the one in the live region.
    const live = screen.getByRole('status');
    expect(within(live).getByText('Passage context: 1,240 of 8,000')).toBeInTheDocument();
    first.unmount();
    queryClient.clear();
    serveAll({ '/knowledge/embeddings': () => statusOf({ context: ctx('no_model') }) });
    wrap(<EmbedderRow />);
    await choice();
    expect(screen.queryByText(/Passage context:/)).toBeNull();
  });
});

describe('Cancel and Resume', () => {
  it('Cancel stops the job, says where it stopped, and Resume chooses the model again', async () => {
    let job = runningStatus();
    serveAll({ '/knowledge/embeddings': () => job });
    post.mockImplementation(async () => {
      job = statusOf();
      return job;
    });
    put.mockImplementation(async () => {
      job = runningStatus();
      return configOf({ model_id: BGE_M3.model_id, name: BGE_M3.name });
    });
    wrap(<EmbedderRow />);
    await screen.findByText(/Re-embedding 4,120 of 9,800/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel re-embedding' }));
    expect(
      await screen.findByText(
        'Stopped at 42%. Search still uses BGE small. Choose BGE-M3 again to carry on.',
      ),
    ).toBeInTheDocument();
    expect(post.mock.calls[0]?.[0]).toBe('/knowledge/embeddings/cancel');
    expect(screen.queryByRole('button', { name: 'Cancel re-embedding' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Resume re-embedding' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/knowledge/embeddings/config',
        { model_id: 'ollama/bge-m3' },
        expect.anything(),
      ),
    );
    expect(await screen.findByText(/Re-embedding 4,120 of 9,800/)).toBeInTheDocument();
    expect(screen.queryByText(/Stopped at/)).toBeNull();
  });

  it('Resume on a paused job asks Core to look again now', async () => {
    serveAll({
      '/knowledge/embeddings': () =>
        statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'ollama_down' } }),
    });
    post.mockResolvedValue(runningStatus());
    wrap(<EmbedderRow />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume re-embedding' }));
    await waitFor(() => expect(post.mock.calls[0]?.[0]).toBe('/knowledge/embeddings/resume'));
    expect(await screen.findByText(/Re-embedding 4,120 of 9,800/)).toBeInTheDocument();
  });

  it("a Cancel that Core refuses is a toast with Core's title and hint", async () => {
    serveAll({ '/knowledge/embeddings': () => runningStatus() });
    post.mockRejectedValue(
      apiError(409, 'embed.not_running', 'Nothing is re-embedding', 'It has just finished.'),
    );
    wrap(<EmbedderRow />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel re-embedding' }));
    await waitFor(() =>
      expect(useNotify.getState().toasts[0]).toMatchObject({
        level: 'error',
        title: 'Nothing is re-embedding',
        body: 'It has just finished.',
      }),
    );
  });
});

describe('choosing a model on this computer', () => {
  it('lists what Core lists, with quiet tags, and never invents a model', async () => {
    serveAll();
    wrap(<EmbedderRow />);
    await choice();
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual([
      'BGE small · On this computer',
      'BGE-M3 · Multilingual · On this computer',
      'Nomic embed text · Not installed',
      'Provider or GPU node',
    ]);
  });

  it('saves it at once, with no dialog, and the choice follows', async () => {
    serveAll();
    put.mockResolvedValue(configOf({ model_id: BGE_M3.model_id, name: BGE_M3.name }));
    wrap(<EmbedderRow />);
    const select = await choice();
    pick(select, BGE_M3.model_id);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/knowledge/embeddings/config',
        { model_id: 'ollama/bge-m3' },
        expect.anything(),
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(select).toHaveValue(BGE_M3.model_id));
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/estimate'), expect.anything());
  });

  it('going back to the model already in use sends nothing and takes the Pro card away', async () => {
    serveAll();
    wrap(<EmbedderRow />);
    const select = await choice();
    pick(select, optionValue('Provider or GPU node'));
    expect(await screen.findByText(/is part of Pro/)).toBeInTheDocument();
    pick(select, BGE_SMALL.model_id);
    expect(select).toHaveValue(BGE_SMALL.model_id);
    expect(screen.queryByText(/is part of Pro/)).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });

  it("a model Ollama has not pulled fails as a toast with Core's words, and the choice goes back", async () => {
    serveAll();
    put.mockRejectedValue(
      apiError(
        409,
        'embed.model_missing',
        'Ollama has not pulled nomic-embed-text',
        'Pull it in Admin → Models.',
      ),
    );
    wrap(<EmbedderRow />);
    const select = await choice();
    pick(select, 'ollama/nomic-embed-text');
    await waitFor(() =>
      expect(useNotify.getState().toasts[0]).toMatchObject({
        level: 'error',
        title: 'Ollama has not pulled nomic-embed-text',
        body: 'Pull it in Admin → Models.',
      }),
    );
    await waitFor(() => expect(select).toHaveValue(BGE_SMALL.model_id));
  });
});

describe('a provider or a GPU node, without Pro', () => {
  it('shows the Pro card with its words, and changes nothing', async () => {
    serveAll();
    wrap(<EmbedderRow />);
    const select = await choice();
    expect(screen.queryByText(/is part of Pro/)).toBeNull();
    pick(select, optionValue('Provider or GPU node'));
    expect(
      await screen.findByText(
        'Embedding with a cloud provider or your GPU node is part of Pro. Free embeds with models on this computer or your own network, such as Ollama.',
        { exact: false },
      ),
    ).toBeInTheDocument();
    expect(REMOTE_PRO_COPY).toBe(
      'Embedding with a cloud provider or your GPU node is part of Pro. Free embeds with models on this computer or your own network, such as Ollama.',
    );
    expect(await screen.findByRole('link', { name: 'About Pro' })).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/estimate'), expect.anything());
    // Choosing a model on this computer again takes the card away.
    put.mockResolvedValue(configOf({ model_id: BGE_M3.model_id, name: BGE_M3.name }));
    pick(select, BGE_M3.model_id);
    await waitFor(() => expect(screen.queryByText(/is part of Pro/)).toBeNull());
  });

  it('a model Core lists as locked shows the same card, tagged Pro, and is not saved', async () => {
    serveAll({
      '/knowledge/embeddings/config': () =>
        configOf({ options: [BGE_SMALL, BGE_M3, { ...OPENAI, locked: true }] }),
    });
    wrap(<EmbedderRow />);
    const select = await choice();
    expect(screen.getByRole('option', { name: /Text embedding 3 small · Pro/ })).toBeInTheDocument();
    pick(select, OPENAI.model_id);
    expect(await screen.findByText(/is part of Pro/)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/estimate'), expect.anything());
  });

  it('where the licence unlocks it there is no Pro card and no extra entry', async () => {
    serveAll({
      '/knowledge/embeddings/config': () =>
        configOf({ remote_unlocked: true, options: [BGE_SMALL, BGE_M3, OPENAI] }),
    });
    wrap(<EmbedderRow />);
    await choice();
    expect(screen.queryByRole('option', { name: 'Provider or GPU node' })).toBeNull();
    expect(
      screen.getByRole('option', { name: /Text embedding 3 small · Multilingual · Provider or node/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/is part of Pro/)).toBeNull();
  });
});

describe('a provider or a node, with Pro', () => {
  const estimate: EmbeddingEstimate = {
    estimate_id: 'est_9',
    model_id: OPENAI.model_id,
    passages: 9800,
    tokens: 2_450_000,
    extra_disk_mb: 61,
    free: false,
    cost_usd: 0.049,
    node: null,
    new_sources_note: 'New sources add about 1 cent while it runs.',
    expires_at: '2026-10-22T10:10:00Z',
  };
  const unlocked = () =>
    serveAll({
      '/knowledge/embeddings/config': () =>
        configOf({ remote_unlocked: true, options: [BGE_SMALL, BGE_M3, OPENAI] }),
      '/knowledge/embeddings/estimate': () => estimate,
    });

  it('shows the estimate first, and Switch and re-embed sends its id', async () => {
    unlocked();
    put.mockResolvedValue(
      configOf({
        model_id: OPENAI.model_id,
        name: OPENAI.name,
        remote_unlocked: true,
        options: [BGE_SMALL, BGE_M3, OPENAI],
      }),
    );
    wrap(<EmbedderRow />);
    pick(await choice(), OPENAI.model_id);
    const dialog = await screen.findByRole('dialog');
    expect(get).toHaveBeenCalledWith(
      '/knowledge/embeddings/estimate?model=openai%2Ftext-embedding-3-small',
      expect.anything(),
    );
    for (const line of [
      '9,800 passages to re-embed, about 2,450,000 tokens.',
      'Needs about 61 MB of extra disk until the old vectors are removed.',
      'Estimated cost $0.049.',
      'New sources add about 1 cent while it runs.',
    ])
      expect(within(dialog).getByText(line)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch and re-embed' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/knowledge/embeddings/config',
        { model_id: OPENAI.model_id, estimate_id: 'est_9' },
        expect.anything(),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await choice()).toHaveValue(OPENAI.model_id);
  });

  it('closing the dialog changes nothing', async () => {
    unlocked();
    wrap(<EmbedderRow />);
    const select = await choice();
    pick(select, OPENAI.model_id);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(put).not.toHaveBeenCalled();
    expect(select).toHaveValue(BGE_SMALL.model_id);
  });

  it('a lapsed licence shows the Pro card instead of a failed save', async () => {
    serveAll({
      '/knowledge/embeddings/config': () =>
        configOf({ remote_unlocked: false, options: [BGE_SMALL, BGE_M3, OPENAI] }),
      '/knowledge/embeddings/estimate': () => estimate,
    });
    put.mockRejectedValue(apiError(402, 'pro.feature_required', 'This is part of Pro', 'Turn Pro on.'));
    wrap(<EmbedderRow />);
    pick(await choice(), OPENAI.model_id);
    fireEvent.click(await screen.findByRole('button', { name: 'Switch and re-embed' }));
    expect(await screen.findByText(/is part of Pro/)).toBeInTheDocument();
    expect(useNotify.getState().history).toHaveLength(0);
  });

  it('an estimate that cannot be made is a toast, and nothing is chosen', async () => {
    serveAll({
      '/knowledge/embeddings/config': () =>
        configOf({ remote_unlocked: true, options: [BGE_SMALL, BGE_M3, OPENAI] }),
      '/knowledge/embeddings/estimate': () => {
        throw apiError(503, 'embed.unavailable', 'The provider is not answering', 'Try again in a minute.');
      },
    });
    wrap(<EmbedderRow />);
    const select = await choice();
    pick(select, OPENAI.model_id);
    await waitFor(() =>
      expect(useNotify.getState().toasts[0]).toMatchObject({ title: 'The provider is not answering' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(select).toHaveValue(BGE_SMALL.model_id));
  });
});

describe('Details', () => {
  it('stays closed, and holds the key, the dimension, the private model and the context line', async () => {
    serveAll({
      '/knowledge/embeddings': () =>
        statusOf({
          context: { enabled: true, state: 'waiting', done: 10, total: 20, today: 0, per_day: 3000 },
        }),
    });
    const { container } = wrap(<EmbedderRow />);
    await choice();
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText('Details')).toBeInTheDocument();
    expect(within(details).getByText(SMALL_KEY)).toBeInTheDocument();
    expect(within(details).getByText('384')).toBeInTheDocument();
    expect(
      within(details).getByText('Private notebooks use BGE small on this computer.'),
    ).toBeInTheDocument();
    expect(
      within(details).getByText('Passage context: 10 of 20, waiting for a quiet moment'),
    ).toBeInTheDocument();
  });
});

describe('finding the row', () => {
  it('is found by the words people search for, and does not read anything when it is not', async () => {
    serveAll();
    const found = render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <SearchContext.Provider value="multilingual">
            <EmbedderRow />
          </SearchContext.Provider>
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    expect(await choice()).toBeInTheDocument();
    found.unmount();
    for (const word of ['embedding', 'meaning', 'bge', 'ollama']) {
      const r = render(
        <QueryClientProvider client={queryClient}>
          <Tooltip.Provider>
            <SearchContext.Provider value={word}>
              <EmbedderRow />
            </SearchContext.Provider>
          </Tooltip.Provider>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole('heading', { name: 'Meaning search' }), word).toBeInTheDocument();
      r.unmount();
    }
    get.mockClear();
    queryClient.clear();
    render(
      <QueryClientProvider client={queryClient}>
        <SearchContext.Provider value="zzz-nothing">
          <EmbedderRow />
        </SearchContext.Provider>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('heading', { name: 'Meaning search' })).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('is brought into view and focused when something asks, with the suggested model pointed out', async () => {
    serveAll();
    useEmbedderFocus.getState().ask('ollama/bge-m3');
    wrap(<EmbedderRow />);
    const select = await choice();
    await waitFor(() => expect(select).toHaveFocus());
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(useEmbedderFocus.getState().request).toBeNull();
    expect(
      screen.getByRole('option', { name: 'BGE-M3 · Multilingual · On this computer · Suggested' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Suggested for sources in several languages: BGE-M3.')).toBeInTheDocument();
    // Pointing at a model changes nothing.
    expect(select).toHaveValue(BGE_SMALL.model_id);
    expect(put).not.toHaveBeenCalled();
    // Choosing anything takes the pointer away.
    put.mockResolvedValue(configOf({ model_id: BGE_M3.model_id, name: BGE_M3.name }));
    pick(select, BGE_M3.model_id);
    await waitFor(() => expect(screen.queryByText(/Suggested for sources/)).toBeNull());
  });

  it('ignores a request that went stale while the row could not be drawn', async () => {
    serveAll();
    useEmbedderFocus.setState({ request: { model: 'ollama/bge-m3', at: Date.now() - 60_000 } });
    wrap(<EmbedderRow />);
    const select = await choice();
    await waitFor(() => expect(useEmbedderFocus.getState().request).toBeNull());
    expect(select).not.toHaveFocus();
    expect(screen.queryByText(/Suggested for sources/)).toBeNull();
  });

  it('with no model named it only focuses the choice', async () => {
    serveAll();
    wrap(<EmbedderRow />);
    const select = await choice();
    useEmbedderFocus.getState().ask();
    await waitFor(() => expect(select).toHaveFocus());
    expect(screen.queryByText(/Suggested for sources/)).toBeNull();
  });
});
