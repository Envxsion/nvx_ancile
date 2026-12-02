/**
 * ------------------------------------------------------------------
 *  Title    |  Request guard for the Cockpit API
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two questions before any /api/v1 route runs. Is the
 *           |  caller the owner (a script with the install key, or a
 *           |  browser paired with it)? And, for a browser, is the
 *           |  request really from the Cockpit and not another site
 *           |  driving it (cross-site request forgery)? Core listens
 *           |  on localhost, so any process and any page the browser
 *           |  opens can reach it; only the owner may act or read.
 *  How      |  In order:
 *           |    1. the pairing route is open (its one-time code is the
 *           |       credential); nothing else is
 *           |    2. Sec-Fetch-Site: cross-site is refused
 *           |    3. an Origin header, when there is one, must be one of
 *           |       the Cockpit's
 *           |    4. a request must carry the install key (Bearer) or
 *           |       the session cookie (localAuth.ts: a random token
 *           |       Core handed out and still holds, never one made from
 *           |       the key), else 401 auth.local_key_required; a
 *           |       cookie of the old, key-derived kind answers 401
 *           |       auth.session_replaced
 *           |    5. a change (not GET, HEAD or OPTIONS) made with the
 *           |       cookie alone must name the Cockpit in Origin: a
 *           |       request with no Origin passes only with the key
 *           |    6. approvals, grants, permissions, scopes, privacy and
 *           |       the other routes that decide what an agent may do
 *           |       need the cookie; the key alone is refused (403
 *           |       auth.browser_session_required), and so is a change
 *           |       with no Origin
 *           |    7. a body must be JSON (multipart for uploads), which a
 *           |       plain HTML form cannot send without a CORS preflight
 *           |    8. a request that proved the browser session (the cookie,
 *           |       and for a change an Origin) is given an OwnerAction
 *           |       (owner.ts): the capability a service needs to change
 *           |       permissions, privacy, safety limits or the licence
 *  Note     |  The check is on the request's own headers, never on the
 *           |  address it came from: another process on this machine
 *           |  comes from 127.0.0.1 too. Before any of this the host
 *           |  gate (hosts.ts) has refused a Host that is not Core's
 *           |  (DNS rebinding) and kept a browser off `localhost` and
 *           |  `127.0.0.1`, so a session only ever lives on the
 *           |  Cockpit's own name.
 * ------------------------------------------------------------------
 */

import { AncileError, BROWSER_SESSION_REQUIRED, LOCAL_KEY_REQUIRED, SESSION_REPLACED } from '@nvx/contracts';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../app';
import { accessFor, isMutating, type LocalAuth } from './localAuth';
import { mintOwnerAction } from './owner';

const BODY_TYPES = ['application/json', 'multipart/form-data'];

/**
 * Where the Cockpit runs: the dev server, Core itself in production, and the desktop app. `own` is the Cockpit's own
 * origins (`http://<label>.ancile.localhost:<port>`, hosts.ts), where a browser is actually paired; the loopback
 * ones stay for a script that names one in Origin.
 */
export function cockpitOrigins(publicUrl?: string, extra: string[] = [], own: string[] = []): string[] {
  const out = new Set([
    'http://localhost:7701',
    'http://127.0.0.1:7701',
    'http://localhost:7700',
    'http://127.0.0.1:7700',
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
  ]);
  if (publicUrl) {
    try {
      out.add(new URL(publicUrl).origin);
    } catch {
      /* the environment check already rejects a bad URL */
    }
  }
  for (const o of [...own, ...extra]) if (o.trim()) out.add(o.trim().replace(/\/+$/, ''));
  return [...out];
}

const crossOrigin = (detail: string) =>
  new AncileError({
    code: 'request.cross_origin',
    title: 'This request came from another site',
    detail,
    hint: 'Open NVX Ancile from its own address. If you serve the Cockpit elsewhere, add that origin to ANCILE_ALLOWED_ORIGINS.',
    status: 403,
    errorClass: 'permanent',
  });

export const keyRequired = (detail?: string) =>
  new AncileError({
    code: LOCAL_KEY_REQUIRED,
    title: 'This browser or tool is not connected to NVX Ancile',
    ...(detail && { detail }),
    hint: 'In a browser, run `pnpm pair` in the NVX Ancile folder, or open the desktop app. A script sends its install key as `Authorization: Bearer <key>` (the key is in local-api.key in the data folder).',
    status: 401,
    errorClass: 'permanent',
  });

/** The old kind of cookie (made from the install key) came in. Said gently: the owner's own browsers do this once. */
export const sessionReplaced = () =>
  new AncileError({
    code: SESSION_REPLACED,
    title: 'This browser needs to be connected again',
    detail: 'It was connected with an older kind of sign-in, which NVX Ancile no longer accepts.',
    hint: 'This is a one-time step. Run `pnpm pair` in the NVX Ancile folder, or open the desktop app, then confirm in a window that is already connected (or in the terminal, if none is).',
    status: 401,
    errorClass: 'permanent',
  });

export const sessionRequired = (detail: string) =>
  new AncileError({
    code: BROWSER_SESSION_REQUIRED,
    title: 'Only the paired browser can do that',
    detail,
    hint: 'Answer approvals and change permissions, scopes or privacy in the NVX Ancile app. A script with the install key can read and work, but cannot answer for you.',
    status: 403,
    errorClass: 'permanent',
  });

/**
 * The session rule for a route that knows it needs one only once it is matched (Pro's routes are
 * declared by feature, and their paths are not known here): the paired browser's cookie, and for a
 * change an Origin. Throws the same 403 the guard does.
 */
export function requireBrowserSession(c: Context<AppEnv>): void {
  const presented = c.get('presented');
  if (!presented?.cookie)
    throw sessionRequired('This route needs the browser session; the install key alone is not enough.');
  if (isMutating(c.req.method) && c.req.header('origin') === undefined)
    throw sessionRequired('A change to this needs the browser session and an Origin from the Cockpit.');
  c.set('owner', mintOwnerAction());
}

export interface GuardOptions {
  origins: string[];
  /** Required: a guard with no way to tell the owner from another process would be a guard in name only. */
  auth: LocalAuth;
}

export function requestGuard(opts: GuardOptions): MiddlewareHandler {
  const allowed = new Set(opts.origins);
  const { auth } = opts;
  return async (c, next) => {
    const access = accessFor(c.req.method, c.req.path, c.req.query());
    // The pairing route: a top-level navigation, so no Origin to check; the one-time code is the credential.
    if (access === 'open') return next();

    const mutating = isMutating(c.req.method);
    const origin = c.req.header('origin');
    if (c.req.header('sec-fetch-site') === 'cross-site') throw crossOrigin('Sec-Fetch-Site is cross-site.');
    if (origin !== undefined && !allowed.has(origin))
      throw crossOrigin(`Origin ${origin} is not the Cockpit.`);

    const presented = auth.inspect({
      authorization: c.req.header('authorization'),
      cookie: c.req.header('cookie'),
    });
    if (!presented.bearer && !presented.cookie) {
      if (presented.legacy) throw sessionReplaced();
      throw keyRequired(
        c.req.header('authorization')
          ? "The key sent in Authorization is not this install's key."
          : 'No key or browser session came with this request.',
      );
    }
    if (access === 'key' && !presented.bearer)
      throw keyRequired('This route takes the install key, not a browser session.');
    // A browser always says where a change comes from; a request that does not is a script, and a script needs the key.
    if (mutating && origin === undefined && !presented.bearer)
      throw crossOrigin('A change made with the browser session must name the Cockpit in Origin.');
    if (access === 'session') {
      if (!presented.cookie)
        throw sessionRequired('This route needs the browser session; the install key alone is not enough.');
      if (mutating && origin === undefined)
        throw sessionRequired('A change to this needs the browser session and an Origin from the Cockpit.');
    }

    if (mutating) {
      const length = c.req.header('content-length');
      const hasBody =
        (length !== undefined && length !== '0') || c.req.header('transfer-encoding') !== undefined;
      if (hasBody) {
        const type = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
        if (!BODY_TYPES.includes(type)) {
          throw new AncileError({
            code: 'request.unsupported_type',
            title: 'Ancile only accepts JSON here',
            detail: `The body was sent as ${type || 'no content type'}.`,
            hint: 'Send the body as application/json with a matching Content-Type header.',
            status: 415,
            errorClass: 'permanent',
          });
        }
      }
    }
    c.set('presented', presented);
    // SC3a: the one place an OwnerAction is made. The paired browser's cookie, and for a change an Origin
    // from the Cockpit; the install key alone never gets one. A service that changes permissions, privacy,
    // safety limits or the licence takes it as an argument (http/owner.ts).
    if (presented.cookie && (!mutating || origin !== undefined)) c.set('owner', mintOwnerAction());
    return next();
  };
}
