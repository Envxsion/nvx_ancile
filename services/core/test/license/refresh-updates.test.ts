/**
 * PF1 item 4: the licence refresh reads the `updates` answer (pro, free or halt), keeps the last value when a
 * reply has none, never changes how the request is made beyond that, and the update route gives it to the
 * desktop host with the token. A fake licence server answers every case.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LAST_TOKEN_KEY, SecretBackend, TOKEN_KEY, withLicenceTokens } from '../../src/license/tokens';
import { freeModule, UPDATES_KEY } from '../../src/pro/free';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { UpdateOfferBox, updateInternalRoutes } from '../../src/system/updates';
import { testOwnerAction } from '../support/ownerAction';

const json = (status: number, b: unknown) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

type Call = { path: string; body: Record<string, unknown> };

async function setup(answer: (path: string) => Response | Promise<Response>) {
  const raw = new MemorySettings();
  const secrets = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
  const settings = withLicenceTokens(raw, new SecretBackend(secrets));
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    return answer(path);
  }) as typeof fetch;
  const m = freeModule({ settings, secrets, licenseUrl: 'https://licence.test/api/license', fetch: f });
  await m.license.start();
  await settings.set(TOKEN_KEY, 'h.p.s');
  await settings.set(LAST_TOKEN_KEY, 'h.p.s');
  return { m, settings, calls, raw };
}

const hostSees = async (settings: MemorySettings | ReturnType<typeof withLicenceTokens>) =>
  (
    (await (
      await updateInternalRoutes({ settings, offer: new UpdateOfferBox(() => false) }).request(
        '/desktop/updates',
      )
    ).json()) as { updates?: unknown }
  ).updates;

describe('the licence refresh and `updates`', () => {
  it('keeps the answer of a 200, and the new token it brings', async () => {
    const t = await setup(() => json(200, { token: 'h.p.new', updates: 'pro' }));
    await t.m.license.refresh();
    expect(t.calls).toEqual([
      { path: '/api/license/refresh', body: { token: 'h.p.s', device: { id: expect.any(String) } } },
    ]);
    expect(await t.settings.get(UPDATES_KEY)).toBe('pro');
    expect(await t.settings.get(TOKEN_KEY)).toBe('h.p.new');
    expect(await t.settings.get(LAST_TOKEN_KEY)).toBe('h.p.new');
    expect(await hostSees(t.settings)).toBe('pro');
  });

  it.each([
    [401, 'halt'],
    [404, 'free'],
    [410, 'halt'],
  ])('keeps the answer of a %i, and the token it was sent with', async (status, updates) => {
    const t = await setup(() => json(status, { error: 'revoked', updates }));
    await t.m.license.refresh();
    expect(await t.settings.get(UPDATES_KEY)).toBe(updates);
    expect(await t.settings.get(TOKEN_KEY)).toBe('h.p.s');
  });

  it('keeps the last value when a reply leaves the field out, or sends one it does not know', async () => {
    let n = 0;
    const replies = [
      json(200, { token: 'h.p.s', updates: 'halt' }),
      json(200, { token: 'h.p.s' }),
      json(410, { error: 'gone' }),
      json(200, { token: 'h.p.s', updates: 'later' }),
    ];
    const t = await setup(() => replies[n++] as Response);
    for (let i = 0; i < replies.length; i++) {
      await t.m.license.refresh();
      expect(await t.settings.get(UPDATES_KEY), `after reply ${i + 1}`).toBe('halt');
    }
  });

  it('changes nothing when nvx.sh cannot be reached or sends something that is not JSON', async () => {
    const t = await setup(() => json(200, { token: 'h.p.s', updates: 'pro' }));
    await t.m.license.refresh();
    const down = await setup(
      () => new Response('<html>portal</html>', { headers: { 'content-type': 'text/html' } }),
    );
    await down.m.license.refresh();
    expect(await down.settings.get(UPDATES_KEY)).toBeUndefined();
    const err = await setup(() => json(503, { updates: 'halt' }));
    await err.m.license.refresh();
    expect(await err.settings.get(UPDATES_KEY)).toBeUndefined();
  });

  it.each([
    [429, 'license.rate_limited'],
    [503, 'license.unavailable'],
  ])('treats %i %s as offline: the last value stays and nothing is retried sooner', async (status, code) => {
    let n = 0;
    const t = await setup(() =>
      n++ === 0 ? json(200, { token: 'h.p.s', updates: 'halt' }) : json(status, { error: { code } }),
    );
    await t.m.license.refresh();
    expect(await t.settings.get(UPDATES_KEY)).toBe('halt');
    await t.m.license.refresh();
    expect(await t.settings.get(UPDATES_KEY)).toBe('halt');
    expect(await t.settings.get(TOKEN_KEY)).toBe('h.p.s');
    expect(t.calls).toHaveLength(2);
  });

  it('says nothing before it has been told, and forgets on deactivate', async () => {
    const t = await setup(() => json(200, { token: 'h.p.s', updates: 'free' }));
    expect(await hostSees(t.settings)).toBeNull();
    await t.m.license.refresh();
    expect(await hostSees(t.settings)).toBe('free');
    await t.m.license.deactivate(testOwnerAction());
    expect(await hostSees(t.settings)).toBeNull();
  });

  it('asks nothing without a token', async () => {
    const t = await setup(() => json(200, { token: 'x', updates: 'pro' }));
    await t.settings.set(TOKEN_KEY, null);
    await t.m.license.refresh();
    expect(t.calls).toEqual([]);
  });
});
