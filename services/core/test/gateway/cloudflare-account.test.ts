/**
 * A Cloudflare chat model used to ignore the account ID saved beside the token, so it could
 * only be added by pasting the whole address and the token again. A model with no base_url is now sent to the
 * account's own Workers AI address. A fake fetch, no Cloudflare.
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { accountBaseUrl, knownProfile } from '../../src/gateway/profiles';
import { languageModelFor } from '../../src/gateway/providers';

const model: ModelConfig = {
  id: 'cloudflare/-cf__meta__llama-3.3-70b-instruct-fp8-fast',
  provider: 'cloudflare',
  provider_model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  display_name: 'Llama 3.3 70B on Workers AI',
  via: 'direct',
  family: 'cloudflare',
  context_window: 24_000,
  max_output: 4_096,
  capabilities: ['tools'],
  price: { input_per_mtok: 0, output_per_mtok: 0 },
  enabled: true,
};

const saved: Record<string, string> = {
  CLOUDFLARE_API_TOKEN: 'cf-token-for-tests',
  CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
};

async function firstUrl(m: ModelConfig, secrets: Record<string, string>): Promise<string> {
  const urls: string[] = [];
  const fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response(
      JSON.stringify({
        id: 'c1',
        object: 'chat.completion',
        created: 1,
        model: m.provider_model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof globalThis.fetch;
  const lm = (await languageModelFor(m, { get: async (n: string) => secrets[n] }, { fetch })) as unknown as {
    doGenerate(o: unknown): Promise<unknown>;
  };
  await lm.doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] });
  return urls[0] ?? '';
}

describe('Cloudflare chat models', () => {
  it('go to the saved account’s Workers AI address', async () => {
    expect(await firstUrl(model, saved)).toBe(
      'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions',
    );
  });

  it('keep a base_url of their own', async () => {
    const own = { ...model, base_url: 'https://gateway.example/v1' };
    expect(await firstUrl(own, saved)).toBe('https://gateway.example/v1/chat/completions');
  });

  it('say plainly when no account ID is saved', async () => {
    await expect(firstUrl(model, { CLOUDFLARE_API_TOKEN: 'cf-token-for-tests' })).rejects.toThrow(
      /needs your Cloudflare account ID/,
    );
  });

  it('build an address only for Cloudflare, and only with an account ID', () => {
    const cf = knownProfile('cloudflare');
    const ds = knownProfile('deepseek');
    expect(cf && accountBaseUrl(cf, '  abc  ')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1',
    );
    expect(cf && accountBaseUrl(cf, '')).toBeNull();
    expect(ds && accountBaseUrl(ds, 'abc')).toBeNull();
  });
});
