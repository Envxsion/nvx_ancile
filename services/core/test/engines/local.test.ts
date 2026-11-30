/**
 * ------------------------------------------------------------------
 *  Title    |  What counts as this computer or my own network
 *  Ref      |  docs/privacy.md · docs/errors.md (scope.remote_ollama)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Found while building SR4: isLocalModel called every
 *           |  Ollama model local whatever OLLAMA_BASE_URL said, so a
 *           |  public Ollama address passed the private-notebook check
 *           |  for chat. One rule now serves chat and embeddings.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope, ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_OLLAMA_URL,
  isLocalEndpoint,
  isLocalModel,
  isRemoteOllama,
  localness,
  setOllamaEndpoint,
} from '../../src/engines/local';
import { assertAllowed, engineRefused, selectEngine } from '../../src/engines/select';
import type { ThreadRecord } from '../../src/threads/repo';

const ollama = (base_url?: string) => ({
  provider: 'ollama',
  via: 'direct' as const,
  ...(base_url && { base_url }),
});

describe('isLocalEndpoint', () => {
  it('counts this computer and the private ranges, and never asks DNS', () => {
    for (const url of [
      'http://localhost:11434',
      'http://localhost.:11434',
      'http://app.localhost:11434',
      'http://127.0.0.1:11434',
      'http://127.8.9.10',
      'http://[::1]:11434',
      'http://10.0.0.5:11434',
      'http://172.16.0.1',
      'http://172.31.255.254',
      'http://192.168.1.20:11434/v1',
      'http://169.254.10.1',
      'http://100.64.0.1:11434', // Tailscale
      'http://100.127.255.254',
      'http://[fd12:3456::1]:11434', // unique local
      'http://[fc00::1]',
      'http://[fe80::1]',
      'http://[febf::1]',
      'http://[::ffff:192.168.1.5]', // IPv4 mapped
      'http://studio.local:11434',
      'http://nas.lan',
      'http://box.home.arpa',
      // The URL parser turns these number forms into 127.0.0.1 before we read them.
      'http://2130706433',
      'http://0x7f.1',
    ])
      expect(isLocalEndpoint(url), url).toBe(true);
  });

  it('counts everything else as remote, including names that only point at a private address', () => {
    for (const url of [
      'http://8.8.8.8',
      'https://api.example.com/v1',
      'https://abc-8000.proxy.runpod.net/v1',
      'http://172.15.0.1',
      'http://172.32.0.1',
      'http://100.63.255.255',
      'http://100.128.0.1',
      'http://11.0.0.1',
      'http://192.169.1.1',
      'http://[2001:db8::1]',
      'http://[fec0::1]',
      'http://[::ffff:8.8.8.8]',
      'http://studio:11434', // one label: could be any search domain
      'http://localhost.example.com',
      'http://192.168.1.1.example.com',
      'http://127.0.0.1@evil.example.com/', // the host is what follows the @
      'not a url',
      '',
    ])
      expect(isLocalEndpoint(url), url).toBe(false);
    expect(isLocalEndpoint(undefined)).toBe(false);
    expect(isLocalEndpoint(null)).toBe(false);
  });
});

describe('isLocalModel', () => {
  afterEach(() => setOllamaEndpoint(undefined));

  it('asks where Ollama is reached, not only what it is called', () => {
    expect(isLocalModel(ollama())).toBe(true);
    setOllamaEndpoint('https://ollama.example.com');
    expect(isLocalModel(ollama())).toBe(false);
    expect(isRemoteOllama(ollama())).toBe(true);
    // Its own address wins, either way.
    expect(isLocalModel(ollama('http://192.168.1.20:11434/v1'))).toBe(true);
    setOllamaEndpoint('http://192.168.1.20:11434');
    expect(isLocalModel(ollama())).toBe(true);
    expect(isLocalModel(ollama('https://ollama.example.com/v1'))).toBe(false);
    // A call can say where Ollama is, too.
    expect(isLocalModel(ollama(), { ollamaUrl: 'https://ollama.example.com' })).toBe(false);
  });

  it('falls back to this computer when no address was set', () => {
    setOllamaEndpoint('');
    expect(isLocalModel(ollama())).toBe(true);
    setOllamaEndpoint(undefined);
    expect(DEFAULT_OLLAMA_URL).toBe('http://localhost:11434');
    expect(isLocalModel(ollama())).toBe(true);
  });

  it('keeps the other kinds as they were', () => {
    for (const provider of ['local', 'fake'])
      expect(isLocalModel({ provider, via: 'direct' }), provider).toBe(true);
    expect(isLocalModel({ provider: 'node', via: 'controller', runs_on: 'your_network' })).toBe(true);
    expect(isLocalModel({ provider: 'node', via: 'controller', runs_on: 'rented' })).toBe(false);
    expect(isLocalModel({ provider: 'openai', via: 'direct' })).toBe(false);
    expect(isRemoteOllama({ provider: 'openai', via: 'direct' })).toBe(false);
  });

  it('says why in localness, so a refusal can name the cause', () => {
    setOllamaEndpoint('https://ollama.example.com');
    expect(localness(ollama())).toEqual({ local: false, notLocal: 'remote_ollama' });
    expect(localness({ provider: 'openai', via: 'direct' })).toEqual({ local: false });
    expect(localness(ollama('http://localhost:11434/v1'))).toEqual({ local: true });
  });
});

/** An OpenAI-compatible server somebody added: the provider is endpoint-<host>, and it has an address. */
const endpoint = (base_url: string, sends_prompts?: 'cloud' | 'this_network') => ({
  id: 'endpoint-127-0-0-1-4000/gpt-5',
  provider: 'endpoint-127-0-0-1-4000',
  provider_model: 'gpt-5',
  via: 'direct' as const,
  base_url,
  ...(sends_prompts && { sends_prompts }),
});

describe('local is proven per model, never inferred from an address alone', () => {
  afterEach(() => setOllamaEndpoint(undefined));

  it('treats a custom endpoint on 127.0.0.1 or the LAN as a cloud service by default', () => {
    // A relay (OmniRoute, LiteLLM) on this computer forwards prompts to clouds.
    for (const url of [
      'http://127.0.0.1:4000/v1',
      'http://localhost:20128/v1',
      'http://192.168.1.20:4000/v1',
    ])
      expect(localness(endpoint(url)), url).toEqual({ local: false, notLocal: 'unproven_local' });
    expect(isLocalModel(endpoint('http://127.0.0.1:4000/v1', 'cloud'))).toBe(false);
    // A row saved before the field existed has none, and reads the same.
    expect(isLocalModel({ provider: 'openai', via: 'direct', base_url: 'http://127.0.0.1:8000/v1' })).toBe(
      false,
    );
  });

  it('counts it as local only when it was declared this_network AND the address is local', () => {
    expect(localness(endpoint('http://127.0.0.1:4000/v1', 'this_network'))).toEqual({ local: true });
    expect(isLocalModel(endpoint('http://192.168.1.20:1234/v1', 'this_network'))).toBe(true);
    expect(isLocalModel(endpoint('http://nas.lan:8000/v1', 'this_network'))).toBe(true);
  });

  it('keeps a declared this_network endpoint at a public address in the cloud', () => {
    for (const url of [
      'https://api.example.com/v1',
      'https://abc-8000.proxy.runpod.net/v1',
      'http://8.8.8.8/v1',
    ])
      expect(localness(endpoint(url, 'this_network')), url).toEqual({ local: false });
  });

  it('keeps a provider with no address of its own in the cloud, and a declaration cannot help it', () => {
    for (const provider of ['anthropic', 'openai', 'google', 'openrouter'])
      expect(localness({ provider, via: 'direct', sends_prompts: 'this_network' }), provider).toEqual({
        local: false,
      });
  });

  it('counts a plain Ollama model on localhost as local', () => {
    const m = { ...ollama(), id: 'ollama/qwen3:8b', provider_model: 'qwen3:8b' };
    expect(localness(m)).toEqual({ local: true });
    expect(localness({ ...m, base_url: 'http://192.168.1.20:11434/v1' })).toEqual({ local: true });
    // A name that only contains the word is not a cloud model.
    expect(isLocalModel({ ...m, provider_model: 'cloudy-7b:latest' })).toBe(true);
  });

  it('counts an Ollama cloud model as cloud even though it is reached on localhost', () => {
    for (const name of ['gpt-oss:120b-cloud', 'qwen3-coder:480b-cloud', 'gpt-oss:cloud', 'kimi-k2:1t-CLOUD'])
      expect(localness({ ...ollama(), provider_model: name }), name).toEqual({
        local: false,
        notLocal: 'ollama_cloud',
      });
    // The id says it too.
    expect(isLocalModel({ ...ollama(), id: 'ollama/gpt-oss:120b-cloud' })).toBe(false);
    // An Ollama added as a custom server and declared as this network still serves a cloud model from the cloud.
    expect(
      localness({
        ...endpoint('http://127.0.0.1:11434/v1', 'this_network'),
        provider_model: 'gpt-oss:120b-cloud',
      }),
    ).toEqual({ local: false, notLocal: 'ollama_cloud' });
  });

  it('counts an Ollama model whose details name a remote host as cloud', () => {
    // Discovery marks it: OllamaClient.facts reads remote_host / remote_model and discoveredModel carries them.
    const m = { ...ollama(), provider_model: 'glm-4.6', sends_prompts: 'cloud' as const };
    expect(localness(m)).toEqual({ local: false, notLocal: 'ollama_cloud' });
  });

  it('counts LM Studio and vLLM as local at a local address and cloud at a public one', () => {
    for (const provider of ['lmstudio', 'lm-studio', 'vllm']) {
      expect(isLocalModel({ provider, via: 'direct', base_url: 'http://localhost:1234/v1' }), provider).toBe(
        true,
      );
      expect(isLocalModel({ provider, via: 'direct' }), provider).toBe(true); // the profile's own address
      expect(
        isLocalModel({ provider, via: 'direct', base_url: 'https://abc.proxy.runpod.net/v1' }),
        provider,
      ).toBe(false);
    }
  });
});

describe('a private or kept-local notebook meets a remote Ollama', () => {
  afterEach(() => setOllamaEndpoint(undefined));

  const scope = (over: { private: boolean; leaves: boolean }): EffectiveScope =>
    ({
      private: over.private,
      scope: { data_leaves_machine: over.leaves, engines: null, models_allow: null, models_deny: [] },
    }) as unknown as EffectiveScope;
  const thread = { id: 'thr_x', notebook_id: 'nb_x' } as unknown as ThreadRecord;

  it('refuses with a plain AncileError for a private notebook, on chat as well as embeddings', async () => {
    setOllamaEndpoint('https://ollama.example.com');
    const m = { id: 'ollama/qwen3-14b', ...ollama() };
    const err = await assertAllowed(async () => scope({ private: true, leaves: false }), thread, {
      engine: 'gateway',
      checkModel: m.id,
      ...localness(m),
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({
      code: 'scope.remote_ollama',
      status: 403,
      title: "This Ollama is on another network, so private notebooks can't use it.",
    });
    expect((err as { hint: string }).hint).toContain('local address');
  });

  it('is what a chat turn is told: selectEngine marks the remote Ollama model', () => {
    setOllamaEndpoint('https://ollama.example.com');
    const m = { id: 'ollama/qwen3-14b', ...ollama() } as ModelConfig;
    const registry = { get: () => m, chain: () => [m] } as never;
    const thread = { settings: {} } as Pick<ThreadRecord, 'settings'>;
    expect(selectEngine(thread, 'ollama/qwen3-14b', { registry })).toMatchObject({
      engine: 'gateway',
      local: false,
      notLocal: 'remote_ollama',
    });
    setOllamaEndpoint('http://192.168.1.20:11434');
    expect(selectEngine(thread, 'ollama/qwen3-14b', { registry })).toMatchObject({ local: true });
  });

  it('says so for a notebook that keeps its data here without being private', () => {
    const e = engineRefused({
      code: 'scope.remote_ollama',
      reason:
        "This Ollama is on another network, so a notebook that keeps its data on this computer can't use it",
    });
    expect(e.hint).toContain('OLLAMA_BASE_URL');
  });

  it('lets a local Ollama through, and a remote one into a notebook that is not private', async () => {
    const m = { id: 'ollama/qwen3-14b', ...ollama() };
    await expect(
      assertAllowed(async () => scope({ private: true, leaves: false }), thread, {
        engine: 'gateway',
        checkModel: m.id,
        ...localness(m),
      }),
    ).resolves.toBeUndefined();
    setOllamaEndpoint('https://ollama.example.com');
    await expect(
      assertAllowed(async () => scope({ private: false, leaves: true }), thread, {
        engine: 'gateway',
        checkModel: m.id,
        ...localness(m),
      }),
    ).resolves.toBeUndefined();
  });
});
