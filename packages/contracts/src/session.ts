/**
 * ------------------------------------------------------------------
 *  Title    |  Local session: who may call /api/v1
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Core listens on localhost, so any process on the machine
 *           |  can reach it. Every /api/v1 route therefore needs proof
 *           |  that the caller is the owner: the install key, or a
 *           |  browser session paired with it.
 *  How      |  The key is made the first time Core starts and kept in
 *           |  Core's data folder as local-api.key (mode 0600). A
 *           |  script sends it as `Authorization: Bearer <key>`. A
 *           |  browser is paired once: `pnpm pair` asks Core for a
 *           |  one-time code, and GET /api/v1/session/pair?code=…
 *           |  turns it into a PENDING pairing, not a session. It
 *           |  becomes a session, and the browser gets an HttpOnly,
 *           |  SameSite=Strict cookie holding a random token (Core
 *           |  keeps only its hash), once someone confirms it in a
 *           |  browser that is already paired, or, while nothing is
 *           |  paired, in the terminal that started NVX Ancile. The
 *           |  desktop app pairs its own window with a secret its
 *           |  launcher hands Core over a pipe. The key itself never
 *           |  goes into an address, and no session is made from it.
 *           |  The session cookie has no Domain, and it is only ever set
 *           |  on the Cockpit's own host name (cockpit-host.ts), never
 *           |  on `localhost` or `127.0.0.1`, which every other app on
 *           |  this computer shares.
 *  Note     |  Approvals, grants, permissions, scopes, the privacy
 *           |  policy and the other routes that decide what an agent
 *           |  may do need the browser session: a script that has the
 *           |  key can read and work, but cannot answer for the owner.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The file in Core's data folder that holds the install key. */
export const LOCAL_KEY_FILE = 'local-api.key';

/** The file in Core's data folder that lists the paired browsers: a hash of each one's token, never the token. */
export const PAIRED_BROWSERS_FILE = 'paired-browsers.json';

/** No credentials, or ones Core does not accept (401). The Cockpit shows "Connect this browser". */
export const LOCAL_KEY_REQUIRED = 'auth.local_key_required';

/**
 * A cookie made the old way (from the install key) was sent (401). Earlier versions made the session cookie from
 * the key, so a program that read the key could make one too; they are no longer accepted, and every browser
 * connects once more. The Cockpit shows "Connect this browser" with a friendlier first line.
 */
export const SESSION_REPLACED = 'auth.session_replaced';

/** Confirming a pairing from the terminal is only for an install nobody has paired yet (403). */
export const PAIRING_IN_BROWSER = 'auth.pairing_in_browser';

/** A route that only the paired browser may use was reached with a bare key (403). */
export const BROWSER_SESSION_REQUIRED = 'auth.browser_session_required';

/** Where a pairing code is redeemed (no credentials needed; the code is the credential). */
export const PAIR_PATH = '/api/v1/session/pair';

/** How long a pairing code lives, in seconds. */
export const PAIR_CODE_TTL_S = 60;

/** How long a pairing waits for someone to confirm it, in seconds. */
export const PAIR_PENDING_TTL_S = 120;

/**
 * Core answers a browser on a name that is not on the allow-list with this (421): a page that made a name of its
 * own point at this computer (DNS rebinding), or a client that was given an address Core does not answer on.
 */
export const HOST_NOT_ALLOWED = 'host.not_allowed';

/**
 * A browser used `localhost` or `127.0.0.1` for something only the Cockpit's own address can do (421). Those names
 * are shared with every other app on this computer, so a browser session never lives there.
 */
export const HOST_USE_COCKPIT_ADDRESS = 'host.use_cockpit_address';

/**
 * The name of the session cookie for a Core on this port. It carries the port so the everyday and test profiles,
 * which run side by side, never overwrite each other's. Over https it takes the `__Host-` prefix, which makes a
 * browser refuse it unless it is Secure, has Path=/ and has no Domain: the strongest scope a cookie can ask for.
 * Over plain http (the local app) the prefix is not allowed, and the cookie is host-only all the same.
 */
export const sessionCookieName = (port: number, secure = false) =>
  `${secure ? '__Host-' : ''}ancile_session_${port}`;

/** The cookie a browser holds while its pairing waits to be confirmed: it proves which request is its own, and is no session. */
export const pendingCookieName = (port: number, secure = false) =>
  `${secure ? '__Host-' : ''}ancile_pending_${port}`;

/**
 * The id of the notice Core raises when a browser asks to be paired starts with this, then the request's id. A window
 * that is already paired reads the prefix to ask for the waiting requests at once, instead of on a timer.
 */
export const PAIR_ASK_NOTICE_PREFIX = 'ntf_pair_ask_';

/** POST /api/v1/session/pair-codes (bearer key only): a code good for one pairing. */
export const PairCode = z.object({
  /** Single use; redeem at PAIR_PATH?code=… */
  code: z.string().min(32),
  expires_in_s: z.number().int().positive(),
});
export type PairCode = z.infer<typeof PairCode>;

/** A pairing waiting for someone to confirm it, as a paired browser (or the terminal) sees it. */
export const PairingRequest = z.object({
  id: z.string(),
  /** Four digits the new browser shows too, so the person can tell this is the request they started. */
  match_code: z.string(),
  /** The browser that asked, in words: "Chrome on Windows". */
  browser: z.string(),
  /** What asked for the code with the install key, as it named itself ("node", "curl/8"). Null: it said nothing. */
  asked_by: z.string().nullable(),
  /** The address the new browser used to reach NVX Ancile. */
  address: z.string(),
  asked_at: z.string(),
  expires_in_s: z.number().int(),
});
export type PairingRequest = z.infer<typeof PairingRequest>;

/** GET /api/v1/session/pair/status: where the browser's own request stands. */
export const PairStatus = z.object({
  status: z.enum(['waiting', 'approved', 'declined', 'expired']),
  match_code: z.string().nullable(),
  expires_in_s: z.number().int(),
  /** Where to go once approved (a path on this site). */
  next: z.string(),
});
export type PairStatus = z.infer<typeof PairStatus>;

/** One paired browser, for Settings, This computer, Paired browsers. */
export const PairedBrowser = z.object({
  id: z.string(),
  /** "Chrome on Windows", "NVX Ancile desktop". */
  name: z.string(),
  how: z.enum(['confirmed', 'terminal', 'desktop', 'test']),
  paired_at: z.string(),
  last_seen_at: z.string(),
  /** The browser asking: removing it signs it out. */
  current: z.boolean(),
});
export type PairedBrowser = z.infer<typeof PairedBrowser>;
