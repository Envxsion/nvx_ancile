/**
 * W3: what Knowledge's transformation run depends on in Core's internal chat endpoint, asked in the exact shape
 * transformations.py sends (a task class or a chosen model id, metadata.purpose "knowledge", the source's
 * notebooks): a private notebook's text only reaches models on this computer, a refusal is the one error
 * Knowledge turns into "a model on this computer answered instead", and a length stop is reported as such so
 * a half-written summary is never kept.
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { internalRoutes } from '../../src/internal/openai';

const model = (id: string, provider: string): ModelConfig =>
  ({
    id,
    provider,
    provider_model: id.split('/')[1],
    display_name: id,
    via: 'direct',
    family: 'x',
    context_window: 32_000,
    max_output: 4_000,
    capabilities: [],
    price: { input_per_mtok: 0, output_per_mtok: 0 },
    enabled: true,
  }) as ModelConfig;

const local = model('ollama/qwen3-4b', 'ollama');
const hosted = model('openai/gpt-x', 'openai');

function core(models: ModelConfig[], finish = 'stop') {
  const used: string[] = [];
  const gateway = {
    as() {
      return this;
    },
    async *stream(chain: ModelConfig[]) {
      used.push(...chain.map((m) => m.id));
      yield { type: 'model', modelId: chain[0]?.id };
      yield { type: 'chunk', modelId: chain[0]?.id, chunk: { type: 'text', delta: 'A summary' } };
      yield {
        type: 'chunk',
        modelId: chain[0]?.id,
        chunk: { type: 'finish', finishReason: finish, usage: { inputTokens: 1, outputTokens: 1 } },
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
    keepsLocal: async (id) => id === 'nb_private',
  });
  // The body transformations.py sends: the system message, the data, the notebooks, no priority.
  const post = (model: string, notebooks: string) =>
    routes.request('/openai/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You apply a saved instruction.' },
          { role: 'user', content: '<instruction>x</instruction><source title="t">y</source>' },
        ],
        max_tokens: 1500,
        metadata: { purpose: 'knowledge', source_id: 'src_1', notebook_ids: notebooks },
      }),
    });
  return { post, used };
}

describe('the call a transformation makes', () => {
  it('on the utility class, a private notebook keeps to models on this computer', async () => {
    const { post, used } = core([hosted, local]);
    const res = await post('task:utility', 'nb_private');
    expect(res.status).toBe(200);
    expect(used).toEqual(['ollama/qwen3-4b']);
  });

  it('with a chosen hosted model, a private notebook refuses it (the error Knowledge swaps on) when no local one is left', async () => {
    const { post, used } = core([hosted]);
    const res = await post('openai/gpt-x', 'nb_private');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('embed.kept_local');
    expect(used).toEqual([]);
  });

  it('with a chosen hosted model and an ordinary notebook, that model answers first', async () => {
    const { post, used } = core([hosted, local]);
    const res = await post('openai/gpt-x', 'nb_open');
    expect(res.status).toBe(200);
    expect(used[0]).toBe('openai/gpt-x');
  });

  it('reports a stop on the length limit as one, and a normal stop as stop', async () => {
    const cut = await core([local], 'length').post('task:utility', 'nb_open');
    const body = (await cut.json()) as { choices: { finish_reason: string; message: { content: string } }[] };
    expect(body.choices[0]?.finish_reason).toBe('length');
    const whole = await core([local], 'stop').post('task:utility', 'nb_open');
    expect(((await whole.json()) as { choices: { finish_reason: string }[] }).choices[0]?.finish_reason).toBe(
      'stop',
    );
  });
});
