/**
 * ------------------------------------------------------------------
 *  Title    |  This computer's licence key and its proof
 *  Ref      |  LD1 (spec LD1) · NVX licensing and updates v2 §4.1 · DESIGN.md §9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A licence seat is bound to an Ed25519 key made on this
 *           |  computer. Core holds it and signs; nothing else signs.
 *           |  The private half never leaves the store it is kept in.
 *  How      |  DeviceKey.load(backend) reads the key from the token
 *           |  backend (server mode: the encrypted secret store; the
 *           |  desktop app: handed over by the shell from the OS
 *           |  keychain, and queued back for it when Core makes one) or
 *           |  makes one on the first start that has none.
 *           |  proof() builds `X-NVX-Device-Proof: v1.<ts>.<sig>`: the
 *           |  six lines (nvx-device-proof/v1, METHOD, path, device id,
 *           |  ts, sha256 hex of the token or key as sent) joined with
 *           |  a line feed, signed, base64url without padding.
 *           |  holdsFor(token) is the offline `dkh` check: does this
 *           |  computer hold the key the token was made for.
 *  Note     |  Shared GPL code, used by whichever build runs (Free or
 *           |  Pro). Never under pro/. The private key is a #private
 *           |  field: it has no getter, it is not in toJSON or in
 *           |  util.inspect, and nothing here logs. Only publicKey,
 *           |  hash and signatures leave this class.
 * ------------------------------------------------------------------
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';
import { inspect } from 'node:util';
import { DEVICE_KEY_NAME, type TokenBackend } from './tokens';

/** nvx.sh accepts a proof within this many seconds of its own clock. */
export const PROOF_WINDOW_S = 120;
/** The first Ancile build that signs. Older builds cannot, and would lose the licence (shell updates.rs). */
export const FIRST_SIGNING_VERSION = '0.2.0';

/** PKCS#8 prefix of an Ed25519 private key; the 32-byte seed follows. */
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export interface ProofInput {
  method: string;
  /** The path on the product host, no query: /api/license/refresh. */
  path: string;
  deviceId: string;
  /** The token as sent (on activate, the licence key string exactly as sent in the body). */
  token: string;
  /** Unix seconds, used as given (tests). Absent: a fresh one, see `nowMs`. */
  ts?: number;
  /**
   * Unix milliseconds on this computer's own clock (never the licence clock); Date.now when absent. The
   * timestamp is its second, pushed on by one if it would repeat the last: nvx.sh accepts each signature
   * once, and a signature is the same for the same lines, so two calls in one second must not collide.
   */
  nowMs?: number;
}

export class DeviceKey {
  readonly #priv: KeyObject;
  /** base64url, no padding, of the raw 32-byte public key: `device.pubkey`. */
  readonly publicKey: string;
  /** `dkh`: base64url(sha256(raw public key)). */
  readonly hash: string;
  #lastTs = 0;

  private constructor(seed: Buffer) {
    this.#priv = createPrivateKey({
      key: Buffer.concat([PKCS8_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    const raw = Buffer.from(String(createPublicKey(this.#priv).export({ format: 'jwk' }).x), 'base64url');
    this.publicKey = raw.toString('base64url');
    this.hash = createHash('sha256').update(raw).digest('base64url');
  }

  /** A key from a 32-byte seed (tests use a fixed one; Core uses load()). */
  static fromSeed(seed: Buffer): DeviceKey {
    if (seed.length !== 32) throw new Error('A device key seed is 32 bytes');
    return new DeviceKey(seed);
  }

  /**
   * This computer's key: read from the backend, or made and kept on the first start that has none. A stored
   * value that is not a key is replaced, as a wiped store is: the next refresh will say so (bad_proof).
   */
  static async load(backend: TokenBackend): Promise<{ key: DeviceKey; made: boolean }> {
    const held = await backend.get(DEVICE_KEY_NAME);
    const seed = held ? Buffer.from(held, 'base64url') : null;
    if (seed && seed.length === 32) return { key: new DeviceKey(seed), made: false };
    const fresh = randomBytes(32);
    await backend.set(DEVICE_KEY_NAME, fresh.toString('base64url'));
    return { key: new DeviceKey(fresh), made: true };
  }

  /** The `X-NVX-Device-Proof` header value for one call. */
  proof(i: ProofInput): string {
    const ts = i.ts ?? Math.max(Math.floor((i.nowMs ?? Date.now()) / 1000), this.#lastTs + 1);
    this.#lastTs = Math.max(this.#lastTs, ts);
    const lines = [
      'nvx-device-proof/v1',
      i.method.toUpperCase(),
      i.path,
      i.deviceId,
      String(ts),
      createHash('sha256').update(i.token, 'utf8').digest('hex'),
    ];
    const sig = sign(null, Buffer.from(lines.join('\n'), 'utf8'), this.#priv);
    return `v1.${ts}.${sig.toString('base64url')}`;
  }

  /**
   * The offline `dkh` check: does this computer hold the key the token was made for? True when the token
   * carries no `dkh` (a seat with no key yet, or an older token). The token is read, not verified: this
   * decides what the screen says and whether to ask nvx.sh, never what is unlocked (the Pro module still
   * verifies the signature).
   */
  holdsFor(token: string): boolean {
    const dkh = dkhOf(token);
    return dkh === null || dkh === this.hash;
  }

  toJSON(): { public_key: string } {
    return { public_key: this.publicKey };
  }

  [inspect.custom](): string {
    return `DeviceKey(${this.publicKey})`;
  }
}

/** A token's `dkh` claim, read without checking the token. Null when there is none. */
export function dkhOf(token: string): string | null {
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      dkh?: unknown;
    };
    return typeof p.dkh === 'string' && p.dkh ? p.dkh : null;
  } catch {
    return null;
  }
}

/** The path of a licence-server call on the product host (no query): `{base}{path}` → `/api/license/refresh`. */
export function proofPath(base: string, path: string): string {
  return new URL(`${base.replace(/\/$/, '')}${path}`).pathname;
}

/** Seconds the licence server's clock is ahead (+) or behind (-) this computer's, from its `Date` header; null if unknown. */
export function clockOffsetS(date: string | null, nowMs: number = Date.now()): number | null {
  const t = date ? Date.parse(date) : Number.NaN;
  return Number.isFinite(t) ? Math.round((t - nowMs) / 1000) : null;
}

/** "about 3 minutes", "about 2 hours": plain words for how far off the clock is. */
export function describeOffset(seconds: number): string {
  const s = Math.abs(seconds);
  if (s < 90 * 60) return `about ${Math.max(2, Math.round(s / 60))} minutes`;
  if (s < 36 * 3600) return `about ${Math.round(s / 3600)} hours`;
  return `about ${Math.round(s / 86400)} days`;
}
