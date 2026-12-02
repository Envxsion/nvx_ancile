/**
 * Who calls /api/v1 in a test: the install key every test Core is built with, a script that
 * holds it, and a browser paired with it (http/localAuth.ts). A test that builds the app
 * must build it with a LocalAuth; there is no way to leave the guard out.
 *
 * The test browser is a real pairing: a session the test LocalAuth made with issueSession, whose
 * random token the browser's requests carry. Nothing here derives a cookie from the key.
 */
import { cockpitHostName } from '@nvx/contracts';
import { HostPolicy } from '../../src/http/hosts';
import { LocalAuth, type LocalAuthOptions } from '../../src/http/localAuth';

/** The install key every test Core is built with. */
export const LOCAL_KEY = 'K'.repeat(43);
/** The Cockpit's label in tests (16 characters, as made by http/cockpitHost.ts). */
export const TEST_LABEL = 'abcdefghij234567';
/** The Cockpit's own host name in tests. */
export const COCKPIT_HOST = cockpitHostName(TEST_LABEL);
/** Core's port in tests: it names the session cookie. */
export const LOCAL_PORT = 7700;
/** An origin the Cockpit is served from, so a browser-style request passes the guard. */
export const COCKPIT_ORIGIN = 'http://localhost:7701';

/** The host names a test Core answers on: the Cockpit's own, the loopback ones, and any 
ames a test adds. */
export const testHosts = (names: string[] = []) => new HostPolicy({ label: TEST_LABEL, names });

/** The credentials of a test caller; each field is what the request carries (absent: nothing). */
export interface Credentials {
  /** `Authorization: Bearer <this>`. */
  bearer?: string;
  /** The paired browser's session cookie. */
  cookie?: boolean;
  /** The Origin header. */
  origin?: string;
}

/** A paired browser on the Cockpit: the session cookie and its origin. */
export const BROWSER: Credentials = { cookie: true, origin: COCKPIT_ORIGIN };
/** A script with the install key and nothing else. */
export const SCRIPT: Credentials = { bearer: LOCAL_KEY };

/** The token of the one browser each test LocalAuth has paired. */
const browsers = new WeakMap<LocalAuth, string>();

export const testLocalAuth = (
  opts: {
    key?: string;
    port?: number;
    now?: () => number;
    unpaired?: boolean;
  } & Partial<LocalAuthOptions> = {},
) => {
  const auth = new LocalAuth({
    key: opts.key ?? LOCAL_KEY,
    port: opts.port ?? LOCAL_PORT,
    ...(opts.now && { now: opts.now }),
    ...(opts.store && { store: opts.store }),
    ...(opts.autoConfirm !== undefined && { autoConfirm: opts.autoConfirm }),
  });
  // A fresh install has no paired browser: `unpaired` leaves it that way (the terminal's confirm is for it alone).
  if (!opts.unpaired) browsers.set(auth, auth.issueSession('test', 'A test browser', false).token);
  return auth;
};

/** The cookie of the paired test browser: `name=token`. */
export const browserCookie = (auth: LocalAuth): string => `${auth.cookieName}=${browsers.get(auth) ?? ''}`;

/** The headers a caller with these credentials sends to an app built with `auth`. */
export const headersFor = (auth: LocalAuth, who: Credentials): Record<string, string> => ({
  ...(who.bearer !== undefined && { authorization: `Bearer ${who.bearer}` }),
  // A paired browser is on the Cockpit's own name, as it is for real (http/hosts.ts); a script is on a loopback one.
  ...(who.cookie && { cookie: browserCookie(auth), host: COCKPIT_HOST }),
  ...(who.origin !== undefined && { origin: who.origin }),
});
