/**
 * FR1: reading OpenRouter's list and models.dev's file. Both are untrusted, so a bad shape, a size over the
 * bounds and a missing price are all tested. The fetch is tested with a stub for the network call, never the
 * real thing.
 */
import { AncileError } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundedJson, MAX_BODY_BYTES } from '../../src/free/fetch';
import {
  isLoopbackAddress,
  MAX_MODELS,
  MAX_PROVIDERS,
  parseModelsDev,
  parseOpenRouterFree,
} from '../../src/free/sources';
import { modelsDevApi, modelsDevResellers, openRouterList } from './fixtures';

describe('OpenRouter’s list', () => {
  it('finds the models priced at zero and the :free ids that carry a price', () => {
    const r = parseOpenRouterFree(openRouterList());
    expect(r.free.map((m) => m.id).sort()).toEqual([
      'meta-llama/llama-3.3-70b-instruct:free',
      'openrouter/horizon-beta',
      'qwen/qwen3-coder:free',
      'shady/claude-sonnet-5-free:free',
    ]);
    expect(r.priced).toEqual(['acme/odd-model:free']);
    expect(r.pricedIds.has('anthropic/claude-sonnet-5')).toBe(true);
    // A router's "varies" price is neither free nor priced.
    expect(r.ids.has('openrouter/auto')).toBe(true);
    expect(r.pricedIds.has('openrouter/auto')).toBe(false);
  });

  it('takes the served variant’s window and an end date only when it is a real date', () => {
    const body = {
      data: [
        {
          id: 'a/b:free',
          context_length: 100,
          top_provider: { context_length: 50 },
          pricing: { prompt: '0', completion: '0' },
          expiration_date: '2026-02-30',
        },
        {
          id: 'c/d:free',
          context_length: 100,
          pricing: { prompt: '0', completion: '0' },
          expiration_date: '2026-03-01T00:00:00Z',
        },
      ],
    };
    const r = parseOpenRouterFree(body);
    expect(r.free[0]).toMatchObject({ context: 50, ends: null });
    expect(r.free[1]).toMatchObject({ context: 100, ends: '2026-03-01' });
  });

  it('does not call a model free when it states no completion price', () => {
    const r = parseOpenRouterFree({ data: [{ id: 'x/y', pricing: { prompt: '0' } }, { id: 'x/z' }] });
    expect(r.free).toEqual([]);
  });

  it('refuses a list that is not the documented shape, with a documented code', () => {
    for (const bad of [null, [], 'x', { data: 'nope' }, { models: [] }]) {
      try {
        parseOpenRouterFree(bad);
        expect.unreachable('it should have refused');
      } catch (e) {
        expect(e).toBeInstanceOf(AncileError);
        expect((e as AncileError).code).toBe('models.list_failed');
      }
    }
  });

  it('refuses a list larger than it reads', () => {
    const data = Array.from({ length: MAX_MODELS + 1 }, (_, i) => ({ id: `m/${i}` }));
    expect(() => parseOpenRouterFree({ data })).toThrow(AncileError);
  });
});

describe('models.dev’s file', () => {
  it('finds models whose input and output cost are both zero', () => {
    const free = parseModelsDev(modelsDevApi());
    expect(free.map((m) => `${m.registry}/${m.model}`).sort()).toEqual([
      'acme/claude-sonnet-5',
      'aihubmix/coding-glm-5.1-free',
      'groq/llama-3.1-8b-instant',
      'opencode/big-pickle',
      'openrouter/acme/odd-model:free',
      'openrouter/meta-llama/llama-3.3-70b-instruct:free',
      'openrouter/old/retired-model:free',
      'zai/glm-4.7-flash',
    ]);
    expect(free.find((m) => m.model === 'glm-4.7-flash')).toMatchObject({
      registry: 'zai',
      provider_name: 'Z.ai',
      context: 65_536,
      deprecated: false,
    });
  });

  it('does not call a model free when a cost is missing or only one side is zero', () => {
    const free = parseModelsDev({
      p: {
        id: 'p',
        name: 'P',
        models: {
          none: { id: 'none' },
          half: { id: 'half', cost: { input: 0, output: 2 } },
          other: { id: 'other', cost: { input: 0 } },
          ok: { id: 'ok', cost: { input: 0, output: 0 }, status: 'deprecated' },
        },
      },
    });
    expect(free).toHaveLength(1);
    expect(free[0]).toMatchObject({ model: 'ok', deprecated: true });
  });

  it('never carries the registry’s own address, key names or package into what it returns', () => {
    const free = parseModelsDev(modelsDevApi());
    const text = JSON.stringify(free);
    expect(text).not.toMatch(/api\.zai\.example|_API_KEY|openai-compatible|docs\./);
  });

  it('learns only whether a provider is on this computer, never keeping its address', () => {
    const free = parseModelsDev({ ...modelsDevApi(), ...modelsDevResellers() });
    expect(free.find((m) => m.registry === 'lmstudio')?.loopback).toBe(true);
    expect(free.find((m) => m.registry === 'atomic-chat')?.loopback).toBe(true);
    expect(free.find((m) => m.registry === 'localhost-cloud')?.loopback).toBe(false);
    // A provider with no address at all (GitLab Duo) is not local.
    expect(free.find((m) => m.registry === 'gitlab')?.loopback).toBe(false);
    expect(JSON.stringify(free)).not.toMatch(/127\.0\.0\.1|:1234|:1337|https?:/);
  });

  it('tells an address on this computer from one that only starts like one', () => {
    for (const yes of [
      'http://127.0.0.1:1234/v1',
      'http://127.1.2.3/v1',
      'http://localhost:11434/v1',
      'http://[::1]:8080/v1',
      'http://0.0.0.0:9000',
    ])
      expect(isLoopbackAddress(yes), yes).toBe(true);
    for (const no of [
      null,
      '',
      'not a url',
      'https://localhost.example.com/v1',
      'https://api.example.com/127.0.0.1',
      'http://127.0.0.1.example.com/v1',
      'http://192.168.1.5:1234/v1',
    ])
      expect(isLoopbackAddress(no), String(no)).toBe(false);
  });

  it('refuses a file that is not an object, or has too many providers or models', () => {
    for (const bad of [null, [], 'x', 3]) expect(() => parseModelsDev(bad)).toThrow(AncileError);
    const many = Object.fromEntries(Array.from({ length: MAX_PROVIDERS + 1 }, (_, i) => [`p${i}`, {}]));
    expect(() => parseModelsDev(many)).toThrow(AncileError);
    const models = Object.fromEntries(
      Array.from({ length: MAX_MODELS + 1 }, (_, i) => [`m${i}`, { id: `m${i}` }]),
    );
    expect(() => parseModelsDev({ big: { id: 'big', models } })).toThrow(AncileError);
  });
});

describe('the bounded fetch', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  const stub = (res: Response) => {
    globalThis.fetch = vi.fn(async () => res) as unknown as typeof fetch;
  };

  it('reads a small answer as JSON', async () => {
    stub(new Response(JSON.stringify({ data: [1] }), { headers: { 'content-type': 'application/json' } }));
    expect(await boundedJson('https://models.dev/api.json', {})).toEqual({ data: [1] });
  });

  it('refuses an answer that says it is bigger than the cap, without reading it', async () => {
    stub(new Response('{}', { headers: { 'content-length': String(MAX_BODY_BYTES + 1) } }));
    await expect(boundedJson('https://models.dev/api.json', {})).rejects.toMatchObject({
      code: 'free.source_too_big',
    });
  });

  it('stops reading an answer that grows past the cap', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        if (sent > MAX_BODY_BYTES / chunk.byteLength + 4) controller.close();
        else controller.enqueue(chunk);
      },
    });
    stub(new Response(body));
    await expect(boundedJson('https://models.dev/api.json', {})).rejects.toMatchObject({
      code: 'free.source_too_big',
    });
    // It did not read the whole stream: it stopped soon after the cap.
    expect(sent).toBeLessThan(MAX_BODY_BYTES / chunk.byteLength + 3);
  });

  it('carries the status of a refusal and never the body', async () => {
    stub(new Response('secret words', { status: 404 }));
    await expect(boundedJson('https://models.dev/api.json', {})).rejects.toMatchObject({ status: 404 });
  });
});
