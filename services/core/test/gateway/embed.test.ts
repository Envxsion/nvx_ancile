/**
 * ------------------------------------------------------------------
 *  Title    |  Embeddings through the gateway (SR4)
 *  Ref      |  docs/privacy.md · docs/models.md (Meaning search)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Private and local-only notebooks never reach a model that
 *           |  is not on this computer or your network: the check is in
 *           |  Gateway.embed, made on every call, and a strict fake that
 *           |  records every outbound call proves nothing left. Also:
 *           |  one model with no fallback, the model's prefixes, retries
 *           |  after a dropped connection, and the ledger row.
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { afterEach, describe, expect, it } from 'vitest';
import { setOllamaEndpoint } from '../../src/engines/local';
import { type EmbedBackend, HttpEmbedBackend } from '../../src/gateway/embed';
import { Gateway } from '../../src/gateway/gateway';
import { MemoryCallLedger } from '../../src/usage/ledger';

const model = (over: Partial<ModelConfig> & { id: string; provider: string }): ModelConfig =>
  ({
    provider_model: over.id.split('/')[1],
    display_name: over.id,
    via: 'direct',
    family: 'x',
    context_window: 512,
    max_output: 1,
    capabilities: ['embeddings'],
    price: { input_per_mtok: 0, output_per_mtok: 0 },
    enabled: true,
    ...over,
  }) as ModelConfig;

const cloud = model({
  id: 'openai/text-embedding-3-small',
  provider: 'openai',
  price: { input_per_mtok: 0.02, output_per_mtok: 0 },
});
const ollama = model({ id: 'ollama/bge-m3', provider: 'ollama', provider_model: 'bge-m3' });
const nomic = model({
  id: 'ollama/nomic-embed-text',
  provider: 'ollama',
  provider_model: 'nomic-embed-text',
});

/** Records every call that would leave the gateway, and answers a vector per text. */
function backend(opts: { tokens?: number | null; failWith?: unknown[] } = {}) {
  const calls: { model: string; texts: string[] }[] = [];
  const failures = [...(opts.failWith ?? [])];
  const b: EmbedBackend = {
    async embed(m, texts) {
      calls.push({ model: m.id, texts });
      const f = failures.shift();
      if (f) throw f;
      return {
        vectors: texts.map((_, i) => [i + 1, 0, 0]),
        inputTokens: opts.tokens === undefined ? 40 : opts.tokens,
      };
    },
  };
  return { b, calls };
}

const privateIds = new Set(['nb_private', 'nb_local_only']);
const keepsLocal = async (id: string) => privateIds.has(id);

function gatewayWith(b: EmbedBackend, extra: { keepsLocal?: typeof keepsLocal | null } = {}) {
  const ledger = new MemoryCallLedger();
  const g = new Gateway({
    client: {} as never,
    embedBackend: b,
    ...(extra.keepsLocal === null ? {} : { keepsLocal: extra.keepsLocal ?? keepsLocal }),
    ledger,
    breaker: new CircuitBreaker(),
    sleep: async () => undefined,
  }).as('knowledge');
  return { g, ledger };
}

afterEach(() => setOllamaEndpoint(undefined));

describe('a private notebook never reaches a model that is not local', () => {
  it('refuses a cloud embedder for a private notebook before anything is sent', async () => {
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    const err = await g.embed(cloud, ['a private passage'], { notebookIds: ['nb_private'] }).catch((e) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect(err).toMatchObject({ code: 'embed.kept_local', status: 403 });
    expect(calls).toEqual([]);
  });

  it('refuses it for a notebook that keeps its data here without being private, and when any one of several does', async () => {
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    for (const ids of [['nb_local_only'], ['nb_open', 'nb_private']])
      await expect(g.embed(cloud, ['x'], { notebookIds: ids })).rejects.toMatchObject({
        code: 'embed.kept_local',
      });
    expect(calls).toEqual([]);
  });

  it('fails closed: no notebook named, or no way to ask, means a model that is not local is refused', async () => {
    const { b, calls } = backend();
    await expect(gatewayWith(b).g.embed(cloud, ['x'], { notebookIds: [] })).rejects.toMatchObject({
      code: 'embed.kept_local',
    });
    await expect(
      gatewayWith(b, { keepsLocal: null }).g.embed(cloud, ['x'], { notebookIds: ['nb_open'] }),
    ).rejects.toMatchObject({ code: 'embed.kept_local' });
    expect(calls).toEqual([]);
  });

  it('lets a model on this computer through, whatever the notebook', async () => {
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    await g.embed(ollama, ['kept here'], { notebookIds: ['nb_private'] });
    await g.embed(ollama, ['no notebook'], { notebookIds: [] });
    expect(calls.map((c) => c.model)).toEqual(['ollama/bge-m3', 'ollama/bge-m3']);
  });

  it('counts an Ollama at a public address as remote, so a private notebook is refused', async () => {
    setOllamaEndpoint('https://ollama.example.com');
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    await expect(g.embed(ollama, ['x'], { notebookIds: ['nb_private'] })).rejects.toMatchObject({
      code: 'embed.kept_local',
    });
    expect(calls).toEqual([]);
    // It is a model of the person's own, so a notebook that is not private may use it.
    await g.embed(ollama, ['x'], { notebookIds: ['nb_open'] });
    expect(calls).toHaveLength(1);
  });

  it('refuses a relay on localhost for a private notebook until it is marked as this network', async () => {
    // OmniRoute, LiteLLM and the like sit on 127.0.0.1 and forward prompts to clouds.
    const relay = model({
      id: 'endpoint-127-0-0-1-4000/text-embedding-3-small',
      provider: 'endpoint-127-0-0-1-4000',
      provider_model: 'text-embedding-3-small',
      base_url: 'http://127.0.0.1:4000/v1',
    });
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    const err = await g.embed(relay, ['a private passage'], { notebookIds: ['nb_private'] }).catch((e) => e);
    expect(err).toBeInstanceOf(AncileError);
    // Knowledge reads this code; the reason and the hint say what to do about it.
    expect(err).toMatchObject({
      code: 'embed.kept_local',
      status: 403,
      context: { reason: 'unproven_local', notebook_id: 'nb_private' },
    });
    expect(err.hint).toContain('Open Settings, Models, and choose where it sends prompts');
    expect(calls).toEqual([]);
    // No notebook named fails closed, too.
    await expect(g.embed(relay, ['x'], { notebookIds: [] })).rejects.toMatchObject({
      context: { reason: 'unproven_local', unscoped: true },
    });
    expect(calls).toEqual([]);
    // A public address is not made local by saying so.
    await expect(
      g.embed({ ...relay, base_url: 'https://relay.example.com/v1', sends_prompts: 'this_network' }, ['x'], {
        notebookIds: ['nb_private'],
      }),
    ).rejects.toMatchObject({ code: 'embed.kept_local' });
    expect(calls).toEqual([]);
    // An ordinary notebook may use it, and so may a private one once it is marked and local.
    await g.embed(relay, ['x'], { notebookIds: ['nb_open'] });
    await g.embed({ ...relay, sends_prompts: 'this_network' }, ['kept here'], {
      notebookIds: ['nb_private'],
    });
    expect(calls.map((c) => c.texts[0])).toEqual(['x', 'kept here']);
  });

  it('refuses an Ollama cloud model for a private notebook even on localhost', async () => {
    const hosted = model({
      id: 'ollama/embed-cloud',
      provider: 'ollama',
      provider_model: 'embed:cloud',
    });
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    await expect(g.embed(hosted, ['x'], { notebookIds: ['nb_private'] })).rejects.toMatchObject({
      code: 'embed.kept_local',
      context: { reason: 'ollama_cloud' },
    });
    expect(calls).toEqual([]);
  });

  it('lets an ordinary notebook use a hosted model, and asks about every notebook each time', async () => {
    const { b, calls } = backend();
    const asked: string[] = [];
    const { g } = gatewayWith(b, {
      keepsLocal: async (id) => {
        asked.push(id);
        return privateIds.has(id);
      },
    });
    await g.embed(cloud, ['x'], { notebookIds: ['nb_open', 'nb_other'] });
    await g.embed(cloud, ['y'], { notebookIds: ['nb_open'] });
    expect(calls).toHaveLength(2);
    expect(asked).toEqual(['nb_open', 'nb_other', 'nb_open']);
  });
});

describe('one model, never a chain', () => {
  it('fails as that model when it is down; no other model is asked', async () => {
    const { b, calls } = backend({
      failWith: [Object.assign(new Error('boom'), { status: 500 })],
    });
    const { g } = gatewayWith(b);
    const err = await g.embed(ollama, ['x'], { notebookIds: [] }).catch((e) => e);
    expect(err).toMatchObject({ code: 'embed.unavailable', status: 503, retryable: true });
    expect(calls.map((c) => c.model)).toEqual(['ollama/bge-m3']);
  });

  it('says plainly when the model is not pulled', async () => {
    const { ClassifiedError } = await import('@nvx/resilience');
    const { b } = backend({
      failWith: [new ClassifiedError('permanent', 'not found', { status: 404, code: 'embed.model_missing' })],
    });
    const { g } = gatewayWith(b);
    await expect(g.embed(ollama, ['x'], { notebookIds: [] })).rejects.toMatchObject({
      code: 'embed.model_missing',
      status: 409,
      hint: expect.stringContaining('Pull it in Settings'),
    });
  });

  it('asks again after a dropped connection before it gives up', async () => {
    const drop = Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const { b, calls } = backend({ failWith: [drop, drop] });
    const { g } = gatewayWith(b);
    const out = await g.embed(ollama, ['x'], { notebookIds: [] });
    expect(out.dim).toBe(3);
    expect(calls).toHaveLength(3);
  });

  it('refuses a model that cannot embed, and an answer with the wrong number of vectors', async () => {
    const { b } = backend();
    const chat = model({ id: 'ollama/qwen3-14b', provider: 'ollama', capabilities: [] });
    await expect(gatewayWith(b).g.embed(chat, ['x'], { notebookIds: [] })).rejects.toMatchObject({
      code: 'model.not_embedding',
    });
    const short: EmbedBackend = { embed: async () => ({ vectors: [[1, 2]], inputTokens: 1 }) };
    await expect(gatewayWith(short).g.embed(ollama, ['a', 'b'], { notebookIds: [] })).rejects.toMatchObject({
      code: 'embed.unavailable',
    });
  });
});

describe('what the model needs', () => {
  it('puts a model its instruction in front of a query and of a passage', async () => {
    const { b, calls } = backend();
    const { g } = gatewayWith(b);
    await g.embed(nomic, ['what is a pump?'], { notebookIds: [], inputType: 'query' });
    await g.embed(nomic, ['A pump moves fluid.'], { notebookIds: [] });
    await g.embed(ollama, ['no instruction'], { notebookIds: [], inputType: 'query' });
    expect(calls.map((c) => c.texts[0])).toEqual([
      'search_query: what is a pump?',
      'search_document: A pump moves fluid.',
      'no instruction',
    ]);
  });
});

describe('every embed is counted, with its purpose', () => {
  it('records a ledger row with the tokens the server read and the list price', async () => {
    const { b } = backend({ tokens: 1_000_000 });
    const { g, ledger } = gatewayWith(b);
    const out = await g.embed(cloud, ['x'], { notebookIds: ['nb_open'] });
    await new Promise((r) => setTimeout(r, 0));
    expect(out).toMatchObject({ inputTokens: 1_000_000, estimated: false });
    expect(out.costUsd).toBeCloseTo(0.02, 6);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.calls[0]).toMatchObject({
      purpose: 'knowledge',
      modelId: 'openai/text-embedding-3-small',
      inputTokens: 1_000_000,
      outputTokens: 0,
    });
  });

  it('counts a local call at no cost, and estimates tokens a server did not count', async () => {
    const { b } = backend({ tokens: null });
    const { g, ledger } = gatewayWith(b);
    const out = await g.embed(ollama, ['x'.repeat(400)], { notebookIds: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(out).toMatchObject({ inputTokens: 100, estimated: true, costUsd: 0 });
    expect(ledger.calls[0]).toMatchObject({ purpose: 'knowledge', modelId: 'ollama/bge-m3', costUsd: 0 });
  });

  it('does not count a call the privacy check refused', async () => {
    const { b } = backend();
    const { g, ledger } = gatewayWith(b);
    await g.embed(cloud, ['x'], { notebookIds: ['nb_private'] }).catch(() => undefined);
    expect(ledger.calls).toEqual([]);
  });
});

describe('how each server is asked', () => {
  const secrets = { get: async (name: string) => (name === 'OPENAI_API_KEY' ? 'sk-test' : undefined) };
  const never = new AbortController().signal;

  function fetchFake(answer: (url: string, init: RequestInit) => Response) {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL, init: RequestInit) => {
      seen.push({ url: String(url), init });
      return answer(String(url), init);
    }) as typeof fetch;
    return { seen, fetchImpl };
  }

  it("asks Ollama's own /api/embed, kept loaded and never cut short", async () => {
    const { seen, fetchImpl } = fetchFake(
      () => new Response(JSON.stringify({ embeddings: [[1, 2, 3]], prompt_eval_count: 7 })),
    );
    const be = new HttpEmbedBackend(secrets, { fetch: fetchImpl, ollamaUrl: 'http://localhost:11434' });
    const out = await be.embed(ollama, ['hello'], never);
    expect(out).toEqual({ vectors: [[1, 2, 3]], inputTokens: 7 });
    expect(seen[0]?.url).toBe('http://localhost:11434/api/embed');
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      model: 'bge-m3',
      input: ['hello'],
      truncate: false,
      keep_alive: '30m',
    });
  });

  it('reads "not found, try pulling it" as a model that is not there', async () => {
    const { fetchImpl } = fetchFake(
      () =>
        new Response(JSON.stringify({ error: 'model "bge-m3" not found, try pulling it first' }), {
          status: 404,
        }),
    );
    const be = new HttpEmbedBackend(secrets, { fetch: fetchImpl });
    await expect(be.embed(ollama, ['x'], never)).rejects.toMatchObject({ code: 'embed.model_missing' });
  });

  it('asks an OpenAI-compatible provider with its key, and orders the answer by index', async () => {
    const { seen, fetchImpl } = fetchFake(
      () =>
        new Response(
          JSON.stringify({
            data: [
              { index: 1, embedding: [2] },
              { index: 0, embedding: [1] },
            ],
            usage: { prompt_tokens: 12 },
          }),
        ),
    );
    const be = new HttpEmbedBackend(secrets, { fetch: fetchImpl });
    const out = await be.embed(cloud, ['a', 'b'], never);
    expect(out).toEqual({ vectors: [[1], [2]], inputTokens: 12 });
    expect(seen[0]?.url).toBe('https://api.openai.com/v1/embeddings');
    expect(((seen[0]?.init.headers ?? {}) as Record<string, string>).authorization).toBe('Bearer sk-test');
  });

  it('asks a node through the Controller, and never sends fastembed models anywhere', async () => {
    const { seen, fetchImpl } = fetchFake(
      () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [9] }] })),
    );
    const be = new HttpEmbedBackend(secrets, {
      fetch: fetchImpl,
      controllerUrl: 'http://127.0.0.1:7720',
      controllerToken: 'ctl',
    });
    const node = model({
      id: 'node/bge-m3',
      provider: 'node',
      provider_model: 'node/bge-m3',
      via: 'controller',
      runs_on: 'rented',
    });
    await be.embed(node, ['x'], never);
    expect(seen[0]?.url).toBe('http://127.0.0.1:7720/v1/embeddings');
    const local = model({ id: 'local/bge-small-en-v1.5', provider: 'local' });
    await expect(be.embed(local, ['x'], never)).rejects.toMatchObject({ code: 'embed.runs_in_knowledge' });
    expect(seen).toHaveLength(1);
  });
});
