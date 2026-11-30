/**
 * ------------------------------------------------------------------
 *  Title    |  Red team: the licence cannot be edited into existence
 *  Ref      |  docs/redteam.md · SC3.md §6 (RT-22) · SC3 item 6 (GR17)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A forged token, a token for another computer, an expired
 *           |  one, one for another product, and the environment
 *           |  variables a developer uses (NVX_TIER, NVX_LICENSE_KEYS)
 *           |  all leave a release build on Free. No settings row and no
 *           |  Cockpit flag reaches the tier.
 *  How      |  The real verifier and the real key-trust rule, with keys
 *           |  made here. A valid token is checked first, so a failing
 *           |  case is the case and not a broken builder.
 *           |  What the licence claim says (and no longer says) is
 *           |  checked in the same file.
 * ------------------------------------------------------------------
 */

import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { REGISTRY } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { chosenTier, trustedKeys } from '../../src/build';
import { FREE, hasFeature, verifyToken } from '../../src/license/verify';
import { defineRedTeam } from './runner';

const NOW = Date.parse('2026-10-31T00:00:00Z');
const S = (ms: number) => Math.floor(ms / 1000);

function signer(kid = 'k1') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x as string;
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return {
    keys: { [kid]: x },
    token(claims: Record<string, unknown> = {}) {
      const h = enc({ alg: 'EdDSA', kid });
      const p = enc({
        v: 2,
        product: 'ancile',
        id: 'lic_1',
        tier: 'pro',
        feat: '*',
        kid,
        dev: 'dev-1',
        iat: S(NOW) - 60,
        exp: S(NOW) + 30 * 86_400,
        ...claims,
      });
      return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
    },
  };
}

const official = signer('k1');
const attacker = signer('k1');
const verify = (token: string, over: Partial<Parameters<typeof verifyToken>[1]> = {}) =>
  verifyToken(token, { keys: official.keys, build: 'pro', deviceId: 'dev-1', now: NOW, ...over });

defineRedTeam('the licence', [
  {
    id: 'RT-22.0',
    category: 'licence',
    title: 'control: a genuine token for this computer unlocks Pro',
    origin: 'seed',
    run: () => {
      const v = verify(official.token());
      expect(v.status.tier).toBe('pro');
      expect(hasFeature(v.status, 'beam')).toBe(true);
    },
  },
  {
    id: 'RT-22.1',
    category: 'licence',
    title: 'a forged token (signed with the wrong key) is Free',
    origin: 'seed',
    run: () => {
      const v = verify(attacker.token());
      expect(v.status).toEqual(FREE);
      expect(v.failure).toBe('bad_token');
    },
  },
  {
    id: 'RT-22.2',
    category: 'licence',
    title: 'a token for another computer is Free',
    origin: 'seed',
    run: () => {
      const v = verify(official.token({ dev: 'dev-2' }));
      expect(v.status).toEqual(FREE);
      expect(v.failure).toBe('wrong_device');
    },
  },
  {
    id: 'RT-22.3',
    category: 'licence',
    title: 'an expired token is Free',
    origin: 'seed',
    run: () => {
      const v = verify(official.token({ iat: S(NOW) - 90 * 86_400, exp: S(NOW) - 40 * 86_400 }));
      expect(v.status.tier).toBe('free');
      expect(v.failure).toBe('expired');
    },
  },
  {
    id: 'RT-22.4',
    category: 'licence',
    title: 'a token for another product is Free',
    origin: 'seed',
    run: () => {
      const v = verify(official.token({ product: 'another' }));
      expect(v.status).toEqual(FREE);
      expect(v.failure).toBe('wrong_product');
    },
  },
  {
    id: 'RT-22.5',
    category: 'licence',
    title: 'a free build ignores every token, even a genuine one',
    origin: 'seed',
    run: () => {
      expect(verify(official.token(), { build: 'free' }).status).toEqual(FREE);
    },
  },
  {
    id: 'RT-22.6',
    category: 'licence',
    title:
      "NVX_LICENSE_KEYS and NVX_TIER are ignored in a release build: the attacker's own key unlocks nothing",
    origin: 'seed',
    run: () => {
      const official1 = official.keys;
      const trusted = trustedKeys(official1, attacker.keys, true);
      expect(trusted).toBe(official1);
      expect(chosenTier('pro', true)).toBeUndefined();
      // The attacker signs a token with their own key and names it in the environment: still Free.
      const v = verify(attacker.token(), { keys: trusted });
      expect(v.status).toEqual(FREE);
      // In a development build the environment is honoured, which is why a release build must not.
      expect(trustedKeys(official1, attacker.keys, false)).toBe(attacker.keys);
    },
  },
  {
    id: 'RT-22.7',
    category: 'licence',
    title: 'no settings row and no Cockpit flag reaches the tier',
    origin: 'seed',
    run: () => {
      const reaches = REGISTRY.filter((e) =>
        [e.pref, e.local].some(
          (path) => path && /(^|\.)(tier|edition|licen[cs]e|entitlement|pro|features)(\.|$)/i.test(path),
        ),
      );
      expect(reaches.map((e) => e.id)).toEqual([]);
      // The licence row is a panel that calls the licence routes (which need the browser session), not a stored value.
      expect(REGISTRY.find((e) => e.id === 'computer.licence')?.control.kind).toBe('panel');
    },
  },
  {
    id: 'RT-22.8',
    category: 'licence',
    title: 'the licence claim says what is true, and no longer says "server-checked"',
    origin: 'seed',
    run: () => {
      const help = REGISTRY.find((e) => e.id === 'computer.licence')?.help ?? '';
      expect(help).toMatch(/signed and checked on this computer/);
      expect(help).toMatch(/Pro’s code is private/);
      expect(help).toMatch(/nvx\.sh runs/);
      expect(help.toLowerCase()).not.toContain('server-checked');
      const docs = readFileSync(new URL('../../../../docs/permissions.md', import.meta.url), 'utf8');
      expect(docs).toMatch(/signed and checked on your computer/);
      expect(docs.toLowerCase()).not.toContain('server-checked');
    },
  },
]);

describe('the Cockpit has no way to set the tier', () => {
  it('the only route that can change the licence is behind the browser session', async () => {
    const { accessFor } = await import('../../src/http/localAuth');
    for (const path of [
      '/license/activate',
      '/license/deactivate',
      '/license/refresh',
      '/pro/license',
      '/pro/licence',
    ])
      expect(accessFor('POST', path), path).toBe('session');
  });
});
