/** QF15h item 7: credentialLike is right both ways (second security review, 16 Nov). */
import { describe, expect, it } from 'vitest';
import { holdsSecret, redactText } from '../../src/obs/redact';

describe('password-type labels with a word plus digits are caught', () => {
  for (const t of [
    'password: Sunshine12',
    'DB_PASSWORD=Postgres01',
    'pass: Welcome1',
    '"password": "Dragon99"',
    'secret: MyCompany2024',
    'pwd = Hunter2024',
  ]) {
    it(t, () => {
      expect(holdsSecret(t)).toBe(true);
      expect(redactText(t)).toContain('…');
    });
  }
});

describe('paths and names under a key label are left alone', () => {
  for (const t of [
    '{"Key": "reports/2024/q3-summary.pdf"}',
    'cache_key: "users/12345/avatar.png"',
    'token_path = "auth/2024/refresh.json"',
    'STORAGE_KEY = "ancile_theme_v2"',
    'cache_key: "embeddings_v3_large"',
  ]) {
    it(t, () => {
      expect(holdsSecret(t)).toBe(false);
      expect(redactText(t)).toBe(t);
    });
  }
  it('a credential with a slash is still caught', () => {
    expect(holdsSecret('api_key = "Zk3Rt9QvLm2Xw8Yp/Ab4Cd"')).toBe(true);
  });
});
