/**
 * LD1: this computer's licence key and the proof it signs (license/device.ts). A fixed key and a fixed
 * timestamp give a known header, which node:crypto verifies against the contract's six lines.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { clockOffsetS, DeviceKey, describeOffset, dkhOf, proofPath } from '../../src/license/device';
import { DEVICE_KEY_NAME, HostBackend, type TokenBackend } from '../../src/license/tokens';

const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
const PUB = 'ebVWLo_mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ';
const DKH = 'ZbYGc9btiEvwHCwiLYKtoHQPKawzVdapJcgfF_R6J7g';
const HEADER =
  'v1.1790000000.11iW8aqyq66TDtsX1WHhMJ-EFbj2CGtWCn0_6qjZDd19uu1w15_wLq97IFKu7Q0hj8Bpo0YGlVUeghDHrB3YDw';

class MapBackend implements TokenBackend {
  readonly m = new Map<string, string>();
  async get(k: string) {
    return this.m.get(k);
  }
  async set(k: string, v: string | null) {
    if (v === null) this.m.delete(k);
    else this.m.set(k, v);
  }
}

/** A raw Ed25519 public key as a node KeyObject, from the base64url the server is sent. */
const publicKeyOf = (b64: string) =>
  createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(b64, 'base64url')]),
    format: 'der',
    type: 'spki',
  });

describe('the device proof', () => {
  it('gives the known public key, hash and header for a fixed key and timestamp', () => {
    const k = DeviceKey.fromSeed(SEED);
    expect(k.publicKey).toBe(PUB);
    expect(k.hash).toBe(DKH);
    expect(
      k.proof({
        method: 'post',
        path: '/api/license/refresh',
        deviceId: 'dev-1',
        token: 'h.p.s',
        ts: 1790000000,
      }),
    ).toBe(HEADER);
  });

  it('is a signature node:crypto verifies over the six lines joined with a line feed', () => {
    const k = DeviceKey.fromSeed(SEED);
    const [v, ts, sig] = HEADER.split('.') as [string, string, string];
    expect(v).toBe('v1');
    const text = [
      'nvx-device-proof/v1',
      'POST',
      '/api/license/refresh',
      'dev-1',
      ts,
      createHash('sha256').update('h.p.s').digest('hex'),
    ].join('\n');
    expect(verify(null, Buffer.from(text), publicKeyOf(k.publicKey), Buffer.from(sig, 'base64url'))).toBe(
      true,
    );
    // Any change to a line breaks it.
    expect(
      verify(
        null,
        Buffer.from(text.replace('POST', 'GET')),
        publicKeyOf(k.publicKey),
        Buffer.from(sig, 'base64url'),
      ),
    ).toBe(false);
    expect(sig).not.toMatch(/[=+/]/);
  });

  it('makes a fresh timestamp for every call, and a fresh signature with it', () => {
    const k = DeviceKey.fromSeed(SEED);
    const a = k.proof({ method: 'POST', path: '/p', deviceId: 'd', token: 't', ts: 100 });
    const b = k.proof({ method: 'POST', path: '/p', deviceId: 'd', token: 't', ts: 101 });
    expect(a).not.toBe(b);
    const now = k.proof({ method: 'POST', path: '/p', deviceId: 'd', token: 't' });
    const stamp = Number(now.split('.')[1]);
    expect(Math.abs(stamp - Date.now() / 1000)).toBeLessThan(5);
  });

  it('signs the path on the product host with no query', () => {
    expect(proofPath('https://ancile.nvx.sh/api/license/', '/refresh')).toBe('/api/license/refresh');
    expect(proofPath('https://ancile.nvx.sh/api/license', '/activate?x=1')).toBe('/api/license/activate');
  });
});

describe('the key store', () => {
  it('makes a key on the first start that has none, and finds the same one afterwards', async () => {
    const store = new MapBackend();
    const first = await DeviceKey.load(store);
    expect(first.made).toBe(true);
    expect(store.m.get(DEVICE_KEY_NAME)).toBeTruthy();
    const again = await DeviceKey.load(store);
    expect(again.made).toBe(false);
    expect(again.key.publicKey).toBe(first.key.publicKey);
    expect(again.key.publicKey).toHaveLength(43);
  });

  it('replaces a stored value that is not a key, as a wiped store is replaced', async () => {
    const store = new MapBackend();
    store.m.set(DEVICE_KEY_NAME, 'not-a-key');
    const r = await DeviceKey.load(store);
    expect(r.made).toBe(true);
    expect(Buffer.from(store.m.get(DEVICE_KEY_NAME) ?? '', 'base64url')).toHaveLength(32);
  });

  it('in the desktop app is handed over by the shell, scrubbed from the environment, and queued back when made', async () => {
    const env: NodeJS.ProcessEnv = { ANCILE_DEVICE_KEY: SEED.toString('base64url') };
    const host = HostBackend.fromEnv(env);
    expect('ANCILE_DEVICE_KEY' in env).toBe(false);
    expect((await DeviceKey.load(host)).key.publicKey).toBe(PUB);
    expect(host.pending).toBe(false);
    const fresh = new HostBackend();
    let queued = 0;
    fresh.onChange(() => queued++);
    const made = await DeviceKey.load(fresh);
    expect(made.made).toBe(true);
    expect(queued).toBe(1);
    expect(fresh.snapshot().device_key).toBe(
      fresh.snapshot().device_key && (await fresh.get(DEVICE_KEY_NAME)),
    );
  });
});

describe('dkh', () => {
  const tokenWith = (claims: object) =>
    `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

  it('is held when the token names this key, or names none', () => {
    const k = DeviceKey.fromSeed(SEED);
    expect(dkhOf(tokenWith({ dkh: DKH }))).toBe(DKH);
    expect(k.holdsFor(tokenWith({ dkh: DKH }))).toBe(true);
    expect(k.holdsFor(tokenWith({ v: 2 }))).toBe(true);
    expect(k.holdsFor('not a token')).toBe(true);
  });

  it('is not held when the token was made for another key', () => {
    const k = DeviceKey.fromSeed(SEED);
    expect(k.holdsFor(tokenWith({ dkh: 'c29tZW9uZSBlbHNl' }))).toBe(false);
  });
});

describe('clock words', () => {
  it('reads the offset from a Date header', () => {
    const now = Date.parse('2026-10-29T10:00:00Z');
    expect(clockOffsetS('Thu, 29 Oct 2026 10:05:00 GMT', now)).toBe(300);
    expect(clockOffsetS(null, now)).toBeNull();
    expect(describeOffset(300)).toBe('about 5 minutes');
    expect(describeOffset(-7200)).toBe('about 2 hours');
  });
});

describe('the private key stays inside', () => {
  it('is not in JSON, util.inspect or any enumerable property', () => {
    const k = DeviceKey.fromSeed(SEED);
    const seen = [
      JSON.stringify(k),
      inspect(k, { showHidden: true, depth: 5 }),
      String(k),
      Object.keys(k).join(),
    ];
    for (const text of seen) {
      expect(text).not.toContain(SEED.toString('base64url'));
      expect(text).not.toContain(SEED.toString('base64'));
      expect(text).not.toContain(SEED.toString('hex'));
    }
    expect(JSON.stringify(k)).toContain(PUB);
  });
});
