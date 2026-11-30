/**
 * SR4: the mixed-language hint in the Sources panel stops quoting an environment variable and
 * becomes a button that opens Settings → Sources on the Meaning search row, with the multilingual
 * model pointed out. And the global event stream keeps that row live without polling.
 */
import type { NotebookLanguages } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const params = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const navigate = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useParams: () => params,
    useNavigate: () => navigate,
    useRouterState: () => '/',
    useSearch: () => ({}),
    Link: ({ children, to, className }: { children: ReactNode; to: string; className?: string }) => (
      <a href={to} className={className}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { SourcesPanel } from '../src/drawer/SourcesPanel';
import * as demo from '../src/fixtures/demo';
import { api } from '../src/lib/api';
import { keys } from '../src/lib/data';
import { useGlobalEvents } from '../src/lib/events';
import { queryClient } from '../src/lib/query';
import { EMBED_STATUS_KEY, useEmbedderFocus } from '../src/sources/embedder';
import { useUi } from '../src/state/ui';
import { M3_KEY, runningStatus, SMALL_KEY, statusOf } from './embedFixtures';

const get = vi.mocked(api.get);
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const languages = (over: Partial<NotebookLanguages> = {}): NotebookLanguages => ({
  languages: [
    { code: 'en', sources: 3 },
    { code: 'de', sources: 2 },
  ],
  mixed: true,
  embedder: { model: 'BAAI/bge-small-en-v1.5', multilingual: false },
  multilingual_option: 'ollama/bge-m3',
  ...over,
});

function serveLanguages(over: Partial<NotebookLanguages> = {}) {
  get.mockImplementation(async (path: string) => {
    if (path === '/notebooks/nb_1/languages') return languages(over);
    return { items: [], next_cursor: null };
  });
}

beforeEach(() => {
  for (const k of Object.keys(params)) delete params[k];
  params.notebookId = 'nb_1';
  useUi.setState({ demo: false, viewer: null });
  queryClient.clear();
  // Two sources: the hint is only drawn for a notebook that has more than one.
  queryClient.setQueryData(keys.sources('nb_1'), demo.sources.slice(0, 2));
  navigate.mockReset();
  get.mockReset();
  useEmbedderFocus.getState().clear();
});

describe('the mixed-language hint', () => {
  it('opens Settings → Sources on the multilingual model, and no longer quotes an environment variable', async () => {
    serveLanguages();
    wrap(<SourcesPanel />);
    const button = await screen.findByRole('button', { name: 'Use a multilingual model' });
    expect(
      screen.getByText(/These sources are in English and German, and search reads English best/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy the setting' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/KNOWLEDGE_EMBED_MODEL/);
    fireEvent.click(button);
    expect(navigate).toHaveBeenCalledWith({
      to: '/settings/$group',
      params: { group: 'knowledge' },
      hash: 'embedding',
    });
    expect(useEmbedderFocus.getState().request?.model).toBe('ollama/bge-m3');
  });

  it.each([
    ['the sources are in one language', { mixed: false }],
    [
      'the model already reads several languages',
      { embedder: { model: 'ollama/bge-m3', multilingual: true } },
    ],
    ['there is no multilingual model to offer', { multilingual_option: null }],
  ])('is not drawn when %s', async (_name, over) => {
    serveLanguages(over as Partial<NotebookLanguages>);
    wrap(<SourcesPanel />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/notebooks/nb_1/languages'));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByRole('button', { name: 'Use a multilingual model' })).toBeNull();
  });
});

/* ---- The global stream -------------------------------------------------- */

class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  send(event: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  /** What Core sends: a bus message, with the event's fields as its payload. */
  bus(event: { type: string; seq: number; at: string } & Record<string, unknown>) {
    const { type, seq, at, ...payload } = event;
    this.send({
      id: '01JC0000000000000000000000',
      seq,
      at,
      kind: 'event',
      topic: type,
      v: 1,
      trace_id: null,
      cause: null,
      correlation: null,
      principal: 'service:knowledge',
      scope: {},
      privacy: 'standard',
      trust: 'own',
      key: 'embed',
      payload,
    });
  }
}

function Stream() {
  useGlobalEvents();
  return null;
}

describe('embed.progress and embed.reindex.started on the global stream', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    FakeEventSource.last = null;
    get.mockReset();
    get.mockResolvedValue(statusOf());
  });
  afterEach(() => vi.unstubAllGlobals());

  const at = '2026-10-22T10:00:00.000Z';

  it('moves the cached job without asking Core again', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, runningStatus());
    wrap(<Stream />);
    const stream = FakeEventSource.last;
    expect(stream?.url).toContain('/api/v1/events');
    stream?.bus({
      type: 'embed.progress',
      seq: 1,
      at,
      status: 'running',
      target_model_key: M3_KEY,
      done: 6000,
      total: 9800,
      percent: 61,
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed).toMatchObject({
        status: 'running',
        done: 6000,
        percent: 61,
      }),
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('a switch that starts, and one that pauses, are read again for what the event does not say', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, statusOf());
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    wrap(<Stream />);
    FakeEventSource.last?.bus({
      type: 'embed.reindex.started',
      seq: 1,
      at,
      target_model_key: SMALL_KEY,
      total: 120,
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed).toMatchObject({
        status: 'running',
        target_model_key: SMALL_KEY,
        total: 120,
        done: 0,
      }),
    );
    FakeEventSource.last?.bus({
      type: 'embed.progress',
      seq: 2,
      at,
      status: 'paused',
      target_model_key: SMALL_KEY,
      done: 10,
      total: 120,
      percent: 8,
      reason: 'ollama_down',
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed).toMatchObject({
        status: 'paused',
        reason: 'ollama_down',
      }),
    );
    expect(spy).toHaveBeenCalledWith({ queryKey: EMBED_STATUS_KEY });
  });
});
