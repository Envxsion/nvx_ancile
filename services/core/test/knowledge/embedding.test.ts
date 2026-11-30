/**
 * ------------------------------------------------------------------
 *  Title    |  Meaning search: the choice, the estimate, the Pro gate
 *  Ref      |  SR4 · docs/configuration.md (Changing the embedding model)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  One model per install. Ollama and the model on this
 *           |  computer are free; a provider or a node is Pro and needs a
 *           |  fresh cost estimate first. The knowledge service is sent
 *           |  the whole config at start and after each change, until it
 *           |  has it. The model facts (prefixes, size, languages) and
 *           |  the search hook that keeps a private notebook's query here.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeModels } from '../../src/compute/bridge';
import { setOllamaEndpoint } from '../../src/engines/local';
import { embeddingFactsOf, withPrefix } from '../../src/gateway/embedding-models';
import { knowledgeClient } from '../../src/knowledge/client';
import { EmbeddingService, MAX_DIMENSIONS } from '../../src/knowledge/embedding';
import { MemorySettings } from '../../src/settings';

const model = (id: string, provider: string, over: Partial<ModelConfig> = {}): ModelConfig =>
  ({
    id,
    provider,
    provider_model: over.provider_model ?? id.split('/')[1],
    display_name: id,
    via: 'direct',
    family: 'x',
    context_window: 512,
    max_output: 1,
    capabilities: ['embeddings'],
    price: { input_per_mtok: 0, output_per_mtok: 0 },
    enabled: true,
    ...over,
  }) as ModelConfig;

const MODELS = [
  model('local/bge-small-en-v1.5', 'local', { provider_model: 'BAAI/bge-small-en-v1.5' }),
  model('local/paraphrase-multilingual-minilm-l12-v2', 'local', {
    provider_model: 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
  }),
  model('ollama/bge-m3', 'ollama', { provider_model: 'bge-m3' }),
  model('ollama/nomic-embed-text', 'ollama', { provider_model: 'nomic-embed-text' }),
  model('openai/text-embedding-3-small', 'openai', {
    price: { input_per_mtok: 0.02, output_per_mtok: 0 },
  }),
  model('node/bge-m3', 'node', {
    provider_model: 'node/bge-m3',
    via: 'controller',
    runs_on: 'rented',
  }),
  model('openai/text-embedding-3-large', 'openai', { embedding: { dim: 5000 } }),
];

function world(
  o: {
    pro?: boolean;
    notPulled?: string[];
    knFails?: boolean;
    status?: unknown;
    outbox?: boolean;
    txFails?: boolean;
  } = {},
) {
  const settings = new MemorySettings();
  const kn = {
    get: vi.fn(async (path: string) => {
      if (path === '/embeddings/counts') return { passages: 10_000, tokens: 5_000_000 };
      if (path.startsWith('/embeddings/local')) return { installed: path.includes('bge-small') };
      if (path === '/embeddings')
        return o.status ?? { configured_model_key: 'local/BAAI/bge-small-en-v1.5', active_model_key: null };
      throw new Error(`unexpected GET ${path}`);
    }),
    put: vi.fn(async (_p: string, _b: unknown) => {
      if (o.knFails) throw new Error('knowledge is starting');
      return {};
    }),
    post: vi.fn(async () => ({ ok: true })),
  };
  // IB1b: a fake outbox. The transaction commits its settings writes only if the whole callback finishes.
  const enqueued: { topic: string; payload: unknown }[] = [];
  const outbox = {
    transaction: async <T>(fn: (tx: never) => Promise<T>): Promise<T> => {
      const pendingSettings: [string, unknown][] = [];
      const pendingMessages: { topic: string; payload: unknown }[] = [];
      (outbox as unknown as { _s: typeof pendingSettings; _m: typeof pendingMessages })._s = pendingSettings;
      (outbox as unknown as { _s: typeof pendingSettings; _m: typeof pendingMessages })._m = pendingMessages;
      const out = await fn({} as never);
      if (o.txFails) throw new Error('the transaction failed');
      for (const [k, v] of pendingSettings) await settings.set(k, v);
      enqueued.push(...pendingMessages);
      return out;
    },
    saveSetting: async (_tx: never, key: string, value: unknown) => {
      (outbox as unknown as { _s: [string, unknown][] })._s.push([key, value]);
    },
    enqueue: (async (_tx: never, topic: string, payload: unknown) => {
      (outbox as unknown as { _m: { topic: string; payload: unknown }[] })._m.push({ topic, payload });
      return 'queued';
    }) as never,
  };
  const svc = new EmbeddingService({
    settings,
    registry: {
      all: () => MODELS,
      getExact: (id: string) => MODELS.find((m) => m.id === id),
      status: (m: ModelConfig) => (o.notPulled?.includes(m.id) ? 'not_pulled' : 'ready'),
    } as never,
    kn: kn as never,
    hasFeature: () => o.pro === true,
    nodeHourlyUsd: async () => 0.44,
    retryMs: 5,
    ...(o.outbox && { outbox }),
  });
  return { svc, kn, settings, enqueued, outbox };
}

afterEach(() => setOllamaEndpoint(undefined));

describe('what the options are', () => {
  it('starts on the model Knowledge started with, and lists local ones first, a provider locked without Pro', async () => {
    const { svc } = world();
    const v = await svc.view();
    expect(v).toMatchObject({
      model_id: 'local/bge-small-en-v1.5',
      local_model_id: 'local/bge-small-en-v1.5',
      remote_unlocked: false,
    });
    const byId = Object.fromEntries(v.options.map((o) => [o.model_id, o]));
    expect(byId['ollama/bge-m3']).toMatchObject({
      local: true,
      multilingual: true,
      dim: 1024,
      locked: false,
    });
    expect(byId['openai/text-embedding-3-small']).toMatchObject({ local: false, locked: true });
    expect(byId['local/paraphrase-multilingual-minilm-l12-v2']).toMatchObject({
      installed: false,
      note: 'Downloads on first use',
      multilingual: true,
    });
    expect(v.options[0]?.local).toBe(true);
  });

  it('leaves out an Ollama model that is not pulled, and unlocks a provider with Pro', async () => {
    const { svc } = world({ pro: true, notPulled: ['ollama/nomic-embed-text'] });
    const v = await svc.view();
    expect(v.options.map((o) => o.model_id)).not.toContain('ollama/nomic-embed-text');
    expect(v.remote_unlocked).toBe(true);
    expect(v.options.find((o) => o.model_id === 'openai/text-embedding-3-small')?.locked).toBe(false);
  });
});

describe('choosing a model', () => {
  it('sends Knowledge the whole config, resolved, and remembers the choice', async () => {
    const { svc, kn, settings } = world();
    const v = await svc.set({ model_id: 'ollama/bge-m3' });
    expect(v).toMatchObject({ model_id: 'ollama/bge-m3', local_model_id: 'ollama/bge-m3' });
    expect(await settings.get('embedding.config')).toEqual({
      model_id: 'ollama/bge-m3',
      local_model_id: 'ollama/bge-m3',
    });
    expect(kn.put).toHaveBeenCalledWith('/embeddings/config', {
      primary: expect.objectContaining({
        model_id: 'ollama/bge-m3',
        via: 'gateway',
        provider_model: 'bge-m3',
        dim: 1024,
        local: true,
        multilingual: true,
        max_tokens: 8192,
      }),
      local: expect.objectContaining({ model_id: 'ollama/bge-m3' }),
    });
  });

  it('runs fastembed inside Knowledge, not through the gateway', async () => {
    const { svc, kn } = world();
    await svc.set({ model_id: 'local/paraphrase-multilingual-minilm-l12-v2' });
    const sent = kn.put.mock.calls[0]?.[1] as { primary: { via: string; provider_model: string } };
    expect(sent.primary).toMatchObject({
      via: 'fastembed',
      provider_model: 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
    });
  });

  it('refuses a model that is unknown, not pulled, or too large to index', async () => {
    const { svc } = world({ notPulled: ['ollama/bge-m3'], pro: true });
    await expect(svc.set({ model_id: 'ollama/nope' })).rejects.toMatchObject({ code: 'embed.model_unknown' });
    await expect(svc.set({ model_id: 'ollama/bge-m3' })).rejects.toMatchObject({
      code: 'embed.model_missing',
      hint: expect.stringContaining('Settings → Models'),
    });
    const est = await svc.estimate('openai/text-embedding-3-large');
    await expect(
      svc.set({ model_id: 'openai/text-embedding-3-large', estimate_id: est.estimate_id }),
    ).rejects.toMatchObject({ code: 'embed.dimension_unsupported' });
    expect(MAX_DIMENSIONS).toBe(4000);
  });

  it('keeps the choice and pushes again until Knowledge has it', async () => {
    const w = world({ knFails: true });
    await w.svc.set({ model_id: 'ollama/bge-m3' });
    expect(w.svc.owed).toBe(true);
    w.kn.put.mockImplementation(async () => ({}));
    expect(await w.svc.push()).toBe(true);
    expect(w.svc.owed).toBe(false);
  });

  it('carries a stopped job on when the same model is chosen again', async () => {
    const { svc, kn } = world();
    await svc.set({ model_id: 'ollama/bge-m3' });
    expect(kn.post).not.toHaveBeenCalled();
    await svc.set({ model_id: 'ollama/bge-m3' });
    expect(kn.post).toHaveBeenCalledWith('/embeddings/resume');
  });

  it('sends nothing until something was chosen, so an install keeps its own default', async () => {
    const { svc, kn } = world();
    expect(await svc.push()).toBe(true);
    expect(kn.put).not.toHaveBeenCalled();
  });
});

describe('IB1b: a change of model reaches Knowledge by the outbox', () => {
  it('records the choice and the message together, and sends nothing over HTTP', async () => {
    const { svc, kn, settings, enqueued } = world({ outbox: true });
    await svc.set({ model_id: 'ollama/bge-m3' });
    expect(kn.put).not.toHaveBeenCalled();
    expect(svc.owed).toBe(false);
    expect(await settings.get('embedding.config')).toMatchObject({ model_id: 'ollama/bge-m3' });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]?.topic).toBe('embed.config.changed');
    expect(enqueued[0]?.payload).toMatchObject({
      primary: { model_id: 'ollama/bge-m3', via: 'gateway', provider_model: 'bge-m3', dim: 1024 },
      local: { model_id: 'ollama/bge-m3', via: 'gateway' },
    });
  });

  it('a failed transaction keeps neither the choice nor the message', async () => {
    const { svc, settings, enqueued } = world({ outbox: true, txFails: true });
    await expect(svc.set({ model_id: 'ollama/bge-m3' })).rejects.toThrow('the transaction failed');
    expect(enqueued).toHaveLength(0);
    expect(await settings.get('embedding.config')).toBeUndefined();
  });

  it('still settles a Knowledge that started fresh with the HTTP push at start, and carries a stopped job on', async () => {
    const { svc, kn } = world({ outbox: true });
    await svc.set({ model_id: 'ollama/bge-m3' });
    expect(await svc.push()).toBe(true);
    expect(kn.put).toHaveBeenCalledTimes(1);
    await svc.set({ model_id: 'ollama/bge-m3' });
    expect(kn.post).toHaveBeenCalledWith('/embeddings/resume');
  });
});

describe('a provider or a node is Pro, and costs a look first', () => {
  it('is refused without Pro, whatever the estimate', async () => {
    const { svc } = world({ pro: false });
    const est = await svc.estimate('openai/text-embedding-3-small');
    await expect(
      svc.set({ model_id: 'openai/text-embedding-3-small', estimate_id: est.estimate_id }),
    ).rejects.toMatchObject({ code: 'pro.feature_required', status: 402 });
  });

  it('needs the estimate of that model, once, within ten minutes', async () => {
    const { svc, kn } = world({ pro: true });
    await expect(svc.set({ model_id: 'openai/text-embedding-3-small' })).rejects.toMatchObject({
      code: 'embed.estimate_needed',
    });
    const other = await svc.estimate('node/bge-m3');
    await expect(
      svc.set({ model_id: 'openai/text-embedding-3-small', estimate_id: other.estimate_id }),
    ).rejects.toMatchObject({ code: 'embed.estimate_needed' });
    const est = await svc.estimate('openai/text-embedding-3-small');
    await svc.set({ model_id: 'openai/text-embedding-3-small', estimate_id: est.estimate_id });
    expect(kn.put).toHaveBeenCalledTimes(1);
    // Spent: it cannot be used for another switch.
    await svc.set({ model_id: 'ollama/bge-m3' });
    await expect(
      svc.set({ model_id: 'openai/text-embedding-3-small', estimate_id: est.estimate_id }),
    ).rejects.toMatchObject({ code: 'embed.estimate_needed' });
  });

  it('keeps private notebooks on the model of this computer when the main one is a provider', async () => {
    const { svc, kn } = world({ pro: true });
    await svc.set({ model_id: 'ollama/bge-m3' });
    const est = await svc.estimate('openai/text-embedding-3-small');
    const v = await svc.set({ model_id: 'openai/text-embedding-3-small', estimate_id: est.estimate_id });
    expect(v).toMatchObject({ model_id: 'openai/text-embedding-3-small', local_model_id: 'ollama/bge-m3' });
    const sent = kn.put.mock.calls.at(-1)?.[1] as {
      primary: { local: boolean };
      local: { model_id: string; local: boolean };
    };
    expect(sent.primary.local).toBe(false);
    expect(sent.local).toMatchObject({ model_id: 'ollama/bge-m3', local: true });
  });

  it('adds up what it will cost: tokens at list price for a provider, the hourly rate for a node, nothing for Ollama', async () => {
    const { svc } = world({ pro: true });
    const provider = await svc.estimate('openai/text-embedding-3-small');
    expect(provider).toMatchObject({ passages: 10_000, tokens: 5_000_000, free: false, node: null });
    expect(provider.cost_usd).toBeCloseTo(0.1, 6);
    expect(provider.extra_disk_mb).toBeGreaterThan(0);
    const node = await svc.estimate('node/bge-m3');
    expect(node).toMatchObject({ free: false, cost_usd: null, node: { hourly_usd: 0.44, minutes: null } });
    const local = await svc.estimate('ollama/bge-m3');
    expect(local).toMatchObject({ free: true, cost_usd: null, node: null });
    expect(local.new_sources_note).toContain('costs nothing but time');
  });

  it('counts an Ollama at a public address as not free of the privacy rules, but still free of charge', async () => {
    setOllamaEndpoint('https://ollama.example.com');
    const { svc } = world();
    const est = await svc.estimate('ollama/bge-m3');
    expect(est.cost_usd).toBe(0);
    expect(est.free).toBe(false);
    // It is Ollama, so choosing it needs no Pro.
    const v = await svc.set({ model_id: 'ollama/bge-m3' });
    expect(v.model_id).toBe('ollama/bge-m3');
  });
});

describe('what a model needs', () => {
  it('knows the common families by name, with their prefixes and languages', () => {
    expect(embeddingFactsOf({ provider_model: 'bge-m3:latest' })).toMatchObject({
      dim: 1024,
      multilingual: true,
    });
    expect(embeddingFactsOf({ provider_model: 'nomic-embed-text' })).toMatchObject({
      query_prefix: 'search_query: ',
      document_prefix: 'search_document: ',
      multilingual: false,
    });
    expect(embeddingFactsOf({ provider_model: 'mxbai-embed-large:335m' }).query_prefix).toContain(
      'Represent',
    );
    expect(embeddingFactsOf({ provider_model: 'granite-embedding:278m' }).multilingual).toBe(true);
    expect(embeddingFactsOf({ provider_model: 'some-unknown-model' })).toEqual({ multilingual: false });
    expect(embeddingFactsOf({ provider_model: 'multilingual-e5-large' }).multilingual).toBe(true);
  });

  it("lets a model's own block win over the name", () => {
    expect(
      embeddingFactsOf({ provider_model: 'bge-m3', embedding: { dim: 256, document_prefix: 'doc: ' } }),
    ).toMatchObject({ dim: 256, document_prefix: 'doc: ', max_tokens: 8192 });
    expect(withPrefix({ document_prefix: 'doc: ' }, ['a'], 'document')).toEqual(['doc: a']);
    expect(withPrefix({ document_prefix: 'doc: ' }, ['a'], 'query')).toEqual(['a']);
  });

  it('lists a node that serves an embedding model as an embedder, and never a chat model', () => {
    const [embed, chat] = nodeModels([
      {
        id: 'n1',
        name: 'Pod',
        gpu_type: 'A40',
        provider: 'runpod',
        served_models: ['BAAI/bge-m3', 'qwen3-72b'],
        observed_state: 'running',
      },
    ]);
    expect(embed?.capabilities).toEqual(['embeddings']);
    expect(chat?.capabilities).toEqual([]);
  });
});

describe('every search keeps a private notebook query on this computer', () => {
  function app(local: (id: string) => boolean) {
    const sent: unknown[] = [];
    const fetchImpl = (async (_url: unknown, init: RequestInit) => {
      sent.push(init.body ? JSON.parse(String(init.body)) : null);
      return new Response('{"hits":[],"mode":"hybrid","embedder":null,"ms":1}', {
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const kn = knowledgeClient({
      baseUrl: 'http://kn.test',
      serviceToken: 't',
      fetch: fetchImpl,
      searchLocalOnly: async (b) => typeof b.notebook_id === 'string' && local(b.notebook_id),
    });
    return { kn, sent };
  }

  it('marks the search local_only for a private notebook, whoever sent it', async () => {
    const { kn, sent } = app((id) => id === 'nb_private');
    await kn.post('/search', { workspace_id: 'w', notebook_id: 'nb_private', query: 'q' });
    await kn.post('/search', { workspace_id: 'w', notebook_id: 'nb_open', query: 'q' });
    await kn.post('/search', { workspace_id: 'w', query: 'q' });
    expect(sent.map((b) => (b as { local_only: boolean }).local_only)).toEqual([true, false, false]);
  });

  it('lets a caller ask for more, never for less, and does not touch other calls', async () => {
    const { kn, sent } = app(() => true);
    await kn.post('/search', { notebook_id: 'nb_x', query: 'q', local_only: false });
    await kn.post('/search', { query: 'q', local_only: true });
    await kn.post('/embeddings/check');
    expect((sent[0] as { local_only: boolean }).local_only).toBe(true);
    expect((sent[1] as { local_only: boolean }).local_only).toBe(true);
    expect(sent[2]).toBeNull();
  });

  it('keeps the query here when the scope cannot be read', async () => {
    const sent: unknown[] = [];
    const kn = knowledgeClient({
      baseUrl: 'http://kn.test',
      serviceToken: 't',
      fetch: (async (_u: unknown, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return new Response('{"hits":[]}');
      }) as typeof fetch,
      searchLocalOnly: async () => {
        throw new Error('scope store is down');
      },
    });
    await kn.post('/search', { notebook_id: 'nb_x', query: 'q' });
    expect((sent[0] as { local_only: boolean }).local_only).toBe(true);
  });
});
