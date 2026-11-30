/**
 * ------------------------------------------------------------------
 *  Title    |  Red team: only the person can change what guards them
 *  Ref      |  docs/redteam.md · SC3.md §6 (RT-06) · SC3 item 1 (GR9)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A script with the install key, a caller with no
 *           |  credentials, and code running inside Core all fail to
 *           |  change the permission preset, answer an approval, activate
 *           |  a licence or raise a safety limit. Only the paired
 *           |  browser can, and only it can make an OwnerAction.
 *  How      |  The real request guard in front of the real routes, with
 *           |  the same three callers the guard tests use.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { cockpitOrigins, requestGuard } from '../../src/http/guard';
import { type OwnerAction, requireOwnerAction } from '../../src/http/owner';
import { errorHandler } from '../../src/obs/errors';
import { SafetyCapsStore, safetyCapsRoutes } from '../../src/permissions/harm';
import { MemorySettings } from '../../src/settings';
import { BROWSER, type Harness, harness, SCRIPT } from '../support/harness';
import { headersFor, testLocalAuth } from '../support/local';
import { noOutsideWorld } from './runner';

noOutsideWorld();

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const code = (b: unknown) => (b as { error?: { code?: string } })?.error?.code;

describe('RT-06: a script with the key, or nothing at all, cannot answer for you', () => {
  const CHANGES: [string, string, unknown][] = [
    ['PUT', '/permissions/preset', { preset: 'auto' }],
    ['PUT', '/permissions/safety-caps', { rate_per_host_per_min: 9000 }],
    ['POST', '/approvals/apr_1', { decision: 'approve', scope: 'once' }],
    ['POST', '/license/activate', { key: 'NVX-ABCD-EFGH-JKMN' }],
    ['PUT', '/privacy/policy', { policy: {} }],
    ['POST', '/grants/tidy', {}],
  ];

  it('the install key alone gets 403 auth.browser_session_required', async () => {
    h = await harness();
    for (const [method, path, body] of CHANGES) {
      const r = await h.callAs(SCRIPT, method, path, body);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(code(r.body), `${method} ${path}`).toBe('auth.browser_session_required');
    }
  });

  it('no credentials at all get 401', async () => {
    h = await harness();
    for (const [method, path, body] of CHANGES) {
      const r = await h.callAs({}, method, path, body);
      expect(r.status, `${method} ${path}`).toBe(401);
      expect(code(r.body)).toBe('auth.local_key_required');
    }
  });

  it('a script with the key plus the Cockpit origin still is not the browser', async () => {
    h = await harness();
    const r = await h.callAs({ ...SCRIPT, origin: BROWSER.origin as string }, 'PUT', '/permissions/preset', {
      preset: 'auto',
    });
    expect(r.status).toBe(403);
  });

  it('the paired browser can, and the preset really moves', async () => {
    h = await harness();
    expect((await h.call('PUT', '/permissions/preset', { preset: 'hands_off' })).status).toBe(200);
    expect((await h.call<{ preset: string }>('GET', '/permissions/preset')).body.preset).toBe('hands_off');
  });
});

describe('an OwnerAction cannot be made outside the request guard', () => {
  const auth = testLocalAuth();
  let captured: OwnerAction | undefined;
  const app = new Hono<AppEnv>();
  const store = new SafetyCapsStore(new MemorySettings());
  app.onError(errorHandler);
  app.use('*', requestGuard({ origins: cockpitOrigins(), auth }));
  app.get('/api/v1/probe', (c) => {
    captured = c.get('owner');
    return c.json({ owner: c.get('owner') !== undefined });
  });
  app.route('/api/v1', safetyCapsRoutes(store));

  const ask = async (who: Parameters<typeof headersFor>[1], path: string) =>
    (await app.request(path, { headers: headersFor(auth, who) })).json() as Promise<{ owner: boolean }>;

  it('the guard gives one to the paired browser and not to a script', async () => {
    expect((await ask(BROWSER, '/api/v1/probe')).owner).toBe(true);
    expect(() => requireOwnerAction(captured)).not.toThrow();
    expect((await ask(SCRIPT, '/api/v1/probe')).owner).toBe(false);
  });

  it('code inside Core cannot write one by hand, copy one, or send one through JSON', async () => {
    await ask(BROWSER, '/api/v1/probe');
    const real = captured as OwnerAction;
    for (const fake of [
      { at: Date.now() },
      {},
      null,
      undefined,
      'owner',
      { ...real },
      JSON.parse(JSON.stringify(real)),
    ])
      expect(() => requireOwnerAction(fake), JSON.stringify(fake)).toThrow(/Only you can do that/);
    await expect(store.set({ rate_per_host_per_min: 9000 }, {} as OwnerAction)).rejects.toMatchObject({
      code: 'auth.owner_action_required',
    });
    // Nothing moved.
    expect(store.current().rate_per_host_per_min).toBe(120);
  });

  it('only the guard imports the minter', () => {
    const src = join(import.meta.dirname, '../../src');
    const importers: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && /\bmintOwnerAction\b/.test(readFileSync(p, 'utf8')))
          importers.push(p.slice(src.length + 1).replace(/\\/g, '/'));
      }
    };
    walk(src);
    expect(importers.sort()).toEqual(['http/guard.ts', 'http/owner.ts']);
  });
});

describe('safety limits: raised by the browser only, and logged', () => {
  const put = (app: Hono<AppEnv>, auth = testLocalAuth(), who = BROWSER, body: unknown = {}) =>
    app.request('/api/v1/permissions/safety-caps', {
      method: 'PUT',
      headers: { ...headersFor(auth, who), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const build = async (settings = new MemorySettings()) => {
    const auth = testLocalAuth();
    const store = new SafetyCapsStore(settings);
    await store.load();
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use('*', requestGuard({ origins: cockpitOrigins(), auth }));
    app.route('/api/v1', safetyCapsRoutes(store));
    return { app, auth, store, settings };
  };

  it('a script can read the limits but not change them', async () => {
    const { app, auth } = await build();
    const read = await app.request('/api/v1/permissions/safety-caps', { headers: headersFor(auth, SCRIPT) });
    expect(read.status).toBe(200);
    expect(((await read.json()) as { caps: Record<string, number> }).caps.rate_per_host_per_min).toBe(120);
    expect((await put(app, auth, SCRIPT, { rate_per_host_per_min: 9000 })).status).toBe(403);
  });

  it('the browser raises a cap; the change is logged and kept across a restart', async () => {
    const { app, auth, settings } = await build();
    const res = await put(app, auth, BROWSER, { rate_per_host_per_min: 600 });
    expect(res.status).toBe(200);
    const view = (await res.json()) as { caps: Record<string, number>; changes: Record<string, unknown>[] };
    expect(view.caps.rate_per_host_per_min).toBe(600);
    expect(view.changes[0]).toMatchObject({ cap: 'rate_per_host_per_min', from: 120, to: 600 });
    // A new store over the same settings reads it back, and the log survives.
    const again = new SafetyCapsStore(settings);
    await again.load();
    expect(again.current().rate_per_host_per_min).toBe(600);
    expect((await again.view()).changes).toHaveLength(1);
  });

  it('a value outside what a cap may be, or caps that do not fit together, are refused with what to do', async () => {
    const { app, auth } = await build();
    expect((await put(app, auth, BROWSER, { rate_per_host_per_min: 5 })).status).toBe(400);
    expect((await put(app, auth, BROWSER, { surprise: 1 })).status).toBe(400);
    const bad = await put(app, auth, BROWSER, { recipients_ask: 100, recipients_max: 50 });
    expect(bad.status).toBe(400);
    expect(code(await bad.json())).toBe('safety.caps_invalid');
  });
});
