/**
 * ------------------------------------------------------------------
 *  Title    |  Pro seam: the free build
 *  Ref      |  DESIGN.md §9 · NVX licensing and updates v2 §7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What runs when pro/ is empty. Pro arrives only as an
 *           |  update, so the free build takes a key: it claims a seat
 *           |  for this computer and keeps the token, which the
 *           |  desktop host sends when it asks nvx.sh for updates.
 *           |  nvx.sh then offers the Pro build of the same version
 *           |  or newer.
 *  How      |  activate: POST {base}/activate {key, device:{id,label},
 *           |  transfer?}, the same request the Pro licence manager
 *           |  makes. The token goes in settings (license.token), the
 *           |  key in the secret store (license.claim_key). Nothing is
 *           |  verified or unlocked here: this build has no Pro in it
 *           |  and cannot check a Pro token. deactivate: POST
 *           |  {base}/deactivate (best effort), then forget both.
 *           |  refresh (daily, and from the Cockpit): POST {base}/refresh
 *           |  {token, device:{id}}. 200 {token?, updates} keeps the
 *           |  new token and the updates value; 401, 404 or 410
 *           |  {error, updates} keep only the updates value; a reply
 *           |  without it keeps the last one; offline changes nothing.
 *           |  Device binding (LD1): activate and every refresh carry
 *           |  device.pubkey and X-NVX-Device-Proof (license/device.ts),
 *           |  signed over the key string or token as sent. A token whose
 *           |  `dkh` is for another key is not asked about (the answer
 *           |  would be bad_proof): details say `other_computer`. A
 *           |  bad_proof on refresh says `key_lost` (never retried in a
 *           |  loop: the next ask is the next daily one), unless the
 *           |  clocks are over 120 s apart, which says so instead.
 *           |  429 and 503 are offline.
 *  Note     |  Standalone GPL code: it imports nothing from pro/. The
 *           |  token is never logged and never leaves Core except to
 *           |  nvx.sh and the desktop host. The private key is never
 *           |  here: only DeviceKey signs.
 * ------------------------------------------------------------------
 */

import { randomUUID } from 'node:crypto';
import { AncileError, type license, pro } from '@nvx/contracts';
import { type OwnerAction, requireOwnerAction } from '../http/owner';
import { clockOffsetS, type DeviceKey, describeOffset, PROOF_WINDOW_S, proofPath } from '../license/device';
import { FREE, SKEW_S } from '../license/verify';
import type { SecretStore } from '../secrets';
import type { SettingsStore } from '../settings';
import type { ProLicense } from './types';

export const DEVICE_KEY = 'license.device_id';
const TOKEN_KEY = 'license.token';
/** Kept through a revocation (nvx.sh measures Pro's end from it); cleared only by deactivate. */
const LAST_TOKEN_KEY = 'license.last_token';
const CHECKED_KEY = 'license.checked_at';
/**
 * What the daily refresh last said about updates: 'pro' (Pro updates are on), 'free' (Pro ended: the free
 * edition is next) or 'halt' (Pro updates are paused). A reply without it leaves the last value. The desktop
 * host asks for it with the token and offers Pro updates only while it is 'pro' (or nothing has been said).
 */
export const UPDATES_KEY = 'license.updates';
export type UpdatesAnswer = 'pro' | 'free' | 'halt';
export const isUpdatesAnswer = (v: unknown): v is UpdatesAnswer =>
  v === 'pro' || v === 'free' || v === 'halt';
const DAY_MS = 24 * 60 * 60 * 1000;
const SUSPENDED_KEY = 'license.suspended';
/** nvx.sh refused this computer's proof on a refresh and the clocks agree: the seat holds another key. */
const KEY_LOST_KEY = 'license.key_lost';
const KEY_SECRET = 'license.claim_key';
const CLAIM_KEY = /^NVX-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

export function featureList(status: license.LicenseStatus): license.LicenseDetails['features'] {
  return pro.PRO_FEATURES.map((id) => ({
    id,
    ...pro.PRO_FEATURE_WORDS[id],
    unlocked: status.tier !== 'free' && status.features.includes(id),
  }));
}

/** What the free build needs to claim a seat. */
export interface FreeHost {
  settings: SettingsStore;
  secrets?: SecretStore;
  licenseUrl?: string;
  deviceLabel?: string;
  fetch?: typeof fetch;
  /** The licence clock (license/clock.ts): skew-tolerant, trusts nvx.sh's time. */
  now?: () => number;
  /** nvx.sh's Date header from each reply, for the licence clock. */
  observeDate?: (date: string | null) => void;
  /** This computer's licence key (LD1). Absent only in tests that predate it: nothing is signed then. */
  device?: DeviceKey;
  /** Unix milliseconds for a proof's timestamp and the clock check: this computer's own clock, never the licence clock. */
  proofNow?: () => number;
}

/** The licence server's refusal, in its v2 ({error:{code,...}}) or v1 ({error:"code"}) shape. */
interface ServerError {
  error?: string | { code?: string; title?: string; hint?: string; context?: Record<string, unknown> };
  reason?: string;
  title?: string;
  hint?: string;
  devices?: { label: string; last_seen?: string }[];
  max_devices?: number;
}

type Reply =
  | { kind: 'ok'; token: string; body: { updates?: unknown } }
  | { kind: 'error'; status: number; body: ServerError; date: string | null }
  | { kind: 'offline' };

function fail(code: string, title: string, hint: string, status = 422, context?: Record<string, unknown>) {
  return new AncileError({
    code,
    title,
    hint,
    status,
    errorClass: status === 429 || status === 503 ? 'transient' : 'permanent',
    ...(context && { context }),
  });
}

/** A refusal from /activate, as the same errors the Pro build gives (the Cockpit handles both alike). */
export function refusal(
  status: number,
  b: ServerError,
  clock: { date: string | null; nowMs: number } = { date: null, nowMs: Date.now() },
): AncileError {
  const nested = typeof b.error === 'object' && b.error ? b.error : null;
  const why = (nested ? nested.code : typeof b.error === 'string' ? b.error : (b.reason ?? ''))?.replace(
    /^license\./,
    '',
  );
  const ctx = { ...(nested?.context ?? {}) } as { devices?: unknown; max_devices?: unknown };
  if (status === 409 && why === 'seat_taken')
    return fail(
      'license.seat_taken',
      'This key is already on as many computers as it allows',
      'Choose "Move it here" to use it on this computer instead. The one used least recently goes back to the free edition.',
      409,
      { devices: b.devices ?? ctx.devices ?? [], max_devices: b.max_devices ?? ctx.max_devices ?? 3 },
    );
  if (status === 409 && why === 'transfer_limit')
    return fail(
      'license.transfer_limit',
      'This key has moved too many times recently',
      'Wait a few days, or ask nvx.sh support to move it for you.',
      409,
    );
  if (status === 401 && why === 'bad_proof') return badProof(clock.date, clock.nowMs);
  if (status === 400 && why === 'bad_device')
    return fail(
      'license.bad_device',
      'This computer’s licence key was not accepted',
      'Turn Pro on again here with your licence key. If it keeps happening, contact NVX support (support@nvx.sh).',
      400,
    );
  if (status === 404 || why === 'not_found')
    return fail(
      'license.not_found',
      'There is no licence with that key',
      'Copy the key again from your NVX purchase email. Lost it? Get it again at ancile.nvx.sh/recover.',
      404,
    );
  if (status === 410 && why === 'paused')
    return fail(
      'license.paused',
      'This licence is paused',
      'Contact NVX support (support@nvx.sh) to resume it.',
      410,
    );
  if (status === 410 && why === 'expired')
    return fail(
      'license.expired',
      'This licence has ended',
      'Renew it from the link in your NVX receipt email, then try again.',
      410,
    );
  if (status === 410 && why === 'released')
    return fail(
      'license.released',
      'This computer was released from the licence',
      'Turn Pro on again with your key to take a seat here.',
      410,
    );
  if (status === 410)
    return fail(
      'license.revoked',
      'This licence was revoked',
      'Contact nvx.sh support if you think this is a mistake.',
      410,
    );
  if (status === 429)
    return fail('license.rate_limited', 'Too many tries just now', 'Wait a minute, then try again.', 429);
  return fail(
    'license.rejected',
    nested?.title ?? b.title ?? 'That key was not accepted',
    nested?.hint ??
      b.hint ??
      'Check the key (NVX-XXXX-XXXX-XXXX) in your NVX purchase email. Lost it? Get it again at ancile.nvx.sh/recover.',
  );
}

/** nvx.sh refused the proof. If the two clocks are over 120 s apart that is the likely reason, and the hint says so. */
export function badProof(date: string | null, nowMs: number): AncileError {
  const off = clockOffsetS(date, nowMs);
  if (off !== null && Math.abs(off) > PROOF_WINDOW_S)
    return fail(
      'license.bad_proof',
      'This computer’s clock is out',
      `The clock here is ${describeOffset(off)} ${off > 0 ? 'behind' : 'ahead of'} nvx.sh. Set the date and time to update automatically, then try again.`,
      401,
      { clock_off_s: off },
    );
  return fail(
    'license.bad_proof',
    'nvx.sh did not accept this computer’s proof',
    'This licence is tied to another key. Turn Pro on again on this computer with your licence key to take it over.',
    401,
  );
}

/** A token's expiry, read without checking it (for what the screen says, never to unlock anything). */
function expiryOf(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

const OTHER_COMPUTER =
  'This licence is tied to another computer’s key. Enter your licence key below to use it on this computer.';

export function freeModule(host: FreeHost): { build: 'free'; license: ProLicense } {
  const { settings, secrets } = host;
  const doFetch = host.fetch ?? fetch;
  let deviceId = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  /** What the last refresh said about this computer's clock, in words; cleared by the next good answer. */
  let clockProblem: string | null = null;
  const proofNow = () => (host.proofNow ?? Date.now)();

  /** `proves`: the token (or, on activate, the key) as sent, which the proof is signed over. */
  const call = async (path: string, payload: unknown, proves?: string): Promise<Reply> => {
    if (!host.licenseUrl) return { kind: 'offline' };
    let res: Response;
    try {
      res = await doFetch(`${host.licenseUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-nvx-product': 'ancile',
          ...(host.device &&
            proves !== undefined && {
              'x-nvx-device-proof': host.device.proof({
                method: 'POST',
                path: proofPath(host.licenseUrl, path),
                deviceId,
                token: proves,
                nowMs: proofNow(),
              }),
            }),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { kind: 'offline' };
    }
    // A captive portal or a proxy's error page is not an answer from nvx.sh.
    if (!(res.headers.get('content-type') ?? '').includes('application/json')) return { kind: 'offline' };
    const date = res.headers.get('date');
    host.observeDate?.(date);
    const b = (await res.json().catch(() => null)) as (ServerError & { token?: string }) | null;
    if (!b || typeof b !== 'object') return { kind: 'offline' };
    if (res.ok && typeof b.token === 'string')
      return { kind: 'ok', token: b.token, body: b as { updates?: unknown } };
    if (res.status >= 500) return { kind: 'offline' };
    return { kind: 'error', status: res.status, body: b, date };
  };

  /** Is the token one this computer holds the key for (the offline `dkh` check)? */
  const heldHere = (token: string | undefined) => !token || !host.device || host.device.holdsFor(token);
  const codeOf = (b: ServerError) =>
    (typeof b.error === 'object' && b.error ? b.error.code : typeof b.error === 'string' ? b.error : b.reason)
      ?.toString()
      .replace(/^license\./, '');

  const details = async (): Promise<license.LicenseDetails> => {
    const token = (await settings.get<string>(TOKEN_KEY)) ?? null;
    const key = secrets ? await secrets.get(KEY_SECRET) : null;
    const suspended = await settings.get<string>(SUSPENDED_KEY);
    // This build cannot verify a Pro token, but it can tell the screen that the
    // one held has run out (Pro ended, so no Pro update is coming).
    const exp = token ? expiryOf(token) : null;
    const now = (host.now ?? Date.now)();
    const lapse: license.LicenseLapse | null =
      suspended === 'paused'
        ? 'paused'
        : suspended || (exp !== null && exp + SKEW_S * 1000 < now)
          ? 'expired'
          : null;
    return {
      status: { ...FREE, lapse },
      build: 'free',
      device_id: deviceId,
      key_held: !!(token || key),
      checked_at: (await settings.get<string>(CHECKED_KEY)) ?? null,
      problem: token && !heldHere(token) ? OTHER_COMPUTER : clockProblem,
      device: !heldHere(token ?? undefined)
        ? 'other_computer'
        : (await settings.get<string>(KEY_LOST_KEY))
          ? 'key_lost'
          : 'ok',
      // No team here: the one person this install belongs to.
      seat: true,
      features: featureList(FREE),
    };
  };

  /**
   * Ask nvx.sh whether Pro updates are still on for the token held. Records the answer (the new token, when it
   * sends one, and `updates`); a missing field keeps what was there. Never throws: offline is no answer.
   */
  const refreshOnce = async (): Promise<void> => {
    const token = await settings.get<string>(TOKEN_KEY);
    if (!token || !host.licenseUrl) return;
    // Made for another key (copied here, or the key store was wiped): nvx.sh would refuse the proof.
    if (!heldHere(token)) return;
    const r = await call(
      '/refresh',
      { token, device: { id: deviceId, ...(host.device && { pubkey: host.device.publicKey }) } },
      token,
    );
    // 429 (too many) and 503 (unavailable) read as offline: try again at the next ask, never in a loop.
    if (r.kind === 'offline') return;
    const keep = async (b: { updates?: unknown }) => {
      if (isUpdatesAnswer(b.updates)) await settings.set(UPDATES_KEY, b.updates);
    };
    if (r.kind === 'ok') {
      if (r.token !== token) {
        await settings.set(TOKEN_KEY, r.token);
        await settings.set(LAST_TOKEN_KEY, r.token);
      }
      await keep(r.body);
      await settings.set(CHECKED_KEY, new Date().toISOString());
      await settings.set(KEY_LOST_KEY, null);
      clockProblem = null;
      return;
    }
    if (r.status === 401 && codeOf(r.body) === 'bad_proof') {
      const err = badProof(r.date, proofNow());
      // A clock that is out is not a lost key: say so, and leave the key alone.
      if (err.context && 'clock_off_s' in err.context) clockProblem = `${err.title}. ${err.hint}`;
      else await settings.set(KEY_LOST_KEY, '1');
    }
    // 401, 404, 410: Pro is not on for this token. The token is kept (nvx.sh measures Pro's end from it).
    if ([401, 404, 410].includes(r.status)) await keep(r.body as { updates?: unknown });
  };

  return {
    build: 'free',
    license: {
      async start() {
        deviceId = (await settings.get<string>(DEVICE_KEY)) ?? '';
        if (!deviceId) {
          deviceId = randomUUID();
          await settings.set(DEVICE_KEY, deviceId);
        }
        // A token held is asked about once a day, and now if it has been longer. Never waited for.
        if (host.licenseUrl && !timer) {
          const last = Date.parse((await settings.get<string>(CHECKED_KEY)) ?? '');
          if (!Number.isFinite(last) || Date.now() - last > DAY_MS) void refreshOnce().catch(() => undefined);
          timer = setInterval(() => void refreshOnce().catch(() => undefined), DAY_MS);
          timer.unref?.();
        }
      },
      stop() {
        if (timer) clearInterval(timer);
        timer = null;
      },
      status: () => FREE,
      details,
      async activate(input: string, opts: { transfer?: boolean } = {}, owner?: OwnerAction) {
        requireOwnerAction(owner, 'A licence can only be turned on by you.');
        const key = input.trim().toUpperCase();
        if (!CLAIM_KEY.test(key))
          throw fail(
            'license.invalid',
            'Enter your licence key here',
            'Copy the key (NVX-XXXX-XXXX-XXXX) from your NVX purchase email. Pro then arrives as an update.',
          );
        const r = await call(
          '/activate',
          {
            key,
            device: {
              id: deviceId,
              label: host.deviceLabel ?? 'This computer',
              ...(host.device && { pubkey: host.device.publicKey }),
            },
            ...(opts.transfer && { transfer: true }),
          },
          key,
        );
        if (r.kind === 'offline')
          throw fail(
            'license.unreachable',
            'nvx.sh could not be reached',
            'Check your internet connection and try again.',
            503,
          );
        if (r.kind === 'error') throw refusal(r.status, r.body, { date: r.date, nowMs: proofNow() });
        await settings.set(TOKEN_KEY, r.token);
        await settings.set(LAST_TOKEN_KEY, r.token);
        // A new key: whatever was said about the old one no longer holds.
        await settings.set(UPDATES_KEY, isUpdatesAnswer(r.body.updates) ? r.body.updates : null);
        await settings.set(SUSPENDED_KEY, null);
        await settings.set(KEY_LOST_KEY, null);
        clockProblem = null;
        await settings.set(CHECKED_KEY, new Date().toISOString());
        if (secrets) await secrets.set(KEY_SECRET, key);
        return details();
      },
      async refresh() {
        await refreshOnce().catch(() => undefined);
        return details();
      },
      async deactivate(owner?: OwnerAction) {
        requireOwnerAction(owner, 'A licence can only be turned off by you.');
        const token = await settings.get<string>(TOKEN_KEY);
        if (token) await call('/deactivate', { token, device: { id: deviceId } }).catch(() => undefined);
        await settings.set(TOKEN_KEY, null);
        await settings.set(LAST_TOKEN_KEY, null);
        await settings.set(SUSPENDED_KEY, null);
        await settings.set(UPDATES_KEY, null);
        await settings.set(KEY_LOST_KEY, null);
        clockProblem = null;
        if (secrets) await secrets.delete(KEY_SECRET);
        return details();
      },
    },
  };
}
