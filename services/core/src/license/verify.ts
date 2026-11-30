/**
 * ------------------------------------------------------------------
 *  Title    |  Licence verification
 *  Ref      |  DESIGN.md §9, packages/contracts/src/license.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The NVX family token, checked offline: is it signed by
 *           |  a key this build trusts, for this computer, and still
 *           |  in date? Public by design, like the rest of the family:
 *           |  knowing how a token is checked does not help forge one.
 *  How      |  header.payload.signature, base64url, unpadded. The
 *           |  header must be {alg:"EdDSA", kid} with kid equal to the
 *           |  payload's and present in the key map; Ed25519 over the
 *           |  ASCII bytes of "header.payload". Ten minutes of clock
 *           |  skew either way (ROADMAP.md track G); "now" comes from
 *           |  the licence clock (license/clock.ts), which trusts
 *           |  nvx.sh's time over a clock that is clearly wrong.
 *           |  Unknown features are dropped (closed enum).
 *  Note     |  A free build ignores every token (build_free). The
 *           |  public key k1 is built in (OFFICIAL_LICENSE_KEYS);
 *           |  NVX_LICENSE_KEYS at build time replaces it (tests and
 *           |  key rotation). No private key is in the repository.
 * ------------------------------------------------------------------
 */

import { createPublicKey, verify as edVerify, type KeyObject } from 'node:crypto';
import { license, VERDICTS_TYP } from '@nvx/contracts';

type Status = license.LicenseStatus;
type Failure = license.TokenFailure;

/** Clock skew allowed either way, in seconds (the same ten minutes as license/clock.ts). */
export const SKEW_S = 600;
/** A token this close to expiry, not yet renewed, is flagged so the screen can say so. */
export const RENEWAL_DUE_S = 3 * 24 * 3600;

export const FREE: Status = {
  tier: 'free',
  features: [],
  verified: false,
  offline_grace: false,
  expires_at: null,
  lapse: null,
};

/** kid → raw Ed25519 public key, base64url (32 bytes). */
export type KeyMap = Record<string, string>;

/** The product name in a v2 token. */
export const PRODUCT = 'ancile';

/**
 * The public halves of the keys ancile.nvx.sh signs licences with. Public by
 * design: they can only check a signature, never make one. NVX_LICENSE_KEYS
 * replaces this map (tests and key rotation); a build with neither unlocks
 * nothing.
 */
export const OFFICIAL_LICENSE_KEYS: KeyMap = {
  k1: 'p-8EqeaC6qOZALrq3ajQg8NnGra9NLboMzEboeGgU_M',
};

const keyCache = new Map<string, KeyObject>();
function publicKey(raw: string): KeyObject {
  let k = keyCache.get(raw);
  if (!k) {
    k = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw }, format: 'jwk' });
    keyCache.set(raw, k);
  }
  return k;
}

/**
 * NVX_LICENSE_KEYS as given at build time: JSON (`{"k1":"<base64url>"}`)
 * or `k1:<base64url>,k2:<base64url>`. Anything unreadable is no keys.
 */
export function parseKeyMap(raw: string | undefined): KeyMap {
  if (!raw?.trim()) return {};
  const out: KeyMap = {};
  try {
    const j = JSON.parse(raw) as unknown;
    if (j && typeof j === 'object')
      for (const [kid, v] of Object.entries(j)) if (typeof v === 'string') out[kid] = v.trim();
    return out;
  } catch {
    for (const pair of raw.split(',')) {
      const [kid, v] = pair.split(':').map((s) => s.trim());
      if (kid && v) out[kid] = v;
    }
    return out;
  }
}

const json = (b64: string): unknown => {
  try {
    return JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

export interface Verified {
  status: Status;
  failure?: Failure;
  claims?: license.TokenClaims;
}

/** A compact JWS whose Ed25519 signature checks out with a key in the map: its header and its payload. */
export type JwsCheck =
  | { ok: true; header: { alg: 'EdDSA'; kid: string; typ?: unknown }; payload: unknown }
  | { ok: false; failure: 'bad_token' | 'unknown_kid' };

/**
 * header.payload.signature, base64url, unpadded; header {alg:"EdDSA", kid} with kid in `keys`; Ed25519 over
 * the ASCII bytes of "header.payload". The one Ed25519 check: licences (below) and PV2a's verdict list
 * (fabric/verdicts.ts) both use it, each with its own key map, so a key of one never signs the other.
 */
export function verifyEdDsaJws(token: string, keys: KeyMap): JwsCheck {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts.some((p) => !p || !/^[A-Za-z0-9_-]+$/.test(p)))
    return { ok: false, failure: 'bad_token' };
  const [h, p, sig] = parts as [string, string, string];
  const rawHeader = json(h);
  const header = license.TokenHeader.safeParse(rawHeader);
  if (!header.success) return { ok: false, failure: 'bad_token' };
  const raw = Object.hasOwn(keys, header.data.kid) ? keys[header.data.kid] : undefined;
  if (!raw) return { ok: false, failure: 'unknown_kid' };
  let ok = false;
  try {
    ok = edVerify(null, Buffer.from(`${h}.${p}`, 'ascii'), publicKey(raw), Buffer.from(sig, 'base64url'));
  } catch {
    ok = false;
  }
  if (!ok) return { ok: false, failure: 'bad_token' };
  const typ = (rawHeader as { typ?: unknown }).typ;
  return { ok: true, header: { ...header.data, ...(typ !== undefined && { typ }) }, payload: json(p) };
}

export function verifyToken(
  token: string,
  opts: { keys: KeyMap; build: 'free' | 'pro'; deviceId: string; now?: number },
): Verified {
  if (opts.build === 'free') return { status: FREE, failure: 'build_free' };
  const jws = verifyEdDsaJws(token, opts.keys);
  if (!jws.ok) return { status: FREE, failure: jws.failure };
  // PV2a: a verdict list (fabric/verdicts.ts) is never a licence, whichever key signed it.
  if (jws.header.typ === VERDICTS_TYP) return { status: FREE, failure: 'bad_token' };

  const parsed = license.TokenClaims.safeParse(jws.payload);
  if (!parsed.success || parsed.data.kid !== jws.header.kid) return { status: FREE, failure: 'bad_token' };
  const claims = parsed.data;
  // NVX licensing v2: every product has its own key, and the token names it.
  if (claims.product !== undefined && claims.product !== PRODUCT)
    return { status: FREE, failure: 'wrong_product', claims };
  if (claims.dev !== opts.deviceId) return { status: FREE, failure: 'wrong_device', claims };

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (claims.iat > now + SKEW_S) return { status: FREE, failure: 'bad_token', claims };
  const expiresAt = new Date(claims.exp * 1000).toISOString();
  if (claims.exp + SKEW_S < now)
    return { status: { ...FREE, expires_at: expiresAt, lapse: 'expired' }, failure: 'expired', claims };

  const known = new Set<string>(license.PRO_FEATURES);
  const features =
    claims.feat === '*'
      ? [...license.PRO_FEATURES]
      : claims.feat.filter((f): f is license.ProFeature => known.has(f));
  return {
    claims,
    status: {
      tier: claims.tier,
      features,
      verified: true,
      offline_grace: false,
      expires_at: expiresAt,
      lapse: claims.exp - now < RENEWAL_DUE_S ? 'renewal_due' : null,
    },
  };
}

export function hasFeature(status: Status, feature: license.ProFeature): boolean {
  return status.tier !== 'free' && status.features.includes(feature);
}
