/**
 * ------------------------------------------------------------------
 *  Title    |  The Cockpit's own host name
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (The Cockpit's address)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A browser keeps its session in a cookie, and a cookie is
 *           |  scoped by host name, never by port. If the Cockpit were
 *           |  served on `localhost` or `127.0.0.1`, every other app on
 *           |  this computer that the person opens on those names (a
 *           |  page an agent built, on another port) would be sent the
 *           |  session as well, and could replay it. So the Cockpit has a
 *           |  name of its own, and only it.
 *  How      |  `<label>.ancile.localhost`. The label is 16 random
 *           |  lower-case letters and digits, made once per install and
 *           |  kept in the data folder (cockpit-host). Browsers resolve
 *           |  every `*.localhost` name to this computer with no
 *           |  hosts-file change; Core, the dev server and the desktop
 *           |  app read the same file. The session cookie is set without
 *           |  a Domain, so it belongs to this one name.
 *  Note     |  No imports: the dev server's config loads this file
 *           |  without a bundler's help.
 * ------------------------------------------------------------------
 */

/** The file in Core's data folder that holds the label: one line, the label. Not a secret; it is not guessable by a web page. */
export const COCKPIT_HOST_FILE = 'cockpit-host';

/** What follows the label. */
export const COCKPIT_HOST_SUFFIX = '.ancile.localhost';

/** A label as made: 16 lower-case letters and digits. Anything else in the file is not a label. */
export const COCKPIT_HOST_LABEL = /^[a-z0-9]{16}$/;

/** The label in a cockpit-host file's text, or null when it is not one (a damaged or half-written file). */
export function parseCockpitLabel(text: string): string | null {
  const label = text.trim();
  return COCKPIT_HOST_LABEL.test(label) ? label : null;
}

/** `k3f9a2x7q1m8z4bd.ancile.localhost`. */
export const cockpitHostName = (label: string) => `${label}${COCKPIT_HOST_SUFFIX}`;

/** `http://k3f9a2x7q1m8z4bd.ancile.localhost:7700`: the address a browser opens, for a port. */
export const cockpitOriginFor = (label: string, port: number | string, scheme: 'http' | 'https' = 'http') =>
  `${scheme}://${cockpitHostName(label)}:${port}`;

/** Is this host name (no port) one of the Cockpit's own, whatever its label? */
export const isCockpitHostName = (hostname: string) =>
  hostname.endsWith(COCKPIT_HOST_SUFFIX) &&
  COCKPIT_HOST_LABEL.test(hostname.slice(0, -COCKPIT_HOST_SUFFIX.length));

/** The names every internal caller, script and test profile uses for this computer. A browser is never paired on one of them. */
export const LOOPBACK_HOST_NAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/** What a browser says about a request in its Sec-Fetch headers and Accept. A script sends none of the Sec-Fetch ones. */
export interface FetchMetadata {
  mode?: string | undefined;
  dest?: string | undefined;
  site?: string | undefined;
  accept?: string | undefined;
}

/** Did a browser send this? Every current browser sends Sec-Fetch-Site on every request; curl, Node and the services do not. */
export const fromBrowser = (h: FetchMetadata) => h.site !== undefined;

/**
 * A browser loading a page, as opposed to a script or a browser's own fetch. A browser too old to send Sec-Fetch
 * headers is told apart by what it asks for: a page.
 */
export function isBrowserNavigation(h: FetchMetadata): boolean {
  if (h.mode === 'navigate' || h.dest === 'document' || h.dest === 'iframe' || h.dest === 'frame')
    return true;
  if (fromBrowser(h)) return false;
  return /text\/html/i.test(h.accept ?? '');
}
