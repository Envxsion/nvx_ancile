/**
 * QF15f: label masking leaves ordinary code alone (security review 3), tool results are masked narrowly,
 * and the detector gaps of review item 9 are closed.
 */
import { describe, expect, it } from 'vitest';
import { forgetSecrets, holdsSecret, redactText, redactToolText, registerSecret } from '../../src/obs/redact';
import { scrubToolDeep } from '../../src/obs/scrubResult';

describe('label masking leaves ordinary code alone (review 3)', () => {
  const CODE = [
    'const STORAGE_KEY = "ancile_theme_v2";',
    'cache_key: "embeddings_v3_large"',
    'const SORT_KEY = "created_at_desc";',
    'tokens: "tokenizer_config"',
  ];
  it('does not ask and does not mask a lowercase word list or a version-suffixed name', () => {
    for (const t of CODE) {
      expect(holdsSecret(t), t).toBe(false);
      expect(redactText(t), t).toBe(t);
    }
  });
  it('still finds a mixed-case or digit-heavy labelled value', () => {
    expect(holdsSecret('API_TOKEN=abcd1234efgh5678ijkl')).toBe(true);
    expect(holdsSecret('key = "Zk3Rt9QvLm2Xw8Yp"')).toBe(true);
    expect(holdsSecret('The deploy secret is 9fQ2xK7mB4tR1vLz')).toBe(true);
  });
});

describe('tool results use the narrow rule (review 3)', () => {
  it('keeps a labelled value in a tool result that has no vendor shape', () => {
    const t = 'API_TOKEN=abcd1234efgh5678ijkl';
    expect(redactToolText(t)).toBe(t);
    expect(scrubToolDeep({ content: t }).hit).toBe(false);
  });
  it('still masks vendor shapes, URL passwords and known values', () => {
    forgetSecrets();
    registerSecret('my-known-value-123456');
    const r = scrubToolDeep({
      a: 'key sk-proj-LIVELABCANARY7Q2xVb9rT4mK8nW3pL6sD1fH5jZ0cY',
      b: 'postgres://tracker:LIVELABCANARYDBpass9x@db.example.com:5432/tracker',
      c: 'stored my-known-value-123456 here',
      d: 'Authorization: Basic dXNlcjpodW50ZXIyaHVudGVyMg==',
      e: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    });
    expect(r.hit).toBe(true);
    const s = JSON.stringify(r.value);
    for (const m of ['LIVELABCANARY7Q2', 'LIVELABCANARYDB', 'my-known-value', 'dXNlcjpo', 'RSA PRIVATE KEY'])
      expect(s).not.toContain(m);
    forgetSecrets();
  });
});

describe('detector gaps (review 9)', () => {
  it('finds Authorization: Basic', () => {
    const t = 'Authorization: Basic dXNlcjpodW50ZXIyaHVudGVyMg==';
    expect(holdsSecret(t)).toBe(true);
    expect(redactText(t)).not.toContain('dXNlcjpo');
  });
  it('does not fire on the word Basic in prose', () => {
    expect(holdsSecret('Basic setup takes five minutes.')).toBe(false);
  });
  it('finds a pass: label', () => {
    const t = 'user: admin pass: Tr0ub4dor3xYz';
    expect(holdsSecret(t)).toBe(true);
    expect(redactText(t)).not.toContain('Tr0ub4dor');
  });
  it('masks a base64 value whole, past a slash', () => {
    const out = redactText('secret key: aB3dE5fG7hJ9kL1mN3pQ5rS7tU9v/wX1yZ3aB5cD7eF9g');
    expect(out).not.toContain('wX1yZ3');
    expect(out).not.toContain('aB3dE5');
  });
  it('does not mask a path after a label', () => {
    expect(holdsSecret('key file: src/components/theme/colours')).toBe(false);
  });
});
