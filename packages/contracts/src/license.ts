/**
 * Editions (DESIGN.md §9): the NVX family licence. Claim keys look like
 * NVX-XXXX-XXXX-XXXX; a key is exchanged once for a token, and the token
 * is checked offline on every start. A token is
 *   base64url(header) "." base64url(payload) "." base64url(signature)
 * unpadded, the header {alg:"EdDSA", kid}, the signature Ed25519 over the
 * ASCII bytes of `header.payload`. Public keys are a kid map built into
 * the app. Features are a closed enum (pro.ts): a token can never unlock
 * something this build does not know about.
 */
import { z } from 'zod';
import { ProFeature } from './pro';

export { PRO_FEATURES, ProFeature } from './pro';

/** Crockford base32 without I L O U. */
export const ClaimKey = z
  .string()
  .regex(/^NVX-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);

/** `max_access` is the family's tester grant: everything, and kept out of analytics. */
export const LicenseTier = z.enum(['free', 'pro', 'max_access']);
export type LicenseTier = z.infer<typeof LicenseTier>;

export const TokenHeader = z.object({ alg: z.literal('EdDSA'), kid: z.string().min(1).max(32) });
export type TokenHeader = z.infer<typeof TokenHeader>;

export const TokenClaims = z.object({
  /** 1, or 2 (NVX licensing v2: adds `product`). Both are accepted. */
  v: z.union([z.literal(1), z.literal(2)]),
  /** v2: the product this token is for. A token for another product is refused. */
  product: z.string().min(1).max(32).optional(),
  /** The licence row on the licence server. */
  id: z.string().min(1).max(64),
  tier: z.enum(['pro', 'max_access']),
  /** Features this licence unlocks, or "*" for all of them. Unknown names are dropped. */
  feat: z.union([z.literal('*'), z.array(z.string())]),
  iat: z.number().int(),
  exp: z.number().int(),
  kid: z.string(),
  /** The device the token is bound to. */
  dev: z.string().min(1).max(64),
  note: z.string().max(200).optional(),
  /**
   * How many people in one team workspace may use Pro's features, the
   * workspace's owner included (the Pro licence server spec, "Member
   * seats"). Absent, or not a whole number from 1: the owner alone. A bad
   * value never costs the licence itself.
   */
  member_seats: z.number().int().min(1).max(100_000).optional().catch(undefined),
});
export type TokenClaims = z.infer<typeof TokenClaims>;

/** Why a token did not unlock anything. `build_free`: a free build ignores every token. */
export const TokenFailure = z.enum([
  'bad_token',
  'expired',
  'wrong_device',
  'wrong_product',
  'unknown_kid',
  'build_free',
]);
export type TokenFailure = z.infer<typeof TokenFailure>;

/**
 * What needs your attention, if anything:
 * - `paused` or `expired`: the server suspended Pro; the key is kept
 * - `offline`: nvx.sh could not be reached; Pro works until the token expires
 * - `renewal_due`: the token expires within three days and has not been renewed
 */
export const LicenseLapse = z.enum(['paused', 'expired', 'offline', 'renewal_due']);
export type LicenseLapse = z.infer<typeof LicenseLapse>;

export const LicenseStatus = z.object({
  tier: LicenseTier,
  features: z.array(ProFeature),
  verified: z.boolean(),
  /** True when the licence server was unreachable and the held token is in use. */
  offline_grace: z.boolean(),
  expires_at: z.string().nullable(),
  lapse: LicenseLapse.nullable(),
});
export type LicenseStatus = z.infer<typeof LicenseStatus>;

/** Admin → Licence. */
export const LicenseDetails = z.object({
  status: LicenseStatus,
  /** Which build this is: a free build has no Pro code in it at all. */
  build: z.enum(['free', 'pro']),
  device_id: z.string(),
  /** A key is held (a suspended licence keeps its key). */
  key_held: z.boolean(),
  checked_at: z.string().nullable(),
  problem: z.string().nullable(),
  /**
   * Is this licence bound to this computer's key (LD1)? `other_computer`: the token was made for another
   * key (copied here, or the key store was wiped). `key_lost`: nvx.sh refused this computer's proof.
   * Either way the person turns the licence on again here with the key. Absent (an older Core): `ok`.
   */
  device: z.enum(['ok', 'other_computer', 'key_lost']).optional(),
  /**
   * The person asking has a Pro seat. False only in a team workspace, for
   * someone the owner has not given one (or nobody signed in): Pro is on
   * here, but `features[].unlocked` is false for them, Teams aside.
   * Absent (an older Core): yes.
   */
  seat: z.boolean().optional(),
  /** What this person may use now (their seat taken into account). */
  features: z.array(z.object({ id: ProFeature, title: z.string(), body: z.string(), unlocked: z.boolean() })),
});
export type LicenseDetails = z.infer<typeof LicenseDetails>;

/**
 * An update the desktop host found and offers in its tray menu (NVX
 * licensing and updates v2 §7). Pro arrives and leaves only by update:
 * - `pro`: a free install crossing to Pro (a key was turned on here)
 * - `downgrade`: a Pro install whose licence ended 90 or more days ago, or
 *   was revoked, going back to the free edition; the data stays
 * - `update`: a newer build of the same edition
 */
export const UpdateOfferKind = z.enum(['update', 'pro', 'downgrade']);
export type UpdateOfferKind = z.infer<typeof UpdateOfferKind>;

/** What the host tells Core: POST /internal/v1/desktop/update-offer. */
export const UpdateOfferReport = z
  .object({
    version: z.string().min(1).max(64),
    edition: z.enum(['free', 'pro']),
    downgrade: z.boolean().default(false),
    /** Older than the running build: installing it would leave a newer database behind. */
    older: z.boolean().default(false),
    /** Release notes, plain text, when the release carries them. */
    notes: z.string().max(8000).nullable().optional(),
    /** Download size in bytes, when the server says. */
    size_bytes: z.number().int().nonnegative().nullable().optional(),
    /** Where it stands in the shell: found, downloading, downloaded, waiting for runs, installing, or failed. */
    state: z.enum(['available', 'downloading', 'ready', 'waiting', 'installing', 'failed']).optional(),
    /** Download progress, 0 to 1. */
    progress: z.number().min(0).max(1).nullable().optional(),
    /** When the person chose to install: at once, when they quit, or tonight. */
    when: z.enum(['none', 'quit', 'tonight']).optional(),
    /** Tonight's time, ISO. */
    scheduled_for: z.string().nullable().optional(),
    /** Why it failed, in words. */
    error: z.string().max(400).nullable().optional(),
    /** The version this one replaced, when there is one to go back to (Pro). */
    previous_version: z.string().max(64).nullable().optional(),
  })
  .strict();
export type UpdateOfferReport = z.infer<typeof UpdateOfferReport>;

/** GET /api/v1/system/update-offer: the update waiting in the tray menu, if any. */
export const UpdateOffer = z.object({
  offer: z
    .object({
      version: z.string(),
      edition: z.enum(['free', 'pro']),
      kind: UpdateOfferKind,
      /** An older build (a rollback): the tray warns before installing it. */
      older: z.boolean().default(false),
      found_at: z.string(),
      notes: z.string().nullable().default(null),
      size_bytes: z.number().int().nullable().default(null),
      state: z
        .enum(['available', 'downloading', 'ready', 'waiting', 'installing', 'failed'])
        .default('available'),
      progress: z.number().nullable().default(null),
      when: z.enum(['none', 'quit', 'tonight']).default('none'),
      scheduled_for: z.string().nullable().default(null),
      error: z.string().nullable().default(null),
      previous_version: z.string().nullable().default(null),
    })
    .nullable(),
});
export type UpdateOffer = z.infer<typeof UpdateOffer>;
