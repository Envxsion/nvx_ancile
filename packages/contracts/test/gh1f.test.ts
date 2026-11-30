/**
 * GH1f: engines that use several providers take any saved key, more than one. The choice is a list of credential ids,
 * never a value, and nothing on the card can carry a value: the request takes `key` or `keys` and nothing else, and the
 * card's object is strict.
 */
import { describe, expect, it } from 'vitest';
import { EngineCard, EngineStoredKeys, SetEngineKeyRequest } from '../src/engines';

describe('the request', () => {
  it('still takes one key id, or null (GH1d), and now a list of key ids', () => {
    expect(SetEngineKeyRequest.parse({ key: 'google' })).toEqual({ key: 'google' });
    expect(SetEngineKeyRequest.parse({ key: null })).toEqual({ key: null });
    expect(SetEngineKeyRequest.parse({ keys: ['openrouter', 'anthropic'] })).toEqual({
      keys: ['openrouter', 'anthropic'],
    });
    expect(SetEngineKeyRequest.parse({ keys: [] })).toEqual({ keys: [] });
  });

  it('refuses a value, a mixture of both forms, and anything else', () => {
    expect(SetEngineKeyRequest.safeParse({ keys: ['sk-made-up-key-for-the-test'] }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({ keys: 'openrouter' }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({ keys: ['openrouter'], key: 'openrouter' }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({ keys: ['openrouter'], value: 'x' }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({}).success).toBe(false);
  });
});

describe('the card', () => {
  const stored = {
    choices: [
      { id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY' },
      { id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
    ],
    chosen: [{ id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY', missing: false }],
    provider: { env: 'GOOSE_PROVIDER', value: 'openrouter', from: 'openrouter' },
  };

  it('names the keys, the variables and the provider switch', () => {
    expect(EngineStoredKeys.parse(stored)).toEqual(stored);
    expect(EngineStoredKeys.parse({ ...stored, chosen: [], provider: null }).chosen).toEqual([]);
  });

  it('has nowhere to carry a value: any extra field is refused, on the list, a choice and the provider', () => {
    expect(EngineStoredKeys.safeParse({ ...stored, value: 'sk-made-up' }).success).toBe(false);
    expect(
      EngineStoredKeys.safeParse({
        ...stored,
        chosen: [{ ...stored.chosen[0], last4: 'ased' }],
      }).success,
    ).toBe(false);
    expect(
      EngineStoredKeys.safeParse({
        ...stored,
        choices: [{ ...stored.choices[0], value: 'sk-made-up' }],
      }).success,
    ).toBe(false);
    expect(
      EngineStoredKeys.safeParse({ ...stored, provider: { ...stored.provider, secret: 'sk-made-up' } })
        .success,
    ).toBe(false);
  });

  it('is optional on a card, beside the one-key object of GH1d', () => {
    const shape = EngineCard.shape.stored_keys;
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse(null).success).toBe(true);
    expect(shape.safeParse(stored).success).toBe(true);
  });
});
