/**
 * ------------------------------------------------------------------
 *  Title    |  Cockpit host name tests
 *  Ref      |  IK1 · docs/api.md (The Cockpit's address)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes every part of NVX Ancile agrees on for the
 *           |  Cockpit's own host name: what a label is, how it becomes
 *           |  a host name and an origin, how a cookie is named over
 *           |  http and https, and how a page load is told from a
 *           |  script. Core, the dev server, the launcher scripts and
 *           |  the desktop app each make or read these; a change here
 *           |  must move them all.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import {
  COCKPIT_HOST_FILE,
  COCKPIT_HOST_LABEL,
  cockpitHostName,
  cockpitOriginFor,
  fromBrowser,
  isBrowserNavigation,
  isCockpitHostName,
  LOOPBACK_HOST_NAMES,
  parseCockpitLabel,
} from '../src/cockpit-host';
import { pendingCookieName, sessionCookieName } from '../src/session';

describe('the label and the host name', () => {
  it('a label is 16 lower-case letters and digits, and nothing else is read as one', () => {
    expect(parseCockpitLabel('k3f9a2x7q1m8z4bd\n')).toBe('k3f9a2x7q1m8z4bd');
    for (const bad of ['', 'short', 'K3F9A2X7Q1M8Z4BD', 'k3f9a2x7q1m8z4b!', 'k3f9a2x7q1m8z4bdd', 'a b'])
      expect(parseCockpitLabel(bad), bad).toBeNull();
    expect(COCKPIT_HOST_LABEL.test('abcdefghij234567')).toBe(true);
    expect(COCKPIT_HOST_FILE).toBe('cockpit-host');
  });

  it('the host name is <label>.ancile.localhost and its origin carries the port', () => {
    expect(cockpitHostName('abcdefghij234567')).toBe('abcdefghij234567.ancile.localhost');
    expect(cockpitOriginFor('abcdefghij234567', 7701)).toBe('http://abcdefghij234567.ancile.localhost:7701');
    expect(cockpitOriginFor('abcdefghij234567', '7700', 'https')).toBe(
      'https://abcdefghij234567.ancile.localhost:7700',
    );
    expect(isCockpitHostName('abcdefghij234567.ancile.localhost')).toBe(true);
    for (const other of ['localhost', 'ancile.localhost', 'x.ancile.localhost', 'a.b.ancile.localhost'])
      expect(isCockpitHostName(other), other).toBe(false);
  });

  it('localhost, 127.0.0.1 and [::1] are the shared names a session never lives on', () => {
    expect(LOOPBACK_HOST_NAMES).toEqual(['localhost', '127.0.0.1', '[::1]']);
  });
});

describe('the cookie names', () => {
  it('carry the port, and over https take the __Host- prefix a browser enforces', () => {
    expect(sessionCookieName(7700)).toBe('ancile_session_7700');
    expect(sessionCookieName(7700, true)).toBe('__Host-ancile_session_7700');
    expect(pendingCookieName(7800)).toBe('ancile_pending_7800');
    expect(pendingCookieName(7800, true)).toBe('__Host-ancile_pending_7800');
  });
});

describe('a page load is not a script, and not a browser fetch', () => {
  it('a navigation says so in its Sec-Fetch headers', () => {
    expect(isBrowserNavigation({ mode: 'navigate', dest: 'document', site: 'none' })).toBe(true);
    expect(isBrowserNavigation({ mode: 'navigate', dest: 'iframe', site: 'same-origin' })).toBe(true);
  });

  it('a browser fetch, a script and a service are not navigations, whatever they accept', () => {
    expect(
      isBrowserNavigation({ mode: 'cors', dest: 'empty', site: 'same-origin', accept: 'text/html' }),
    ).toBe(false);
    // Node's fetch sends only Sec-Fetch-Mode: cors; curl sends nothing.
    expect(isBrowserNavigation({ mode: 'cors', accept: '*/*' })).toBe(false);
    expect(isBrowserNavigation({})).toBe(false);
    expect(isBrowserNavigation({ accept: 'application/json' })).toBe(false);
  });

  it('a browser too old to send Sec-Fetch headers is told by asking for a page', () => {
    expect(isBrowserNavigation({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8' })).toBe(true);
  });

  it('only a browser sends Sec-Fetch-Site', () => {
    expect(fromBrowser({ site: 'same-origin' })).toBe(true);
    expect(fromBrowser({ mode: 'cors' })).toBe(false);
    expect(fromBrowser({})).toBe(false);
  });
});
