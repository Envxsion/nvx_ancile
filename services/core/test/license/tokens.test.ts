/**
 * PF1: the licence token is not in Core's settings table. Server mode keeps it in the encrypted secret
 * store; the desktop app keeps it in the OS keychain, through the shell. An older version's value is moved
 * once and removed from settings. The update check and the licence calls still get it.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  assertNoLicenceTokensInEnv,
  HostBackend,
  LAST_TOKEN_KEY,
  migrateLicenceTokens,
  SecretBackend,
  TOKEN_KEY,
  withLicenceTokens,
} from '../../src/license/tokens';
import { errorHandler } from '../../src/obs/errors';
import { freeModule } from '../../src/pro/free';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { UpdateOfferBox, updateInternalRoutes } from '../../src/system/updates';
import { testOwnerAction } from '../support/ownerAction';

const secretStore = () => new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
const json = (status: number, b: unknown) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

describe('server mode: the encrypted secret store', () => {
  it('keeps both tokens in the secret store, and every other setting where it was', async () => {
    const raw = new MemorySettings();
    const secrets = secretStore();
    const settings = withLicenceTokens(raw, new SecretBackend(secrets));
    await settings.set(TOKEN_KEY, 'h.p.s');
    await settings.set(LAST_TOKEN_KEY, 'h.p.last');
    await settings.set('updates.channel', 'beta');
    expect(await settings.get(TOKEN_KEY)).toBe('h.p.s');
    expect(await secrets.get(TOKEN_KEY)).toBe('h.p.s');
    expect(await secrets.get(LAST_TOKEN_KEY)).toBe('h.p.last');
    expect(await raw.get(TOKEN_KEY)).toBeUndefined();
    expect(await raw.get(LAST_TOKEN_KEY)).toBeUndefined();
    expect(await raw.get('updates.channel')).toBe('beta');
    await settings.set(TOKEN_KEY, null);
    expect(await secrets.get(TOKEN_KEY)).toBeUndefined();
  });

  it('moves what an older version left in settings, once, and deletes it from settings', async () => {
    const raw = new MemorySettings();
    await raw.set(TOKEN_KEY, 'h.old.s');
    await raw.set(LAST_TOKEN_KEY, 'h.old.last');
    const secrets = secretStore();
    const backend = new SecretBackend(secrets);
    expect(await migrateLicenceTokens(raw, backend)).toEqual([TOKEN_KEY, LAST_TOKEN_KEY]);
    expect(await raw.get(TOKEN_KEY)).toBeUndefined();
    expect(await raw.get(LAST_TOKEN_KEY)).toBeUndefined();
    expect(await secrets.get(TOKEN_KEY)).toBe('h.old.s');
    // Again: nothing to move, nothing changes.
    expect(await migrateLicenceTokens(raw, backend)).toEqual([]);
    expect(await secrets.get(LAST_TOKEN_KEY)).toBe('h.old.last');
  });

  it('never lets a stale settings copy replace the token the store already holds', async () => {
    const raw = new MemorySettings();
    await raw.set(TOKEN_KEY, 'h.stale.s');
    const secrets = secretStore();
    await secrets.set(TOKEN_KEY, 'h.new.s');
    await migrateLicenceTokens(raw, new SecretBackend(secrets));
    expect(await secrets.get(TOKEN_KEY)).toBe('h.new.s');
    expect(await raw.get(TOKEN_KEY)).toBeUndefined();
  });

  it('the free build activates and deactivates through it: no token in settings, and the update route still gets it', async () => {
    const raw = new MemorySettings();
    const secrets = secretStore();
    const settings = withLicenceTokens(raw, new SecretBackend(secrets));
    const f = (async () => json(200, { token: 'h.p.live' })) as unknown as typeof fetch;
    const m = freeModule({ settings, secrets, licenseUrl: 'https://licence.test/api/license', fetch: f });
    await m.license.start();
    await m.license.activate('NVX-ABCD-EFGH-JK23', undefined, testOwnerAction());
    expect(await raw.get(TOKEN_KEY)).toBeUndefined();
    expect(await raw.get(LAST_TOKEN_KEY)).toBeUndefined();
    expect(JSON.stringify([...((await dumpSettings(raw)) as [string, unknown][])])).not.toContain('h.p.live');
    const res = await updateInternalRoutes({ settings, offer: new UpdateOfferBox(() => false) }).request(
      '/desktop/updates',
    );
    expect(await res.json()).toEqual({ channel: 'stable', token: 'h.p.live', updates: null });
    expect((await m.license.details()).key_held).toBe(true);

    await m.license.deactivate(testOwnerAction());
    expect(await secrets.get(TOKEN_KEY)).toBeUndefined();
    expect(await secrets.get(LAST_TOKEN_KEY)).toBeUndefined();
  });
});

/** Everything a settings store holds, for a test to look through. */
async function dumpSettings(s: MemorySettings): Promise<[string, unknown][]> {
  const out: [string, unknown][] = [];
  for (const k of ['license.token', 'license.last_token', 'license.device_id', 'license.checked_at'])
    out.push([k, await s.get(k)]);
  return out;
}

describe('the desktop app: the OS keychain, through the shell', () => {
  it('is handed the tokens in its environment, and removes them from it', async () => {
    const env = { ANCILE_LICENSE_TOKEN: 'h.k.s', ANCILE_LICENSE_LAST_TOKEN: 'h.k.last', PATH: '/bin' };
    const backend = HostBackend.fromEnv(env as NodeJS.ProcessEnv);
    expect(env).toEqual({ PATH: '/bin' });
    expect(await backend.get(TOKEN_KEY)).toBe('h.k.s');
    expect(await backend.get(LAST_TOKEN_KEY)).toBe('h.k.last');
    // Nothing has changed since the shell handed them over: the shell leaves the keychain alone.
    expect(backend.snapshot()).toEqual({ rev: 0, token: 'h.k.s', last_token: 'h.k.last', device_key: null });
    expect(backend.pending).toBe(false);
  });

  it('start-up refuses to go on with a token still in the environment', () => {
    const env = { ANCILE_LICENSE_TOKEN: 'h.k.s', PATH: '/bin' } as NodeJS.ProcessEnv;
    expect(() => assertNoLicenceTokensInEnv(env)).toThrow(/ANCILE_LICENSE_TOKEN/);
    HostBackend.fromEnv(env);
    expect(() => assertNoLicenceTokensInEnv(env)).not.toThrow();
    expect('ANCILE_LICENSE_LAST_TOKEN' in env).toBe(false);
  });

  it('queues the shell when a token is given or cleared, and the snapshot says what to keep', async () => {
    const backend = new HostBackend();
    const told = vi.fn();
    backend.onChange(told);
    const settings = withLicenceTokens(new MemorySettings(), backend);
    await settings.set(TOKEN_KEY, 'h.new.s');
    await settings.set(LAST_TOKEN_KEY, 'h.new.s');
    expect(told).toHaveBeenCalledTimes(2);
    expect(backend.pending).toBe(true);
    expect(backend.snapshot()).toEqual({ rev: 2, token: 'h.new.s', last_token: 'h.new.s', device_key: null });
    await backend.markSaved(2);
    expect(backend.pending).toBe(false);
    await settings.set(TOKEN_KEY, null);
    expect(backend.snapshot()).toEqual({ rev: 3, token: null, last_token: 'h.new.s', device_key: null });
  });

  it('keeps an older version’s copy in settings until the shell says the keychain has it, then deletes it', async () => {
    const raw = new MemorySettings();
    await raw.set(TOKEN_KEY, 'h.old.s');
    await raw.set(LAST_TOKEN_KEY, 'h.old.last');
    const backend = new HostBackend();
    const told = vi.fn();
    backend.onChange(told);
    backend.onLegacySaved(async (keys) => {
      for (const k of keys) await raw.set(k, null);
    });
    await migrateLicenceTokens(raw, backend);
    // Moved, so the update check and the licence calls have it at once; settings still has a copy, for now.
    expect(await backend.get(TOKEN_KEY)).toBe('h.old.s');
    expect(await raw.get(TOKEN_KEY)).toBe('h.old.s');
    expect(told).toHaveBeenCalled();
    const snap = backend.snapshot();
    expect(snap).toMatchObject({ token: 'h.old.s', last_token: 'h.old.last' });
    // A save of an earlier revision does not release it.
    await backend.markSaved(snap.rev - 1);
    expect(await raw.get(TOKEN_KEY)).toBe('h.old.s');
    await backend.markSaved(snap.rev);
    expect(await raw.get(TOKEN_KEY)).toBeUndefined();
    expect(await raw.get(LAST_TOKEN_KEY)).toBeUndefined();
    expect(await backend.get(TOKEN_KEY)).toBe('h.old.s');
  });

  it('answers only the shell, with the snapshot, and takes its "saved"', async () => {
    const backend = new HostBackend({ token: 'h.k.s' });
    const settings = withLicenceTokens(new MemorySettings(), backend);
    await settings.set(LAST_TOKEN_KEY, 'h.k.s');
    const app = updateInternalRoutes({ settings, offer: new UpdateOfferBox(() => false), tokens: backend });
    const got = await app.request('/desktop/licence');
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect(await got.json()).toEqual({ rev: 1, token: 'h.k.s', last_token: 'h.k.s', device_key: null });
    const saved = await app.request('/desktop/licence/saved', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rev: 1 }),
    });
    expect(saved.status).toBe(200);
    expect(backend.pending).toBe(false);
    // The update route still gives the host the token.
    expect(await (await app.request('/desktop/updates')).json()).toEqual({
      channel: 'stable',
      token: 'h.k.s',
      updates: null,
    });
  });

  it('has no licence route without a keychain host', async () => {
    const app = updateInternalRoutes({
      settings: new MemorySettings(),
      offer: new UpdateOfferBox(() => false),
    });
    app.onError(errorHandler);
    expect((await app.request('/desktop/licence')).status).toBe(404);
  });
});
