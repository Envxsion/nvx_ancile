/**
 * GH1d: "Use my stored key for this tool". The choice is a credential id, never a value, and nothing on the card can
 * carry a value: the request takes `key` and nothing else, and the card's stored-key object is strict.
 */
import { describe, expect, it } from 'vitest';
import { EngineCard, EngineStoredKey, SetEngineKeyRequest } from '../src/engines';

describe('the request', () => {
  it('takes a credential id, or null to turn it off, and nothing else', () => {
    expect(SetEngineKeyRequest.parse({ key: 'google' })).toEqual({ key: 'google' });
    expect(SetEngineKeyRequest.parse({ key: null })).toEqual({ key: null });
    // A value is not a credential id.
    expect(SetEngineKeyRequest.safeParse({ key: 'AIza-made-up-key-for-the-test' }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({ key: 'google', value: 'x' }).success).toBe(false);
    expect(SetEngineKeyRequest.safeParse({}).success).toBe(false);
  });
});

describe('the card', () => {
  const stored = {
    env: 'GEMINI_API_KEY',
    chosen: { id: 'google', name: 'Google' },
    missing: false,
    choices: [{ id: 'google', name: 'Google' }],
  };

  it('names the variable and the key chosen, and lists the saved keys that fit', () => {
    expect(EngineStoredKey.parse(stored)).toEqual(stored);
    expect(EngineStoredKey.parse({ ...stored, chosen: null }).chosen).toBeNull();
  });

  it('has nowhere to carry a value: any extra field is refused', () => {
    expect(EngineStoredKey.safeParse({ ...stored, value: 'AIza-made-up' }).success).toBe(false);
    expect(EngineStoredKey.safeParse({ ...stored, last4: 'ased' }).success).toBe(false);
  });

  it('is optional on a card, so an engine that takes no key has none', () => {
    const shape = EngineCard.shape.stored_key;
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse(null).success).toBe(true);
    expect(shape.safeParse(stored).success).toBe(true);
  });
});
