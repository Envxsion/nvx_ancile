/**
 * LD1: the shell asks Core for a download proof just before it downloads (POST /internal/v1/desktop/
 * download-proof). Core signs over the v3 download path, the device id, a fresh ts and the sha256 of the token
 * the shell sends. The route is the shell's alone: the install key and a paired browser are refused.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { DeviceKey } from '../../src/license/device';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { UpdateOfferBox, updateInternalRoutes } from '../../src/system/updates';
import { BROWSER, type Harness, harness, SCRIPT, TOKEN } from '../support/harness';

const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1));
const key = DeviceKey.fromSeed(SEED);
const PATH = '/api/updates/download/rel_01HXYZ';

const publicKeyOf = (b64: string) =>
  createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(b64, 'base64url')]),
    format: 'der',
    type: 'spki',
  });

async function routes(token: string | null = 'h.p.s', now = () => 1_790_000_000_000) {
  const settings = new MemorySettings();
  if (token) await settings.set('license.token', token);
  const app = updateInternalRoutes({
    settings,
    offer: new UpdateOfferBox(() => true),
    proof: { device: key, deviceId: async () => 'dev-1', now },
  });
  app.onError(errorHandler);
  return app;
}

const post = (b: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b),
});

describe('the download proof route', () => {
  it('signs over the download path, the device id, the ts and the sha256 of the token as sent', async () => {
    const app = await routes();
    const r = await app.request('/desktop/download-proof', post({ path: PATH }));
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const { name, value } = (await r.json()) as { name: string; value: string };
    expect(name).toBe('X-NVX-Device-Proof');
    const [v, ts, sig] = value.split('.') as [string, string, string];
    expect([v, ts]).toEqual(['v1', '1790000000']);
    const text = [
      'nvx-device-proof/v1',
      'GET',
      PATH,
      'dev-1',
      ts,
      createHash('sha256').update('h.p.s').digest('hex'),
    ].join('\n');
    expect(verify(null, Buffer.from(text), publicKeyOf(key.publicKey), Buffer.from(sig, 'base64url'))).toBe(
      true,
    );
  });

  it('uses the last token when the licence was revoked, as the update check does, and a fresh ts each time', async () => {
    const settings = new MemorySettings();
    await settings.set('license.last_token', 'h.last.s');
    const app = updateInternalRoutes({
      settings,
      offer: new UpdateOfferBox(() => true),
      proof: { device: key, deviceId: async () => 'dev-1', now: () => 1_790_000_000_000 },
    });
    const a = (await (await app.request('/desktop/download-proof', post({ path: PATH }))).json()) as {
      value: string;
    };
    const b = (await (await app.request('/desktop/download-proof', post({ path: PATH }))).json()) as {
      value: string;
    };
    expect(a.value).not.toBe(b.value);
    expect(Number(b.value.split('.')[1])).toBeGreaterThan(Number(a.value.split('.')[1]));
  });

  it.each([
    ['a query', '/api/updates/download/rel_1?x=1'],
    ['another route', '/api/license/refresh'],
    ['a path inside a path', '/api/updates/download/a/b'],
    ['nothing', ''],
  ])('refuses %s: it only signs the v3 download route', async (_, path) => {
    const app = await routes();
    const r = await app.request('/desktop/download-proof', post({ path }));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('request.invalid');
  });

  it('says so when no licence is held, and is not found where there is no device key', async () => {
    const none = await (await routes(null)).request('/desktop/download-proof', post({ path: PATH }));
    expect(none.status).toBe(409);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('update.no_licence');
    const bare = updateInternalRoutes({
      settings: new MemorySettings(),
      offer: new UpdateOfferBox(() => true),
    });
    bare.onError(errorHandler);
    expect((await bare.request('/desktop/download-proof', post({ path: PATH }))).status).toBe(404);
  });
});

describe('who may ask', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  async function app() {
    const settings = new MemorySettings();
    await settings.set('license.token', 'h.p.s');
    h = await harness({
      internalRoutes: [
        updateInternalRoutes({
          settings,
          offer: new UpdateOfferBox(() => true),
          proof: { device: key, deviceId: async () => 'dev-1' },
        }),
      ],
    });
    return h;
  }
  const ask = (headers: Record<string, string>) =>
    h.app.request('/internal/v1/desktop/download-proof', {
      ...post({ path: PATH }),
      headers: { 'content-type': 'application/json', ...headers },
    });

  it('answers the service token', async () => {
    await app();
    const r = await ask({ authorization: `Bearer ${TOKEN}` });
    expect(r.status).toBe(200);
  });

  it('refuses the install key', async () => {
    await app();
    const r = await ask({ authorization: SCRIPT.bearer ? `Bearer ${SCRIPT.bearer}` : '' });
    expect(r.status).toBe(401);
    expect(await r.text()).not.toContain('X-NVX-Device-Proof');
  });

  it('refuses a paired browser, with its session and origin', async () => {
    await app();
    const headers = h.headersFor(BROWSER);
    expect(headers.cookie).toBeTruthy();
    const r = await ask(headers);
    expect(r.status).toBe(401);
    expect(await r.text()).not.toContain('X-NVX-Device-Proof');
  });

  it('refuses a request with nothing', async () => {
    await app();
    expect((await ask({})).status).toBe(401);
  });
});
