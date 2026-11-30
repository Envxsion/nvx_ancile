/**
 * ------------------------------------------------------------------
 *  Title    |  A task class that only a model of your own may answer
 *  Ref      |  config/routing.yaml (knowledge.context) · SR4 D6
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The chunk context job reads every passage of every
 *           |  source. Its class says local_only, and the registry then
 *           |  never puts a hosted model in its chain, whatever a person
 *           |  pinned and however the tiers would otherwise widen. With
 *           |  no local model there is no route, and the job idles.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type ModelConfig, RoutingFile } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { setOllamaEndpoint } from '../../src/engines/local';
import { ModelRegistry } from '../../src/gateway/registry';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';

const chat = (id: string, provider: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id,
  provider,
  provider_model: id.split('/')[1] ?? id,
  display_name: id,
  via: 'direct',
  family: 'x',
  context_window: 32_000,
  max_output: 4_096,
  capabilities: [],
  price: { input_per_mtok: 0, output_per_mtok: 0 },
  enabled: true,
  ...over,
});

function registry(models: ModelConfig[], tags: string[] = []) {
  return new ModelRegistry({
    models,
    taskClasses: {
      'chat.default': models.map((m) => m.id),
      'knowledge.context': {
        chain: [],
        local_only: true,
        want: { tier: 'tiny', needs: [] },
        prefer_different_family: false,
        escalate: false,
      },
    },
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings: new MemorySettings(),
    offline: false,
    ollamaTags: async () => tags,
  });
}

afterEach(() => setOllamaEndpoint(undefined));

describe('knowledge.context in config/routing.yaml', () => {
  it('is a valid class, local only, and nothing else in the file is', () => {
    const file = RoutingFile.parse(
      parse(readFileSync(resolve(__dirname, '../../../../config/routing.yaml'), 'utf8')),
    );
    const spec = file.task_classes['knowledge.context'];
    expect(spec && !Array.isArray(spec) && spec.local_only).toBe(true);
    for (const [name, s] of Object.entries(file.task_classes))
      if (name !== 'knowledge.context') expect(!Array.isArray(s) && s.local_only, name).toBeFalsy();
  });
});

describe('a local_only class', () => {
  // Ready (it needs no key) and not local: exactly the model the class must never use.
  const hosted = chat('endpoint-box/big', 'endpoint-box', { base_url: 'https://api.example.com/v1' });
  const small = chat('ollama/qwen3-4b', 'ollama', { provider_model: 'qwen3:4b' });

  it('never lists a hosted model, and uses the one on this computer', async () => {
    const r = registry([hosted, small], ['qwen3:4b']);
    await r.refresh();
    expect(r.chain('chat.default').map((m) => m.id)).toContain('endpoint-box/big');
    expect(r.chain('knowledge.context').map((m) => m.id)).toEqual(['ollama/qwen3-4b']);
  });

  it('has no route when only hosted models are ready, instead of falling back to one', async () => {
    const r = registry([hosted, small], []);
    await r.refresh();
    expect(r.chain('chat.default').map((m) => m.id)).toEqual(['endpoint-box/big']);
    // Either no route, or no chat model at all: never a hosted answer.
    expect(() => r.chain('knowledge.context')).toThrow();
  });

  it('does not let a pinned hosted model through', async () => {
    const r = registry([hosted, small], ['qwen3:4b']);
    await r.refresh();
    expect(r.chain('knowledge.context', 'endpoint-box/big').map((m) => m.id)).toEqual(['ollama/qwen3-4b']);
  });

  it('counts an Ollama at a public address as hosted', async () => {
    setOllamaEndpoint('https://ollama.example.com');
    const r = registry([small], ['qwen3:4b']);
    await r.refresh();
    expect(() => r.chain('knowledge.context')).toThrow();
    // A chat class without the flag still uses it.
    expect(r.chain('chat.default').map((m) => m.id)).toEqual(['ollama/qwen3-4b']);
  });

  it('is left out of the classes you edit in Admin → Routing', () => {
    expect(registry([small]).taskClassNames()).not.toContain('knowledge.context');
  });
});
