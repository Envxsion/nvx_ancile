/**
 * ------------------------------------------------------------------
 *  Title    |  Knowledge's calls through the internal endpoint (SR4)
 *  Ref      |  docs/api.md (Internal) · docs/privacy.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  POST /internal/v1/openai/embeddings is real: one model by
 *           |  its id, the notebooks the data belongs to in metadata,
 *           |  a provider or a node only with Pro, a background call
 *           |  only when nothing else is running. The chat endpoint
 *           |  applies the same privacy check to a Knowledge call, so
 *           |  the chunk context job cannot reach a hosted model with a
 *           |  private notebook's passage either.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { EmbedBackend } from '../../src/gateway/embed';
import { Gateway } from '../../src/gateway/gateway';
import { internalRoutes } from '../../src/internal/openai';
import { errorHandler } from '../../src/obs/errors';
import { MemoryCallLedger } from '../../src/usage/ledger';

const embedModel = (id: string, provider: string, over: Partial<ModelConfig> = {}): ModelConfig =>
  ({
    id,
    provider,
    provider_model: id.split('/')[1],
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

const MODELS = new Map(
  [
    embedModel('ollama/bge-m3', 'ollama'),
    embedModel('openai/text-embedding-3-small', 'openai', {
      price: { input_per_mtok: 0.02, output_per_mtok: 0 },
    }),
  ].map((m) => [m.id, m]),
);

function app(opts: { pro?: boolean; busy?: boolean; privateIds?: string[] } = {}) {
  const calls: string[] = [];
  const backend: EmbedBackend = {
    async embed(m, texts) {
      calls.push(m.id);
      return { vectors: texts.map(() => [0.5, 0.5]), inputTokens: texts.length };
    },
  };
  const privateIds = new Set(opts.privateIds ?? ['nb_private']);
  const gateway = new Gateway({
    client: {} as never,
    embedBackend: backend,
    keepsLocal: async (id) => privateIds.has(id),
    ledger: new MemoryCallLedger(),
    breaker: new CircuitBreaker(),
  }).as('knowledge');
  const routes = new Hono().onError(errorHandler);
  routes.route(
    '/',
    internalRoutes({
      registry: { getExact: (id: string) => MODELS.get(id), get: (id: string) => MODELS.get(id) } as never,
      gateway,
      keepsLocal: async (id) => privateIds.has(id),
      hasFeature: () => opts.pro === true,
      admitBackground: async () => (opts.busy ? { ok: false, retryAfterS: 30 } : { ok: true }),
    }),
  );
  const post = (body: unknown) =>
    routes.request('/openai/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { post, calls };
}

describe('POST /openai/embeddings', () => {
  it('answers an OpenAI list for the model asked for, counting its tokens', async () => {
    const { post, calls } = app();
    const res = await post({
      model: 'ollama/bge-m3',
      input: ['a', 'b'],
      metadata: { notebook_ids: 'nb_open' },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      model: string;
      data: { index: number; embedding: number[] }[];
      usage: { prompt_tokens: number };
    };
    expect(json.model).toBe('ollama/bge-m3');
    expect(json.data.map((d) => d.index)).toEqual([0, 1]);
    expect(json.usage.prompt_tokens).toBe(2);
    expect(calls).toEqual(['ollama/bge-m3']);
  });

  it('takes one string as well as a list', async () => {
    const { post } = app();
    const res = await post({ model: 'ollama/bge-m3', input: 'one' });
    expect(((await res.json()) as { data: unknown[] }).data).toHaveLength(1);
  });

  it('refuses a model it does not know, as a model that is not there', async () => {
    const { post, calls } = app();
    const res = await post({ model: 'ollama/nope', input: ['x'] });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('embed.model_missing');
    expect(calls).toEqual([]);
  });

  it('keeps a private notebook off a hosted model, with a plain error and nothing sent', async () => {
    const { post, calls } = app({ pro: true });
    const res = await post({
      model: 'openai/text-embedding-3-small',
      input: ['a private passage'],
      metadata: { notebook_ids: 'nb_open,nb_private' },
    });
    expect(res.status).toBe(403);
    const e = ((await res.json()) as { error: { code: string; title: string; hint: string } }).error;
    expect(e.code).toBe('embed.kept_local');
    expect(e.hint).toContain('Private');
    expect(calls).toEqual([]);
  });

  it('refuses a hosted model that is not told which notebooks the data belongs to', async () => {
    const { post, calls } = app({ pro: true });
    const res = await post({ model: 'openai/text-embedding-3-small', input: ['x'] });
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('needs Pro for a provider, and lets Ollama through without it', async () => {
    const free = app({ pro: false });
    const res = await free.post({
      model: 'openai/text-embedding-3-small',
      input: ['x'],
      metadata: { notebook_ids: 'nb_open' },
    });
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('pro.feature_required');
    expect(free.calls).toEqual([]);
    expect((await free.post({ model: 'ollama/bge-m3', input: ['x'] })).status).toBe(200);

    const pro = app({ pro: true });
    const ok = await pro.post({
      model: 'openai/text-embedding-3-small',
      input: ['x'],
      metadata: { notebook_ids: 'nb_open' },
    });
    expect(ok.status).toBe(200);
  });

  it('puts a background call off while something else is running, and says when to ask again', async () => {
    const { post, calls } = app({ busy: true });
    const res = await post({ model: 'ollama/bge-m3', input: ['x'], metadata: { priority: 'background' } });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('30');
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('gateway.busy');
    expect(calls).toEqual([]);
    // A foreground call is never put off.
    expect((await post({ model: 'ollama/bge-m3', input: ['x'] })).status).toBe(200);
  });

  it('refuses more than 256 inputs and an empty list', async () => {
    const { post } = app();
    expect((await post({ model: 'ollama/bge-m3', input: new Array(257).fill('x') })).status).toBe(400);
    expect((await post({ model: 'ollama/bge-m3', input: [] })).status).toBe(400);
  });
});

describe('a Knowledge chat call (the chunk context job)', () => {
  const local = { ...embedModel('ollama/qwen3-4b', 'ollama'), capabilities: [] };
  const hosted = { ...embedModel('openai/gpt-x', 'openai'), capabilities: [] };

  function chat(models: ModelConfig[], privateIds = ['nb_private']) {
    const used: string[] = [];
    const gateway = {
      as() {
        return this;
      },
      async *stream(chain: ModelConfig[]) {
        used.push(...chain.map((m) => m.id));
        yield { type: 'model', modelId: chain[0]?.id };
        yield { type: 'chunk', modelId: chain[0]?.id, chunk: { type: 'text', delta: 'ok' } };
        yield {
          type: 'chunk',
          modelId: chain[0]?.id,
          chunk: { type: 'finish', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 } },
        };
      },
    };
    const routes = internalRoutes({
      registry: {
        get: (id: string) => models.find((m) => m.id === id),
        getExact: (id: string) => models.find((m) => m.id === id),
        chain: () => models,
      } as never,
      gateway: gateway as never,
      keepsLocal: async (id) => privateIds.includes(id),
      admitBackground: async () => ({ ok: true }),
    });
    const post = (metadata: Record<string, string>, model = 'task:knowledge.context') =>
      routes.request('/openai/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'x' }], metadata }),
      });
    return { post, used };
  }

  it('drops a hosted model from the chain for a private notebook, and keeps the local one', async () => {
    const { post, used } = chat([hosted, local]);
    const res = await post({ purpose: 'knowledge', notebook_ids: 'nb_private' });
    expect(res.status).toBe(200);
    expect(used).toEqual(['ollama/qwen3-4b']);
  });

  it('refuses with the same error when only hosted models are left', async () => {
    const { post, used } = chat([hosted]);
    const res = await post({ purpose: 'knowledge', notebook_ids: 'nb_private' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('embed.kept_local');
    expect(used).toEqual([]);
  });

  it('treats a Knowledge call that names no notebook as kept local', async () => {
    const { post, used } = chat([hosted, local]);
    await post({ purpose: 'knowledge' });
    expect(used).toEqual(['ollama/qwen3-4b']);
  });

  it('leaves other callers (the agent engine) as they were', async () => {
    const { post, used } = chat([hosted, local]);
    await post({}, 'openai/gpt-x');
    expect(used).toEqual(['openai/gpt-x', 'ollama/qwen3-4b']);
  });
});
