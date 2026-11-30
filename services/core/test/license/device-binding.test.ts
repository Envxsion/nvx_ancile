/**
 * LD1: the Free build's activate, transfer and daily refresh carry the device key and its proof. A fake licence
 * server verifies every signature with the public key it was sent (or the one the seat holds), the way nvx.sh
 * does: the six lines, the 120 second window, each signature once.
 */
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceKey, PROOF_WINDOW_S } from '../../src/license/device';
import { SecretBackend, TOKEN_KEY, withLicenceTokens } from '../../src/license/tokens';
import { DEVICE_KEY as DEVICE_ID_KEY, freeModule, UPDATES_KEY } from '../../src/pro/free';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { testOwnerAction } from '../support/ownerAction';

const KEY = 'NVX-ABCD-EFGH-JKMN';
const json = (status: number, b: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...headers } });

const publicKeyOf = (b64: string) =>
  createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(b64, 'base64url')]),
    format: 'der',
    type: 'spki',
  });

type Body = {
  key?: string;
  token?: string;
  transfer?: boolean;
  device: { id: string; label?: string; pubkey?: string };
};
type Seen = { method: string; path: string; headers: Record<string, string>; body: Body };

/** What nvx.sh does with a proof, and nothing else about licences. */
class FakeServer {
  serverNow = Date.now();
  seatKey: string | null = null;
  seatDevice: string | null = null;
  seen: Seen[] = [];
  replay = new Set<string>();
  /** Set to answer every call with this instead. */
  force: Response | null = null;
  /** Tokens carry dkh once the seat has a key. */
  token = () => {
    const claims: Record<string, unknown> = { v: 2, product: 'ancile', dev: this.seatDevice, exp: 2e9 };
    if (this.seatKey)
      claims.dkh = createHash('sha256').update(Buffer.from(this.seatKey, 'base64url')).digest('base64url');
    return `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  };

  private date() {
    return { date: new Date(this.serverNow).toUTCString() };
  }

  private proofOk(s: Seen, pubkey: string, proves: string): 'ok' | 'missing' | 'stale' | 'bad' | 'replay' {
    const h = s.headers['x-nvx-device-proof'];
    const m = /^v1\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(h ?? '');
    if (!m) return 'missing';
    const ts = Number(m[1]);
    if (Math.abs(ts - this.serverNow / 1000) > PROOF_WINDOW_S) return 'stale';
    const text = [
      'nvx-device-proof/v1',
      s.method,
      s.path,
      s.body.device.id,
      String(ts),
      createHash('sha256').update(proves).digest('hex'),
    ].join('\n');
    const ok = verify(null, Buffer.from(text), publicKeyOf(pubkey), Buffer.from(m[2] ?? '', 'base64url'));
    if (!ok) return 'bad';
    const sig = createHash('sha256')
      .update(m[2] ?? '')
      .digest('hex');
    if (this.replay.has(sig)) return 'replay';
    this.replay.add(sig);
    return 'ok';
  }

  fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: JSON.parse(String(init?.body ?? '{}')) as Body,
    };
    this.seen.push(s);
    if (this.force) return this.force.clone();
    const d = this.date();
    const refuse = (status: number, code: string, extra: object = {}) =>
      json(status, { error: { code }, ...extra }, d);
    if (s.path.endsWith('/activate')) {
      const pub = s.body.device?.pubkey as string | undefined;
      if (pub !== undefined) {
        if (Buffer.from(pub, 'base64url').length !== 32) return refuse(400, 'license.bad_device');
        const r = this.proofOk(s, pub, s.body.key as string);
        if (r !== 'ok') return refuse(401, 'license.bad_proof', { updates: 'halt' });
        this.seatKey = pub;
      }
      this.seatDevice = s.body.device.id as string;
      return json(200, { token: this.token(), updates: 'pro' }, d);
    }
    if (s.path.endsWith('/refresh')) {
      const pub = s.body.device?.pubkey as string | undefined;
      const candidate = this.seatKey ?? pub;
      if (this.seatKey && !pub) return refuse(401, 'license.bad_proof', { updates: 'halt' });
      if (candidate) {
        const r = this.proofOk(s, candidate, s.body.token as string);
        if (r !== 'ok') return refuse(401, 'license.bad_proof', { updates: 'halt' });
        if (!this.seatKey) this.seatKey = candidate; // registered once
      }
      return json(200, { token: this.token(), updates: 'pro' }, d);
    }
    return json(404, {});
  }) as typeof fetch;
}

const spy = () => {
  const out: string[] = [];
  const w = (chunk: unknown) => {
    out.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(w as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(w as never);
  return out;
};

afterEach(() => vi.restoreAllMocks());

async function setup(
  opts: { server?: FakeServer; device?: DeviceKey; proofNow?: () => number; settings?: MemorySettings } = {},
) {
  const server = opts.server ?? new FakeServer();
  const raw = opts.settings ?? new MemorySettings();
  const secrets = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
  const backend = new SecretBackend(secrets);
  const settings = withLicenceTokens(raw, backend);
  const device = opts.device ?? (await DeviceKey.load(backend)).key;
  const m = freeModule({
    settings,
    secrets,
    licenseUrl: 'https://ancile.test/api/license',
    fetch: server.fetch,
    device,
    ...(opts.proofNow && { proofNow: opts.proofNow }),
  });
  await m.license.start();
  return { m, server, settings, raw, secrets, device, backend };
}

describe('activate and transfer carry the device key and its proof', () => {
  it('sends device.pubkey and a proof over the key as sent, and the server verifies it', async () => {
    const t = await setup();
    await t.m.license.activate(KEY, undefined, testOwnerAction());
    const call = t.server.seen[0];
    expect(call?.path).toBe('/api/license/activate');
    expect(call?.body.device.pubkey).toBe(t.device.publicKey);
    expect(call?.headers['x-nvx-device-proof']).toMatch(/^v1\.\d+\./);
    expect(t.server.seatKey).toBe(t.device.publicKey);
    expect((await t.m.license.details()).device).toBe('ok');
  });

  it('a transfer is the same call with transfer: true and registers the new key', async () => {
    const t = await setup();
    t.server.seatKey = DeviceKey.fromSeed(Buffer.alloc(32, 9)).publicKey; // another computer's key
    await t.m.license.activate(KEY, { transfer: true }, testOwnerAction());
    expect(t.server.seen[0]?.body.transfer).toBe(true);
    expect(t.server.seatKey).toBe(t.device.publicKey);
  });

  it('a malformed key is answered license.bad_device (400), and nothing is kept', async () => {
    const t = await setup();
    const stub = { publicKey: 'AAAA', proof: () => 'v1.1.x', holdsFor: () => true } as unknown as DeviceKey;
    const b = await setup({ server: t.server, device: stub });
    await expect(b.m.license.activate(KEY, undefined, testOwnerAction())).rejects.toMatchObject({
      code: 'license.bad_device',
      status: 400,
    });
    expect(await b.settings.get(TOKEN_KEY)).toBeUndefined();
  });

  it('a refused proof is license.bad_proof (401), takes no seat, and says so without blaming the clock', async () => {
    const server = new FakeServer();
    const t = await setup({ server, proofNow: () => Date.now() });
    // The server holds another key: its proof check fails while the clocks agree.
    server.force = json(401, { error: { code: 'license.bad_proof' } }, { date: new Date().toUTCString() });
    const err = await t.m.license.activate(KEY, undefined, testOwnerAction()).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'license.bad_proof', status: 401 });
    expect((err as { hint: string }).hint).toMatch(/Turn Pro on again/);
    expect(await t.settings.get(TOKEN_KEY)).toBeUndefined();
  });

  it('a stale timestamp is refused by the server, and the hint says the clock is off and by how much', async () => {
    const server = new FakeServer();
    const t = await setup({ server, proofNow: () => Date.now() - 10 * 60_000 });
    const err = await t.m.license.activate(KEY, undefined, testOwnerAction()).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: 'license.bad_proof',
      status: 401,
      title: 'This computer’s clock is out',
    });
    expect((err as { hint: string }).hint).toContain('about 10 minutes behind');
    expect(server.seatKey).toBeNull();
  });
});

describe('the daily refresh', () => {
  it('carries device.pubkey and a proof, and registers the key on a seat that has none', async () => {
    const server = new FakeServer();
    server.seatDevice = 'x';
    const t = await setup({ server });
    await t.settings.set(DEVICE_ID_KEY, 'dev-a');
    await t.settings.set(TOKEN_KEY, server.token()); // no dkh: an old seat
    expect(server.seatKey).toBeNull();
    await t.m.license.refresh();
    const call = server.seen.at(-1);
    expect(call?.path).toBe('/api/license/refresh');
    expect(call?.body.device).toEqual({ id: expect.any(String), pubkey: t.device.publicKey });
    expect(server.seatKey).toBe(t.device.publicKey);
    expect(await t.settings.get(UPDATES_KEY)).toBe('pro');
    expect(await t.settings.get(TOKEN_KEY)).toContain('.'); // the new token carries dkh now
    expect((await t.m.license.details()).device).toBe('ok');
  });

  it('every call has its own proof, even two in one second', async () => {
    const server = new FakeServer();
    server.serverNow = 1_790_000_000_000;
    const t = await setup({ server, proofNow: () => 1_790_000_000_000 });
    await t.m.license.activate(KEY, undefined, testOwnerAction());
    await t.m.license.refresh();
    await t.m.license.refresh();
    const proofs = server.seen.map((s) => s.headers['x-nvx-device-proof']);
    expect(new Set(proofs).size).toBe(3);
    // ts moved on, so the server's one-use rule did not trip: three good answers.
    expect(await t.settings.get(UPDATES_KEY)).toBe('pro');
  });

  it('a wiped key store: the new key does not match the token, so nvx.sh is not asked, and Activate again fixes it', async () => {
    const server = new FakeServer();
    const first = await setup({ server });
    await first.m.license.activate(KEY, undefined, testOwnerAction());
    const oldToken = await first.settings.get<string>(TOKEN_KEY);
    // The key store is wiped: same settings, a new key.
    const second = await setup({ server });
    await second.settings.set(TOKEN_KEY, oldToken);
    server.seen.length = 0;
    await second.m.license.refresh();
    expect(server.seen).toHaveLength(0);
    const d = await second.m.license.details();
    expect(d.device).toBe('other_computer');
    expect(d.problem).toMatch(/another computer/);
    // Activate again, with the licence key: the seat's key is replaced.
    await second.m.license.activate(KEY, undefined, testOwnerAction());
    expect(server.seatKey).toBe(second.device.publicKey);
    expect((await second.m.license.details()).device).toBe('ok');
    await second.m.license.refresh();
    expect(server.seen.at(-1)?.path).toBe('/api/license/refresh');
    expect(await second.settings.get(UPDATES_KEY)).toBe('pro');
  });

  it('a token with no dkh from a seat that already has another key gets bad_proof: key_lost, once, never in a loop', async () => {
    const server = new FakeServer();
    server.seatDevice = 'x';
    server.seatKey = DeviceKey.fromSeed(Buffer.alloc(32, 5)).publicKey;
    const t = await setup({ server });
    await t.settings.set(TOKEN_KEY, 'e30.e30.sig'); // carries no dkh
    server.seen.length = 0;
    await t.m.license.refresh();
    expect(server.seen).toHaveLength(1);
    expect(await t.settings.get(UPDATES_KEY)).toBe('halt'); // today's handling is kept
    const d = await t.m.license.details();
    expect(d.device).toBe('key_lost');
    // Opening the screen asks for nothing more.
    await t.m.license.details();
    expect(server.seen).toHaveLength(1);
    // Activating again with the licence key replaces the seat's key and clears it.
    await t.m.license.activate(KEY, undefined, testOwnerAction());
    expect(server.seatKey).toBe(t.device.publicKey);
    expect((await t.m.license.details()).device).toBe('ok');
  });

  it('clock skew is told as skew, not as a lost key, and the key is left alone', async () => {
    const server = new FakeServer();
    server.seatDevice = 'x';
    const t = await setup({ server });
    await t.settings.set(TOKEN_KEY, server.token());
    server.serverNow = Date.now() + 15 * 60_000; // nvx.sh is 15 minutes ahead of this computer
    await t.m.license.refresh();
    const d = await t.m.license.details();
    expect(d.device).toBe('ok');
    expect(d.problem).toContain('clock is out');
    expect(d.problem).toContain('about 15 minutes');
    // Fixed: the next good answer clears it.
    server.serverNow = Date.now();
    await t.m.license.refresh();
    expect((await t.m.license.details()).problem).toBeNull();
  });

  it.each([
    [429, { error: { code: 'license.rate_limited' } }],
    [503, { error: { code: 'license.unavailable' } }],
  ])('%i is offline: nothing changes, nothing is marked lost', async (status, body) => {
    const server = new FakeServer();
    server.seatDevice = 'x';
    const t = await setup({ server });
    await t.settings.set(TOKEN_KEY, 'e30.e30.sig');
    await t.settings.set(UPDATES_KEY, 'pro');
    server.force = json(status, body);
    await t.m.license.refresh();
    expect(await t.settings.get(UPDATES_KEY)).toBe('pro');
    expect(await t.settings.get(TOKEN_KEY)).toBe('e30.e30.sig');
    expect((await t.m.license.details()).device).toBe('ok');
    expect(server.seen).toHaveLength(1);
  });
});

describe('showing nothing', () => {
  it('no log, answer, error, request, token or setting holds the private key', async () => {
    const out = spy();
    const server = new FakeServer();
    const t = await setup({ server });
    const seed = (await t.backend.get('license.device_key')) as string;
    expect(seed).toBeTruthy();
    const bits = [
      seed,
      Buffer.from(seed, 'base64url').toString('hex'),
      Buffer.from(seed, 'base64url').toString('base64'),
    ];

    const results: unknown[] = [];
    results.push(await t.m.license.activate(KEY, undefined, testOwnerAction()));
    results.push(await t.m.license.refresh());
    server.force = json(401, { error: { code: 'license.bad_proof' } }, { date: new Date().toUTCString() });
    results.push(await t.m.license.activate(KEY, undefined, testOwnerAction()).catch((e: unknown) => e));
    results.push(JSON.stringify(await t.m.license.details()));
    const sentToServer = JSON.stringify(server.seen);
    const everythingKept = JSON.stringify([...(t.raw as unknown as { m: Map<string, unknown> }).m]);
    const printed = out.join('');
    const returned = JSON.stringify(results, (_, v) =>
      v instanceof Error ? { ...v, message: v.message } : v,
    );
    for (const text of [sentToServer, everythingKept, printed, returned, JSON.stringify(t.device)])
      for (const b of bits) expect(text).not.toContain(b);
    // And the public key, which is meant to leave, did.
    expect(sentToServer).toContain(t.device.publicKey);
  });
});
