/**
 * Licence hardening: a release build trusts only the keys built in and
 * ignores NVX_TIER, and expiry is checked against a time that only moves
 * forward, so winding the clock back keeps nothing alive.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  chosenTier,
  OFFICIAL_TELEMETRY_URL,
  RELEASE_BUILD,
  telemetryEndpoint,
  trustedKeys,
} from '../../src/build';
import { LicenceClock } from '../../src/license/clock';
import { verifyToken } from '../../src/license/verify';
import { MemorySettings } from '../../src/settings';

const official: Record<string, string> = { k1: 'official' };
const mine: Record<string, string> = { k9: 'mine' };

describe('release builds', () => {
  it('run from source as a development build', () => {
    expect(RELEASE_BUILD).toBe(false);
  });

  it('trust only the keys built in, whatever the environment says', () => {
    expect(trustedKeys(official, mine, true)).toBe(official);
    expect(trustedKeys(official, null, true)).toBe(official);
    // Development and tests may use their own signing key.
    expect(trustedKeys(official, mine, false)).toBe(mine);
    expect(trustedKeys(official, null, false)).toBe(official);
  });

  it('ignore NVX_TIER, so the edition is whatever was bundled', () => {
    expect(chosenTier('pro', true)).toBeUndefined();
    expect(chosenTier('free', true)).toBeUndefined();
    expect(chosenTier('free', false)).toBe('free');
  });

  it('sends usage statistics to nvx.sh only from a release build, unless told otherwise', () => {
    expect(telemetryEndpoint(undefined, true)).toBe(OFFICIAL_TELEMETRY_URL);
    expect(telemetryEndpoint(undefined, false)).toBeUndefined();
    expect(telemetryEndpoint('https://stats.example', true)).toBe('https://stats.example');
    expect(OFFICIAL_TELEMETRY_URL).toBe('https://ancile.nvx.sh/api/telemetry');
  });
});

function token(claims: Record<string, unknown>) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x as string;
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = enc({ alg: 'EdDSA', kid: 'k1' });
  const p = enc({ v: 1, id: 'lic_1', tier: 'pro', feat: '*', kid: 'k1', dev: 'dev-1', ...claims });
  const sig = sign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
  return { token: `${h}.${p}.${sig}`, keys: { k1: x } };
}

describe('licence clock', () => {
  const DAY = 86_400_000;

  it('never goes backwards, and remembers across restarts', async () => {
    const settings = new MemorySettings();
    let t = Date.parse('2026-10-09T00:00:00Z');
    const clock = new LicenceClock(settings, () => t);
    await clock.load();
    t += 10 * DAY;
    expect(clock.now()).toBe(t);
    const later = t;
    t -= 30 * DAY; // wound back
    expect(clock.now()).toBe(later);
    expect(clock.behind()).toBe(true);
    const again = new LicenceClock(settings, () => t);
    await again.load();
    expect(again.now()).toBe(later);
  });

  it('writes its floor rarely while Core sits open, and once more when Core stops (no writes at rest)', async () => {
    const MIN = 60_000;
    const base = new MemorySettings();
    const saves: number[] = [];
    const settings = Object.assign(Object.create(base) as MemorySettings, {
      get: base.get.bind(base),
      set: async (key: string, value: unknown) => {
        if (key === 'license.time_floor') saves.push(value as number);
        await base.set(key, value);
      },
    });
    let t = Date.parse('2026-10-09T00:00:00Z');
    const clock = new LicenceClock(settings, () => t);
    await clock.load();
    const atStart = saves.length;
    // A licence check asks the time once a minute, for an hour.
    for (let i = 0; i < 60; i++) {
      t += MIN;
      clock.now();
    }
    // Four saves at the most: a 15-minute rhythm, not one a minute.
    expect(saves.length - atStart).toBeLessThanOrEqual(4);
    expect(saves.length - atStart).toBeGreaterThanOrEqual(1);
    // Stopping saves where it got to, so a restart cannot be wound back past it.
    t += 3 * MIN;
    clock.now();
    await clock.flush();
    expect(saves.at(-1)).toBe(t);
    const before = saves.length;
    await clock.flush(); // nothing moved: nothing written
    expect(saves.length).toBe(before);
    const again = new LicenceClock(base, () => t - 30 * MIN * 24);
    await again.load();
    expect(again.now()).toBe(t);
  });

  it('keeps an expired token expired when the clock is wound back', async () => {
    const issued = Date.parse('2026-10-01T00:00:00Z') / 1000;
    const { token: tok, keys } = token({ iat: issued, exp: issued + 14 * 86_400 });
    let t = (issued + 20 * 86_400) * 1000; // six days past expiry
    const clock = new LicenceClock(new MemorySettings(), () => t);
    await clock.load();
    clock.now();
    t = (issued + 86_400) * 1000; // back to the day after issue
    const r = verifyToken(tok, { keys, build: 'pro', deviceId: 'dev-1', now: clock.now() });
    expect(r.failure).toBe('expired');
    // Without the floor the same token would pass: the floor is what stops it.
    expect(verifyToken(tok, { keys, build: 'pro', deviceId: 'dev-1', now: t }).failure).toBeUndefined();
  });

  it('learns the true time from the licence server and from a token', async () => {
    let t = Date.parse('2026-01-01T00:00:00Z');
    // The monotonic clock moves with the fake one: real time passes here.
    const clock = new LicenceClock(
      new MemorySettings(),
      () => t,
      () => t,
    );
    await clock.load();
    clock.observeHeader('Fri, 09 Oct 2026 00:00:00 GMT');
    expect(new Date(clock.now()).toISOString()).toBe('2026-10-09T00:00:00.000Z');
    clock.observe(Date.parse('2026-10-10T00:00:00Z'));
    expect(new Date(clock.now()).toISOString()).toBe('2026-10-10T00:00:00.000Z');
    clock.observeHeader('not a date');
    // Eleven months later this computer's clock is still nine months slow: the server's time moves on.
    t = Date.parse('2026-12-01T00:00:00Z');
    expect(new Date(clock.now()).toISOString()).toBe('2027-09-08T00:00:00.000Z');
  });
});

describe('a wrong clock (ROADMAP.md track G)', () => {
  const MIN = 60_000;
  const DAY = 86_400_000;
  const T = Date.parse('2026-10-12T09:00:00Z');

  it('believes a clock within ten minutes of the server', async () => {
    let t = T + 7 * MIN;
    let mono = 0;
    const clock = new LicenceClock(
      new MemorySettings(),
      () => t,
      () => mono,
    );
    await clock.load();
    clock.observeServer(T);
    t += 5 * MIN;
    mono += 5 * MIN;
    expect(clock.now()).toBe(t);
  });

  it('does not end a licence early when the clock is a year ahead', async () => {
    const issued = Math.floor(T / 1000) - DAY / 1000;
    const { token: tok, keys } = token({ iat: issued, exp: issued + 14 * 86_400 });
    let t = T + 365 * DAY; // a year ahead
    let mono = 0;
    const clock = new LicenceClock(
      new MemorySettings(),
      () => t,
      () => mono,
    );
    await clock.load();
    // Before any check, the clock alone says the token is long expired…
    expect(verifyToken(tok, { keys, build: 'pro', deviceId: 'dev-1', now: clock.now() }).failure).toBe(
      'expired',
    );
    // …nvx.sh's reply says what time it really is, and brings the floor back.
    clock.observeServer(T);
    t += 2 * DAY;
    mono += 2 * DAY;
    expect(clock.now()).toBe(T + 2 * DAY);
    expect(
      verifyToken(tok, { keys, build: 'pro', deviceId: 'dev-1', now: clock.now() }).failure,
    ).toBeUndefined();
    expect(clock.offset()).toBe(-365 * DAY);
  });

  it('uses the last server time when the clock is clearly behind it, across a restart too', async () => {
    const settings = new MemorySettings();
    let t = T;
    let mono = 0;
    const clock = new LicenceClock(
      settings,
      () => t,
      () => mono,
    );
    await clock.load();
    clock.observeServer(T);
    t = T - 3 * 3600_000; // set three hours back
    mono += 30 * MIN;
    expect(clock.now()).toBe(T + 30 * MIN);
    expect(clock.behind()).toBe(true);
    // After a restart there is no monotonic reference: never earlier than the server time seen.
    const again = new LicenceClock(
      settings,
      () => t,
      () => 0,
    );
    await again.load();
    expect(again.now()).toBeGreaterThanOrEqual(T + 30 * MIN);
  });

  it('keeps an expired token expired when the clock is wound back after a check', async () => {
    const issued = Math.floor(T / 1000) - 20 * 86_400;
    const { token: tok, keys } = token({ iat: issued, exp: issued + 14 * 86_400 });
    let t = T;
    const clock = new LicenceClock(
      new MemorySettings(),
      () => t,
      () => 0,
    );
    await clock.load();
    clock.observeServer(T);
    t = (issued + 86_400) * 1000;
    expect(verifyToken(tok, { keys, build: 'pro', deviceId: 'dev-1', now: clock.now() }).failure).toBe(
      'expired',
    );
  });
});

describe('token v2 (NVX licensing v2)', () => {
  const now = Math.floor(Date.now() / 1000);
  const times = { iat: now - 10, exp: now + 86_400 };

  it('accepts v1, and v2 for NVX Ancile', () => {
    const v1 = token(times);
    expect(verifyToken(v1.token, { keys: v1.keys, build: 'pro', deviceId: 'dev-1' }).status.verified).toBe(
      true,
    );
    const v2 = token({ ...times, v: 2, product: 'ancile' });
    expect(verifyToken(v2.token, { keys: v2.keys, build: 'pro', deviceId: 'dev-1' }).status.verified).toBe(
      true,
    );
  });

  it('refuses a token for another NVX product', () => {
    const other = token({ ...times, v: 2, product: 'session' });
    const r = verifyToken(other.token, { keys: other.keys, build: 'pro', deviceId: 'dev-1' });
    expect(r.failure).toBe('wrong_product');
    expect(r.status.tier).toBe('free');
  });

  it('refuses a version it does not know', () => {
    const v3 = token({ ...times, v: 3, product: 'ancile' });
    expect(verifyToken(v3.token, { keys: v3.keys, build: 'pro', deviceId: 'dev-1' }).failure).toBe(
      'bad_token',
    );
  });
});
