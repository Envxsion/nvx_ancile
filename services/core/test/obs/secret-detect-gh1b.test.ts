/**
 * GH1b (review A11; findings T11, T19, T20): one secret detector that both masks and asks. Every shape the
 * review found unmasked and unasked (made-up values, from its probe3 and probe5), by name in structured data,
 * deep in an object, and short values. The three look-alike functions call the one detector.
 */
import { describe, expect, it } from 'vitest';
import { redact as recordRedact } from '../../src/diagnostics/web-record';
import { redactText as flowRedact } from '../../src/flows/nodes';
import { holdsSecret, maskSecret, redact, redactText, redactToolText } from '../../src/obs/redact';
import { callHoldsSecret } from '../../src/permissions/secretGuard';
import { holdsSecret as exportHoldsSecret } from '../../src/portability/format';

/** The review's table, made-up values only. Each must be masked by redactText and asked about by holdsSecret. */
const FOUND: Record<string, string> = {
  pw_symbols: 'password: Fake@Pass!2345',
  pw_plain: 'password: FakePass12345',
  db_nolabel: 'DBPASSWORD=fakefakefake12',
  db_label: 'DB_PASSWORD=fakefakefake12',
  mytoken_glued: 'MYTOKEN=Zk3Rt9QvLm2Xw8YpAq',
  apikey_glued: 'APIKEY: Zk3Rt9QvLm2Xw8YpAq',
  aws: 'key AKIAIOSFODNN7EXAMPLE here',
  slack: 'xoxb-' + '000000000000-000000000000-FAKEfakeFAKEfakeFAKEfake',
  stripe: 'sk_live_' + 'FAKEfakeFAKEfakeFAKEfake00',
  stripe_restricted: 'rk_test_' + 'FAKEfakeFAKEfakeFAKEfake00',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJmYWtlIjoidmFsdWUifQ.FAKEfakeFAKEfakeFAKEfakeFAKE',
  pem: '-----BEGIN PRIVATE KEY-----\nFAKEFAKEFAKEFAKEFAKEFAKEFAKE\n-----END PRIVATE KEY-----',
  pem_rsa_open: '-----BEGIN RSA PRIVATE KEY-----\nFAKEFAKEFAKEFAKEFAKEFAKEFAKE\nMORE',
  glpat: 'glpat-FAKEfakeFAKEfakeFAKE',
  google_oauth: 'ya29.FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  npm: 'npm_FAKEfakeFAKEfakeFAKEfakeFAKEfake0000',
  xai: 'xai-FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  groq: 'gsk_FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  perplexity: 'pplx-FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  replicate: 'r8_FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  discord: 'MTAwMDAwMDAwMDAwMDAwMDAw.FAKEfa.FAKEfakeFAKEfakeFAKEfakeFAKEf',
  telegram: 'bot 1234567890:AAFAKEfakeFAKEfakeFAKEfakeFAKEfakeFA',
  openai: 'sk-FAKEfakeFAKEfakeFAKEfakeFAKEfake',
  url_pw: 'postgres://app:FakePass12345@db.example.test/x',
  bearer: 'Authorization: Bearer FAKEfakeFAKEfakeFAKEfake1234',
};

/** Ordinary text that must stay as it is (QF15f and QF15h keep these green). */
const PLAIN = [
  'const STORAGE_KEY = "ancile_theme_v2";',
  'cache_key: "embeddings_v3_large"',
  'tokens: "tokenizer_config"',
  'key: process.env.OPENAI_API_KEY',
  'password: ********',
  'The monkey=banana and the donkey: 12 apples',
  'See docs/keys/rotation.md for the key policy',
  'config path: C:/Users/me/.config/app/settings.json',
  'npm_config_registry=https://registry.npmjs.org/',
  'the token count was 1234567890',
];

describe('one detector: every shape the review found is masked and asked about', () => {
  for (const [name, text] of Object.entries(FOUND)) {
    it(`${name}`, () => {
      expect(holdsSecret(text), 'asks').toBe(true);
      const masked = redactText(text);
      expect(masked, 'masked').not.toBe(text);
      // The secret's own characters are gone: no run of 12 of the value survives.
      const core = text.replace(/^[^:=]*[:=]\s*/, '').replace(/-----BEGIN[^\n]*\n|-----END[^\n]*$/g, '');
      const tail = core.replace(/\s+/g, '').slice(-12);
      if (name === 'url_pw')
        expect(masked).not.toContain('FakePass12345'); // the host stays, the password goes
      else if (tail.length === 12) expect(masked.replace(/\s+/g, ''), 'value gone').not.toContain(tail);
    });
  }

  it('ordinary text is left alone and does not ask', () => {
    for (const t of PLAIN) {
      expect(holdsSecret(t), t).toBe(false);
      expect(redactText(t), t).toBe(t);
    }
  });

  it('a tool result keeps the narrow rule: shapes yes, labels no', () => {
    expect(redactToolText(FOUND.jwt ?? '')).not.toBe(FOUND.jwt);
    expect(redactToolText(FOUND.aws ?? '')).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(redactToolText(FOUND.pem ?? '')).not.toContain('FAKEFAKEFAKEFAKEFAKEFAKEFAKE');
    expect(redactToolText('STORAGE_KEY = "ancile_theme_v2"')).toBe('STORAGE_KEY = "ancile_theme_v2"');
  });

  it('the secret ask (callHoldsSecret) sees the same shapes in a call', () => {
    expect(callHoldsSecret({ content: `notes\n${FOUND.pw_symbols}` })).toBe(true);
    expect(callHoldsSecret({ content: FOUND.pem })).toBe(true);
    expect(callHoldsSecret({ content: FOUND.db_nolabel })).toBe(true);
    expect(callHoldsSecret({ content: 'ordinary notes about the build' })).toBe(false);
  });
});

describe('redact(): by key name, in depth, and short values', () => {
  const V = 'FAKEfakeFAKEfake1234';

  it('masks x-api-key, clientSecret, authToken, proxy-authorization and camel-case names', () => {
    const out = redact({
      'x-api-key': V,
      clientSecret: V,
      authToken: V,
      'proxy-authorization': V,
      api_key: V,
      sessionToken: V,
      dbPassword: V,
      Authorization: V,
      name: 'ancile',
      cache_key: 'embeddings_v3_large',
    }) as Record<string, string>;
    for (const k of [
      'x-api-key',
      'clientSecret',
      'authToken',
      'proxy-authorization',
      'api_key',
      'sessionToken',
      'dbPassword',
      'Authorization',
    ])
      expect(out[k], k).not.toContain('FAKEfake');
    expect(out.name).toBe('ancile');
  });

  it('past depth 8 the subtree is masked, never returned as it is', () => {
    let deep: Record<string, unknown> = { password: V, note: 'hi' };
    for (let i = 0; i < 12; i++) deep = { inner: deep };
    expect(JSON.stringify(redact(deep))).not.toContain(V);
  });

  it('a short value keeps fewer than four characters', () => {
    expect(maskSecret('abcd1234')).toBe('…34');
    expect(maskSecret('abc')).toBe('…');
    expect(maskSecret('abcdefghijkl')).toBe('…jkl');
    expect(maskSecret('abcdefghijklmnop')).toBe('…mnop');
  });
});

describe('the three look-alikes call the one detector (T20)', () => {
  it('portability holdsSecret: by key name, and by any shape or label in a string', () => {
    expect(exportHoldsSecret({ settings: { note: FOUND.pw_symbols } })).toBe(true);
    expect(exportHoldsSecret({ settings: { note: FOUND.glpat } })).toBe(true);
    expect(exportHoldsSecret({ settings: { api_key: 'x' } })).toBe(true);
    expect(exportHoldsSecret({ settings: { theme: 'dark', count: 3 } })).toBe(false);
  });

  it('a recorded web page masks a labelled password and a vendor key, and still its call ids', () => {
    const out = recordRedact({
      text: `page says ${FOUND.pw_symbols} and id msg_abcdefgh12345`,
      k: FOUND.glpat,
    }) as Record<string, string>;
    expect(out.text).not.toContain('Fake@Pass!2345');
    expect(out.text).toContain('msg-[redacted]');
    expect(out.k).not.toContain('FAKEfakeFAKEfakeFAKE');
  });

  it('the Redact flow node has a secret kind, with the one detector behind it', () => {
    const r = flowRedact(`Contact a@b.test, ${FOUND.pw_symbols}, ${FOUND.aws}`, ['email', 'secret'], 'label');
    expect(r.text).toContain('[EMAIL]');
    expect(r.text).not.toContain('Fake@Pass!2345');
    expect(r.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(r.counts.secret).toBeGreaterThanOrEqual(2);
    // Not asked for: untouched.
    expect(flowRedact(FOUND.aws ?? '', ['email'], 'label').text).toBe(FOUND.aws);
  });
});
