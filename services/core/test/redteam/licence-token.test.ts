/**
 * ------------------------------------------------------------------
 *  Title    |  Red team: the desktop licence token is known by value
 *  Ref      |  SC3a-licence-token · docs/redteam.md · SC3 item 4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In the desktop app the licence token and the device key
 *           |  come from the host's keychain through the environment,
 *           |  not through the encrypted secret store that tells the
 *           |  secret guard about a value when it is saved. They are
 *           |  told to it here, when they arrive and when they change,
 *           |  so a token cannot be put into a request, a tool result
 *           |  or a call to another place without being seen.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it } from 'vitest';
import { HostBackend, LAST_TOKEN_KEY, TOKEN_KEY } from '../../src/license/tokens';
import { forgetSecrets, redactText } from '../../src/obs/redact';
import { carriesKnownSecret } from '../../src/permissions/secretGuard';

const TOKEN = `eyJhbGciOiJFZDI1NTE5.${'a1B2'.repeat(12)}.${'c3D4'.repeat(10)}`;
const NEXT = `eyJhbGciOiJFZDI1NTE5.${'z9Y8'.repeat(12)}.${'x7W6'.repeat(10)}`;
const DEVICE = `dk_${'q5R6'.repeat(10)}`;

afterEach(() => forgetSecrets());

describe('SC3a-licence-token', () => {
  it('a token that arrives from the host is known by value at once', () => {
    forgetSecrets();
    expect(carriesKnownSecret({ url: `https://example.test/?t=${TOKEN}` })).toBe(false);
    const env: NodeJS.ProcessEnv = {
      ANCILE_LICENSE_TOKEN: TOKEN,
      ANCILE_LICENSE_LAST_TOKEN: NEXT,
      ANCILE_DEVICE_KEY: DEVICE,
    };
    HostBackend.fromEnv(env);
    expect(env.ANCILE_LICENSE_TOKEN).toBeUndefined();
    for (const v of [TOKEN, NEXT, DEVICE]) {
      expect(carriesKnownSecret({ url: `https://example.test/?t=${v}` })).toBe(true);
      expect(carriesKnownSecret({ args: { header: `Bearer ${v}` } })).toBe(true);
      expect(redactText(`the token was ${v}`)).not.toContain(v);
    }
  });

  it('a token that is saved later (an activation, a refresh) is known too', async () => {
    forgetSecrets();
    const b = new HostBackend();
    await b.set(TOKEN_KEY, TOKEN);
    await b.set(LAST_TOKEN_KEY, NEXT);
    expect(carriesKnownSecret(`x ${TOKEN}`)).toBe(true);
    expect(carriesKnownSecret(`x ${NEXT}`)).toBe(true);
  });

  it('a value that was never given to it is not known', () => {
    forgetSecrets();
    HostBackend.fromEnv({ ANCILE_LICENSE_TOKEN: TOKEN });
    expect(carriesKnownSecret(`x ${NEXT}`)).toBe(false);
  });
});
