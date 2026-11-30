/**
 * PV2a: the verdict list. A served list is a compact JWS {alg:"EdDSA", kid, typ:"ancile-verdicts+jws"} with
 * iss ancile.nvx.sh and a seq. A good signature with a higher seq applies; the same or a lower seq, a wrong
 * typ, an unknown kid or a wrong iss is refused and the list in force stays; a fetch error keeps it; the
 * empty key map (as shipped) refuses everything. The licence verifier refuses a list token, and the list
 * verifier a licence token. Keys are made in memory for each run and never written anywhere; nothing is
 * fetched.
 */
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { VERDICTS_TYP, type VerdictsPayload } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_LIST, BUILT_IN_PLANS } from '../../src/fabric/plan-list';
import {
  CONFIRMED_SETTING,
  PlanBook,
  VERDICT_KEYS,
  VERDICTS_SEQ_SETTING,
  VERDICTS_SETTING,
  verifyVerdicts,
} from '../../src/fabric/verdicts';
import { verifyToken } from '../../src/license/verify';
import { MemorySettings } from '../../src/settings';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** A key pair made in memory for this test only, as the key map holds it (raw base64url). */
function testKey(kid = 'v1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
  return { kid, keys: { [kid]: x }, privateKey };
}

function jws(header: Record<string, unknown>, payload: unknown, key: KeyObject): string {
  const h = b64(header);
  const p = b64(payload);
  return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`, 'ascii'), key).toString('base64url')}`;
}

/** A served list: every built-in plan as an entry, with one change to Kimi. */
function payload(
  seq: number,
  kimi: Partial<VerdictsPayload['entries'][number]> = {},
  iss = 'ancile.nvx.sh',
): VerdictsPayload {
  return {
    v: 1,
    iss,
    seq,
    issued_at: '2026-11-20T00:00:00.000Z',
    entries: BUILT_IN_PLANS.map((p) => ({
      plan: p.id,
      through: p.through,
      verdict: p.verdict,
      use: p.use,
      words: p.words,
      link: p.source_url,
      checked: p.checked_on,
      ...(p.id === 'kimi' ? kimi : {}),
    })),
  };
}

const listToken = (k: ReturnType<typeof testKey>, body: VerdictsPayload, typ: string = VERDICTS_TYP) =>
  jws({ alg: 'EdDSA', kid: k.kid, typ }, body, k.privateKey);

describe('the built-in list', () => {
  it('ships every plan in PV2 §2 with the maker’s words, a link and the day it was checked', () => {
    expect(BUILT_IN_LIST.plans.map((p) => p.id).sort()).toEqual(
      ['chatgpt', 'claude', 'copilot', 'cursor', 'gemini-google', 'kimi', 'minimax', 'qwen', 'zai'].sort(),
    );
    for (const p of BUILT_IN_LIST.plans) {
      expect(p.words, p.id).toBeTruthy();
      expect(p.source_url, p.id).toMatch(/^https:\/\//);
      expect(p.checked_on, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(
      BUILT_IN_LIST.plans
        .filter((p) => p.use === 'interactive')
        .map((p) => p.id)
        .sort(),
    ).toEqual(['kimi', 'minimax', 'qwen', 'zai'].sort());
    expect(BUILT_IN_LIST.plans.find((p) => p.id === 'zai')?.peak).toMatchObject({
      from: '14:00',
      to: '18:00',
    });
    expect(BUILT_IN_LIST.seq).toBe(1);
  });

  it('ships the list key map empty, so every served list is refused until v1 is added', async () => {
    expect(VERDICT_KEYS).toEqual({});
    const k = testKey();
    const token = listToken(k, payload(9, { verdict: 'allowed' }));
    expect(verifyVerdicts(token, VERDICT_KEYS)).toEqual({ ok: false, outcome: 'no_key' });
    let fetched = 0;
    const book = new PlanBook({
      settings: new MemorySettings(),
      fetchToken: async () => {
        fetched++;
        return token;
      },
    });
    await book.load();
    expect(await book.apply(token)).toBe('no_key');
    // With no key, ancile.nvx.sh is not even asked.
    expect(await book.check()).toBe('no_key');
    expect(fetched).toBe(0);
    expect(book.status()).toMatchObject({ from: 'built_in', seq: 1 });
  });
});

describe('a signed list from ancile.nvx.sh', () => {
  it('applies a good signature with a higher seq, keeps it, and checks it again on start', async () => {
    const k = testKey();
    const settings = new MemorySettings();
    const book = new PlanBook({ settings, keys: k.keys });
    await book.load();
    const token = listToken(k, payload(2, { checked: '2026-11-19', words: 'Checked again.' }));
    expect(await book.apply(token)).toBe('applied');
    expect(book.status()).toMatchObject({ from: 'nvx_sh', seq: 2, last_outcome: 'applied' });
    expect(book.entry('kimi')).toMatchObject({ checked_on: '2026-11-19', words: 'Checked again.' });
    // What this release knows and the list does not change is kept (the maker's name, its published limits).
    expect(book.entry('zai')?.published.length).toBeGreaterThan(0);
    expect(await settings.get(VERDICTS_SEQ_SETTING)).toBe(2);
    expect(await settings.get(VERDICTS_SETTING)).toBe(token);
    const again = new PlanBook({ settings, keys: k.keys });
    await again.load();
    expect(again.status()).toMatchObject({ from: 'nvx_sh', seq: 2 });
  });

  it('refuses the same or a lower seq, whatever its signature: no rollback', async () => {
    const k = testKey();
    const settings = new MemorySettings();
    const book = new PlanBook({ settings, keys: k.keys });
    await book.load();
    expect(await book.apply(listToken(k, payload(3)))).toBe('applied');
    expect(await book.apply(listToken(k, payload(3, { verdict: 'allowed' })))).toBe('stale_seq');
    expect(await book.apply(listToken(k, payload(2, { verdict: 'allowed' })))).toBe('stale_seq');
    // The built-in list's seq is the floor.
    const fresh = new PlanBook({ settings: new MemorySettings(), keys: k.keys });
    await fresh.load();
    expect(await fresh.apply(listToken(k, payload(1, { verdict: 'allowed' })))).toBe('stale_seq');
    // The highest seq survives a restart even when the saved list itself no longer verifies.
    const afterRotation = new PlanBook({ settings, keys: testKey('v2').keys });
    await afterRotation.load();
    expect(afterRotation.status()).toMatchObject({ from: 'built_in' });
    expect(book.entry('kimi')?.verdict).toBe('conditions');
  });

  it('refuses a wrong typ, an unknown kid, a wrong iss or a changed body, and keeps the list in force', async () => {
    const k = testKey();
    const book = new PlanBook({ settings: new MemorySettings(), keys: k.keys });
    await book.load();
    const next = payload(2, { verdict: 'against' });
    expect(await book.apply(listToken(k, next, 'JWT'))).toBe('wrong_typ');
    expect(await book.apply(jws({ alg: 'EdDSA', kid: k.kid }, next, k.privateKey))).toBe('wrong_typ');
    const stranger = testKey('v9');
    expect(await book.apply(listToken(stranger, next))).toBe('unknown_kid');
    // Signed by another key under a trusted kid.
    expect(await book.apply(listToken({ ...stranger, kid: 'v1' }, next))).toBe('bad_signature');
    expect(await book.apply(listToken(k, payload(2, { verdict: 'against' }, 'nvx.sh')))).toBe('wrong_iss');
    const [h, , s] = listToken(k, next).split('.');
    expect(await book.apply(`${h}.${b64(payload(2, { verdict: 'allowed' }))}.${s}`)).toBe('bad_signature');
    expect(await book.apply('not a token')).toBe('bad_signature');
    expect(await book.apply({ nonsense: true })).toBe('invalid');
    expect(book.status()).toMatchObject({ from: 'built_in', seq: 1 });
    expect(book.entry('kimi')?.verdict).toBe('conditions');
  });

  it('accepts any kid in the map, so a new key can come in a release before the old one goes', async () => {
    const v1 = testKey('v1');
    const v2 = testKey('v2');
    const book = new PlanBook({ settings: new MemorySettings(), keys: { ...v1.keys, ...v2.keys } });
    await book.load();
    expect(await book.apply(listToken(v1, payload(2)))).toBe('applied');
    expect(await book.apply(listToken(v2, payload(3)))).toBe('applied');
  });

  it('a fetch error keeps the list in force', async () => {
    const k = testKey();
    const book = new PlanBook({
      settings: new MemorySettings(),
      keys: k.keys,
      fetchToken: async () => {
        throw new Error('offline');
      },
    });
    await book.load();
    expect(await book.check()).toBe('unreachable');
    expect(book.status()).toMatchObject({ from: 'built_in', last_outcome: 'unreachable' });
  });

  it('fetches and applies through check() when the key is set', async () => {
    const k = testKey();
    const book = new PlanBook({
      settings: new MemorySettings(),
      keys: k.keys,
      fetchToken: async () => listToken(k, payload(4)),
    });
    await book.load();
    expect(await book.check()).toBe('applied');
    expect(book.status().seq).toBe(4);
  });
});

describe('a list token and a licence token are never mistaken for each other', () => {
  it('the licence verifier refuses a list token (its kid is unknown there, and its typ is a list’s)', () => {
    const k = testKey();
    const token = listToken(k, payload(2));
    expect(
      verifyToken(token, {
        keys: { k1: 'p-8EqeaC6qOZALrq3ajQg8NnGra9NLboMzEboeGgU_M' },
        build: 'pro',
        deviceId: 'dev',
      }).failure,
    ).toBe('unknown_kid');
    // Even under a key the licence map trusts, a list's typ is not a licence.
    expect(verifyToken(token, { keys: k.keys, build: 'pro', deviceId: 'dev' }).failure).toBe('bad_token');
  });

  it('the list verifier refuses a licence token', () => {
    const k = testKey('k1');
    const now = Math.floor(Date.now() / 1000);
    const licence = jws(
      { alg: 'EdDSA', kid: 'k1' },
      { v: 2, product: 'ancile', kid: 'k1', tier: 'pro', feat: '*', dev: 'dev', iat: now, exp: now + 86_400 },
      k.privateKey,
    );
    // Under the list's own keys, the licence key is unknown.
    expect(verifyVerdicts(licence, testKey('v1').keys)).toEqual({ ok: false, outcome: 'unknown_kid' });
    // Even under the very key that signed it, it has no list typ.
    expect(verifyVerdicts(licence, k.keys)).toEqual({ ok: false, outcome: 'wrong_typ' });
  });
});

describe('your confirmation follows the verdict', () => {
  it('confirms against the words the card showed, and refuses words that changed meanwhile', async () => {
    const settings = new MemorySettings();
    const book = new PlanBook({ settings });
    await book.load();
    expect(book.confirmed('kimi')).toBe(false);
    await expect(book.confirm('kimi', '2020-01-01')).rejects.toMatchObject({ code: 'plans.terms_changed' });
    await book.confirm('kimi', '2026-10-25');
    expect(book.confirmed('kimi')).toBe(true);
    expect(await settings.get(CONFIRMED_SETTING)).toMatchObject({ kimi: { verdict: 'conditions' } });
  });

  it('a tightened verdict undoes the confirmation for new work, and says the maker’s new words once', async () => {
    const k = testKey();
    const told: { title: string; body: string }[] = [];
    const book = new PlanBook({
      settings: new MemorySettings(),
      keys: k.keys,
      notify: (n) => void told.push(n),
    });
    await book.load();
    await book.confirm('kimi', '2026-10-25');
    const tighter = payload(2, {
      verdict: 'unclear',
      words: 'Kimi Code may be used only in Kimi’s own apps.',
    });
    expect(await book.apply(listToken(k, tighter))).toBe('applied');
    expect(book.confirmed('kimi')).toBe(false);
    expect(told).toHaveLength(1);
    expect(told[0]?.title).toBe('Moonshot AI changed its terms for the Kimi Code plan');
    expect(told[0]?.body).toContain('Kimi Code may be used only in Kimi’s own apps.');
  });

  it('a loosened verdict keeps the confirmation, and not allowed is never confirmed', async () => {
    const k = testKey();
    const book = new PlanBook({ settings: new MemorySettings(), keys: k.keys });
    await book.load();
    await book.confirm('kimi', '2026-10-25');
    await book.apply(listToken(k, payload(2, { verdict: 'allowed' })));
    expect(book.confirmed('kimi')).toBe(true);
    await book.apply(listToken(k, payload(3, { verdict: 'against' })));
    expect(book.confirmed('kimi')).toBe(false);
    await expect(book.confirm('kimi', '2026-10-25')).rejects.toMatchObject({ code: 'plans.not_allowed' });
  });

  it('a plan the list adds is taken only when the list names it', async () => {
    const k = testKey();
    const book = new PlanBook({ settings: new MemorySettings(), keys: k.keys });
    await book.load();
    const body = payload(2);
    body.entries.push(
      {
        plan: 'nameless',
        through: [],
        verdict: 'allowed',
        use: 'any',
        words: null,
        link: null,
        checked: '2026-11-19',
      },
      {
        plan: 'newplan',
        through: ['opencode'],
        verdict: 'conditions',
        use: 'interactive',
        words: 'Personal use only.',
        link: 'https://example.org/terms',
        checked: '2026-11-19',
        name: 'New plan',
        maker: 'Maker',
        short: 'New',
      },
    );
    expect(await book.apply(listToken(k, body))).toBe('applied');
    expect(book.entry('nameless')).toBeUndefined();
    expect(book.entry('newplan')).toMatchObject({ name: 'New plan', use: 'interactive', concurrency: 1 });
  });
});
