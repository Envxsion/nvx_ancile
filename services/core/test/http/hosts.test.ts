/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: which host names Core answers on
 *  Ref      |  IK1 · http/hosts.ts · docs/api.md (The Cockpit's address)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two promises, both made before any route runs.
 *           |    1. A Host that is not Core's gets 421, so a page that
 *           |       points its own name at this computer (DNS
 *           |       rebinding) reaches nothing, and every caller Core
 *           |       has (the services, the engine, the desktop shell,
 *           |       the test profiles, Docker) still gets in.
 *           |    2. A browser is paired, and its session lives, on the
 *           |       Cockpit's own name and nowhere else: a page opened
 *           |       on localhost or 127.0.0.1 is sent on to it, a
 *           |       browser's API call there is refused, and the
 *           |       cookie has no Domain, so no other app on this
 *           |       computer is sent it.
 *  How      |  The real createApp, with stand-ins for what is behind
 *           |  it, called with the Host header each caller really uses.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cockpitHostName, cockpitOriginFor } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { type AppEnv, createApp } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { cockpitOrigins } from '../../src/http/guard';
import { allowedName, type HostPolicy, splitHost } from '../../src/http/hosts';
import type { LocalAuth } from '../../src/http/localAuth';
import { FREE } from '../../src/license/verify';
import { setLogTap } from '../../src/obs/logger';
import { MemoryRunEventLog } from '../../src/runs/events';
import {
  COCKPIT_HOST,
  COCKPIT_ORIGIN,
  headersFor,
  LOCAL_KEY,
  SCRIPT,
  testHosts,
  testLocalAuth,
} from '../support/local';

const SERVICE_TOKEN = 's'.repeat(32);
const GATEWAY_TOKEN = 'g'.repeat(32);
const dirs: string[] = [];
afterEach(() => {
  setLogTap(null);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A built Cockpit on disk: one page and one asset. */
function cockpitDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ancile-dist-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Cockpit</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'export {};');
  return dir;
}

function build(opts: { auth?: LocalAuth; hosts?: HostPolicy; dist?: boolean } = {}) {
  const auth = opts.auth ?? testLocalAuth();
  const hosts = opts.hosts ?? testHosts(['core']);
  const routes = new Hono<AppEnv>();
  routes.get('/ping', (c) => c.json({ ok: true }));
  const app = createApp({
    version: 'test',
    localAuth: auth,
    hosts,
    serviceToken: SERVICE_TOKEN,
    gatewayToken: GATEWAY_TOKEN,
    labCallers: { accepts: () => true, refused: () => undefined },
    events: new MemoryEventBus(),
    runEvents: new MemoryRunEventLog(),
    ready: async () => ({ ok: true, checks: {} }),
    health: () => [],
    license: () => FREE,
    mcp: async () => new Response('mcp'),
    labMcp: async () => new Response('mcp lab'),
    claudeMcp: async () => new Response('mcp claude'),
    engineMcp: async (engine) => new Response(`mcp engine ${engine}`),
    internalRoutes: [routes],
    allowedOrigins: cockpitOrigins(undefined, [], hosts.cockpitOrigins([7700, 7701])),
    ...(opts.dist && { cockpitDist: cockpitDist() }),
  });
  const get = (path: string, host: string | undefined, headers: Record<string, string> = {}) =>
    app.request(path, { headers: { ...(host !== undefined && { host }), ...headers } });
  return { app, auth, hosts, get };
}

/** What a browser sends when it opens a page, and when its own code fetches. */
const NAVIGATE = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
const BROWSER_FETCH = {
  'sec-fetch-mode': 'cors',
  'sec-fetch-dest': 'empty',
  'sec-fetch-site': 'same-origin',
};
const asKey = { authorization: `Bearer ${LOCAL_KEY}` };

const errorCode = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

describe('a Host header, taken apart', () => {
  it('is a lower-case name and a port, with no trailing dot', () => {
    expect(splitHost('LocalHost:7700')).toEqual({ name: 'localhost', port: '7700' });
    expect(splitHost('localhost.:7700')).toEqual({ name: 'localhost', port: '7700' });
    expect(splitHost('127.0.0.1')).toEqual({ name: '127.0.0.1', port: '' });
    expect(splitHost('[::1]:7700')).toEqual({ name: '[::1]', port: '7700' });
    expect(splitHost(`${COCKPIT_HOST}:7701`)).toEqual({ name: COCKPIT_HOST, port: '7701' });
  });

  it('is nothing at all when it is not a host', () => {
    for (const bad of [
      undefined,
      '',
      'a@b',
      'evil.example:70000x',
      'a b',
      '<script>alert(1)</script>',
      'evil.example/path',
      '[::1',
      '.evil',
      'a..b',
      'x'.repeat(300),
    ])
      expect(splitHost(bad), String(bad)).toBeNull();
  });

  it('an allowed name is read from a name, a host:port or a URL, never a wildcard', () => {
    expect(allowedName('Core')).toBe('core');
    expect(allowedName('http://proxy.example:8443/x')).toBe('proxy.example');
    expect(allowedName('0.0.0.0')).toBeNull();
    expect(allowedName('[::]')).toBeNull();
    expect(allowedName('not a host')).toBeNull();
  });
});

describe('a Host that is not Core’s gets 421 before any route runs', () => {
  const REBOUND = [
    'evil.example:7700',
    'evil.example',
    'localhost.evil.com:7700',
    '127.0.0.1.nip.io:7700',
    '0.0.0.0:7700',
    // Another install's Cockpit name, and the bare suffix: neither is this Core's.
    'zzzzzzzzzzzzzzzz.ancile.localhost:7700',
    'ancile.localhost:7700',
    // Not a host at all, and never repeated back.
    '<script>alert(1)</script>',
  ];
  const PATHS: [string, Record<string, string>][] = [
    ['/health', {}],
    ['/ready', {}],
    ['/api/v1/system/health', asKey],
    ['/api/v1/session/pair?code=x', {}],
    ['/internal/v1/ping', { authorization: `Bearer ${SERVICE_TOKEN}` }],
    ['/internal/v1/openai/models', { authorization: `Bearer ${GATEWAY_TOKEN}` }],
    ['/mcp', {}],
    ['/mcp/lab', {}],
    ['/mcp/claude', {}],
    ['/mcp/engine/codex', {}],
    ['/', {}],
  ];

  it('on every kind of route, even with the right key and tokens', async () => {
    const { get } = build({ dist: true });
    for (const host of REBOUND)
      for (const [path, headers] of PATHS) {
        const r = await get(path, host, headers);
        expect(r.status, `${host} ${path}`).toBe(421);
        expect(await errorCode(r), `${host} ${path}`).toBe('host.not_allowed');
      }
  });

  it('with a plain JSON body that never repeats the header, and a trace id', async () => {
    const { get } = build();
    for (const host of REBOUND) {
      const r = await get('/health', host);
      expect(r.headers.get('content-type')).toMatch(/^application\/json/);
      expect(r.headers.get('x-trace-id')).toMatch(/^[0-9a-f]{32}$/);
      const text = await r.text();
      expect(text, host).not.toContain('<');
      expect(text, host).not.toContain(host);
      const body = JSON.parse(text) as { error: { title: string; hint: string; trace_id: string } };
      expect(body.error.title).toBe('NVX Ancile does not answer on this address');
      expect(body.error.hint).toMatch(/ANCILE_ALLOWED_HOSTS/);
      expect(body.error.trace_id).toBe(r.headers.get('x-trace-id'));
    }
  });

  it('is logged as a JSON line with the trace id, once per name per half minute, never with a header or cookie', async () => {
    const lines: Record<string, unknown>[] = [];
    setLogTap((l) => {
      if (String(l.msg).includes('does not answer on')) lines.push(l);
    });
    const { get } = build();
    const secret = 'sk-must-not-be-logged';
    const first = await get('/health', 'evil.example:7700', { cookie: `x=${secret}`, authorization: secret });
    await get('/api/v1/system/health', 'evil.example:7700');
    await get('/health', 'other.example:7700');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      trace_id: first.headers.get('x-trace-id'),
      host: 'evil.example:7700',
    });
    expect(lines[1]).toMatchObject({ host: 'other.example:7700' });
    expect(JSON.stringify(lines)).not.toContain(secret);
  });

  it('a name an operator allowed is answered, and nothing else comes with it', async () => {
    const policy = testHosts(['ancile.example.com', 'http://proxy.example:8443']);
    const { get } = build({ hosts: policy });
    expect((await get('/health', 'ancile.example.com')).status).toBe(200);
    expect((await get('/health', 'proxy.example:8443')).status).toBe(200);
    expect((await get('/health', 'evil.example')).status).toBe(421);
  });
});

describe('every caller Core has today still gets in', () => {
  // The Host each one really sends: the address in its configuration, with whatever port that profile runs on.
  const CALLERS: [string, string, string, Record<string, string>][] = [
    [
      'Knowledge in development (CORE_INTERNAL_URL)',
      'localhost:7700',
      '/internal/v1/ping',
      { authorization: `Bearer ${SERVICE_TOKEN}` },
    ],
    [
      'Knowledge on the perf stack',
      '127.0.0.1:7700',
      '/internal/v1/ping',
      { authorization: `Bearer ${SERVICE_TOKEN}` },
    ],
    [
      'Knowledge and the lab in Docker compose',
      'core:7700',
      '/internal/v1/ping',
      { authorization: `Bearer ${SERVICE_TOKEN}` },
    ],
    [
      'the lab engine’s model calls (desktop port)',
      '127.0.0.1:17700',
      '/internal/v1/openai/models',
      { authorization: `Bearer ${GATEWAY_TOKEN}` },
    ],
    ['the lab engine’s tools', '127.0.0.1:17700', '/mcp/lab', {}],
    ['Claude Code and the engines’ tools', '127.0.0.1:7700', '/mcp/claude', {}],
    ['an ACP engine’s tools', '127.0.0.1:7700', '/mcp/engine/codex', {}],
    ['an app using Ancile as an MCP server', 'localhost:7700', '/mcp', {}],
    [
      'the desktop shell’s poll',
      '127.0.0.1:17700',
      '/internal/v1/ping',
      { authorization: `Bearer ${SERVICE_TOKEN}` },
    ],
    ['the desktop supervisor’s readiness check', '127.0.0.1:17700', '/ready', {}],
    ['a Docker health check', 'localhost:7700', '/ready', {}],
    ['the test profile’s scripts (e2e)', 'localhost:7800', '/api/v1/system/health', asKey],
    ['the live and perf profiles’ scripts', '127.0.0.1:7810', '/api/v1/system/health', asKey],
    ['the IPv6 loopback', '[::1]:7700', '/health', {}],
    ['a script that sends no port', 'localhost', '/health', {}],
    ['a script with no Host header at all', undefined as unknown as string, '/health', {}],
  ];

  it.each(CALLERS)('%s', async (_who, host, path, headers) => {
    const { get } = build();
    const r = await get(path, host, headers);
    expect(r.status).toBe(200);
  });

  it('the Docker compose file names the one name the other containers call Core by', () => {
    const compose = readFileSync(join(import.meta.dirname, '../../../../docker-compose.yml'), 'utf8');
    const calls = [...compose.matchAll(/http:\/\/([a-z][a-z0-9.-]*):7700\//g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(1);
    const allowed =
      /ANCILE_ALLOWED_HOSTS:\s*\$\{ANCILE_ALLOWED_HOSTS:-([a-z0-9.,-]+)\}/.exec(compose)?.[1] ?? '';
    const policy = testHosts(allowed.split(','));
    for (const name of new Set(calls)) expect(policy.classify(`${name}:7700`).kind, name).not.toBe('refused');
  });

  it('every address a launcher gives another service for Core is one Core answers', () => {
    const root = join(import.meta.dirname, '../../../..');
    const policy = testHosts(['core']);
    const files: [string, RegExp][] = [
      [
        'scripts/runtime.mjs',
        /(?:CORE_INTERNAL_URL|ANCILE_CORE_URL|ANCILE_PUBLIC_URL)\s*=\s*`http:\/\/([a-z0-9.[\]:-]+?):\$\{/g,
      ],
      ['apps/desktop/src-tauri/src/supervisor.rs', /"http:\/\/([0-9.]+):\{\}\/internal\/v1"/g],
      ['scripts/perf/stack.mjs', /CORE_INTERNAL_URL:\s*`http:\/\/([0-9.]+):\$\{/g],
      ['services/knowledge/ancile_knowledge/settings.py', /"http:\/\/([a-z0-9.]+):7700\/internal\/v1"/g],
    ];
    for (const [file, re] of files) {
      const found = [...readFileSync(join(root, file), 'utf8').matchAll(re)].map((m) => m[1] as string);
      expect(found.length, `${file} names no address for Core`).toBeGreaterThan(0);
      for (const name of found)
        expect(policy.classify(`${name}:7700`).kind, `${file}: ${name}`).not.toBe('refused');
    }
  });
});

describe('a page opened on localhost or 127.0.0.1 is sent to the Cockpit’s own name', () => {
  const OWN = (port: number | string, path = '/') => `http://${COCKPIT_HOST}:${port}${path}`;

  it('with a 307 to the same path, query and port, never cached', async () => {
    const { get } = build({ dist: true });
    const a = await get('/', '127.0.0.1:7700', NAVIGATE);
    expect(a.status).toBe(307);
    expect(a.headers.get('location')).toBe(OWN(7700));
    expect(a.headers.get('cache-control')).toBe('no-store');
    const b = await get('/t/thr_1?panel=sources&m=msg_2', 'localhost:7701', NAVIGATE);
    expect(b.headers.get('location')).toBe(OWN(7701, '/t/thr_1?panel=sources&m=msg_2'));
    const c = await get('/settings', '[::1]:7700', NAVIGATE);
    expect(c.headers.get('location')).toBe(OWN(7700, '/settings'));
  });

  it('on the scheme the request came in on, behind a proxy that ends https', async () => {
    const { get } = build({ dist: true });
    const r = await get('/', 'localhost:7700', { ...NAVIGATE, 'x-forwarded-proto': 'https' });
    expect(r.headers.get('location')).toBe(`https://${COCKPIT_HOST}:7700/`);
  });

  it('and the Cockpit’s own name is served, not sent anywhere', async () => {
    const { get } = build({ dist: true });
    const r = await get('/', `${COCKPIT_HOST}:7700`, NAVIGATE);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>Cockpit</title>');
    // The page's own header names the frame host on the address the browser used.
    expect(r.headers.get('content-security-policy')).toContain(
      `frame-src http://${COCKPIT_HOST}:7700/frame.html`,
    );
  });

  it('but never a script, a browser fetch, an asset, the services’ routes or Core without a Cockpit', async () => {
    const { get } = build({ dist: true });
    // A script that fetches the page is answered where it asked.
    expect((await get('/', '127.0.0.1:7700', { accept: '*/*' })).status).toBe(200);
    // A browser's own fetch is not a page load.
    expect((await get('/assets/app.js', 'localhost:7700', BROWSER_FETCH)).status).toBe(200);
    // The services and the shell call these on loopback, and a browser may load them to look.
    for (const path of ['/health', '/ready', '/internal/v1/ping', '/mcp'])
      expect((await get(path, '127.0.0.1:7700', NAVIGATE)).status, path).not.toBe(307);
    // Core in development serves no Cockpit (Vite does): nothing to send a browser to.
    const bare = build();
    expect((await bare.get('/', 'localhost:7700', NAVIGATE)).status).not.toBe(307);
  });

  it('the pairing address too, and the one-time code in it is not spent by the redirect', async () => {
    const auth = testLocalAuth({ unpaired: true, autoConfirm: true });
    const { get } = build({ auth });
    const { code } = auth.mintPairCode();
    const there = await get(`/api/v1/session/pair?code=${code}&next=%2Fsettings`, '127.0.0.1:7700', NAVIGATE);
    expect(there.status).toBe(307);
    expect(there.headers.get('location')).toBe(
      OWN(7700, `/api/v1/session/pair?code=${code}&next=%2Fsettings`),
    );
    expect(there.headers.get('set-cookie')).toBeNull();
    expect(there.headers.get('referrer-policy')).toBe('no-referrer');
    // The same code still works where the redirect points.
    const here = await get(
      `/api/v1/session/pair?code=${code}&next=%2Fsettings`,
      `${COCKPIT_HOST}:7700`,
      NAVIGATE,
    );
    expect(here.status).toBe(303);
    expect(here.headers.get('location')).toBe('/settings');
    expect(here.headers.get('set-cookie')).toMatch(/^ancile_session_7700=/);
  });

  it('a script that redeems a code on 127.0.0.1 is answered there, as the suites and live scripts do', async () => {
    const auth = testLocalAuth({ unpaired: true, autoConfirm: true });
    const { get } = build({ auth });
    const { code } = auth.mintPairCode();
    // Node's fetch sends Sec-Fetch-Mode: cors and no Sec-Fetch-Site.
    const r = await get(`/api/v1/session/pair?code=${code}`, '127.0.0.1:7800', { 'sec-fetch-mode': 'cors' });
    expect(r.status).toBe(303);
    expect(r.headers.get('set-cookie')).toMatch(/^ancile_session_7700=/);
  });
});

describe('a browser’s API call on localhost or 127.0.0.1 is refused with words', () => {
  it('421 host.use_cockpit_address, with the cookie it carried and without', async () => {
    const auth = testLocalAuth();
    const { get } = build({ auth });
    const cookie = headersFor(auth, { cookie: true }).cookie as string;
    for (const host of ['127.0.0.1:7700', 'localhost:7701', '[::1]:7700']) {
      const withCookie = await get('/api/v1/system/health', host, {
        ...BROWSER_FETCH,
        cookie,
        origin: COCKPIT_ORIGIN,
      });
      expect(withCookie.status, host).toBe(421);
      expect(await errorCode(withCookie), host).toBe('host.use_cockpit_address');
      const bare = await get('/api/v1/system/health', host, BROWSER_FETCH);
      expect(bare.status, host).toBe(421);
    }
  });

  it('while a script with the key, and a browser on the Cockpit’s own name, are answered', async () => {
    const auth = testLocalAuth();
    const { get } = build({ auth });
    expect((await get('/api/v1/system/health', '127.0.0.1:7700', asKey)).status).toBe(200);
    // Even a browser-like request that carries the key (a page on the same machine would not have it; a tool might).
    expect(
      (await get('/api/v1/system/health', '127.0.0.1:7700', { ...BROWSER_FETCH, ...asKey })).status,
    ).toBe(200);
    const mine = headersFor(auth, { cookie: true, origin: cockpitOriginFor('abcdefghij234567', 7701) });
    expect(
      (await get('/api/v1/system/health', `${COCKPIT_HOST}:7701`, { ...BROWSER_FETCH, ...mine })).status,
    ).toBe(200);
  });

  it('an app on another port of localhost, replaying a cookie it somehow holds, is a foreign origin', async () => {
    const auth = testLocalAuth();
    const { get } = build({ auth });
    const cookie = headersFor(auth, { cookie: true }).cookie as string;
    for (const origin of [
      'http://localhost:9000',
      'http://127.0.0.1:9000',
      `http://other.${cockpitHostName('abcdefghij234567')}:9000`,
    ]) {
      const r = await get('/api/v1/system/health', `${COCKPIT_HOST}:7700`, {
        ...BROWSER_FETCH,
        'sec-fetch-site': 'cross-site',
        cookie,
        origin,
      });
      expect(r.status, origin).toBe(403);
      expect(await errorCode(r), origin).toBe('request.cross_origin');
    }
  });
});

/** The part of RFC 6265 that matters here: which host a cookie is sent back to. */
function cookieJar() {
  const jars: { name: string; value: string; host: string; hostOnly: boolean; domain: string | null }[] = [];
  return {
    store(fromHost: string, setCookie: string) {
      const [pair = '', ...attrs] = setCookie.split(';').map((s) => s.trim());
      const eq = pair.indexOf('=');
      const domain =
        attrs
          .find((a) => /^domain=/i.test(a))
          ?.slice(7)
          .replace(/^\./, '') ?? null;
      jars.push({
        name: pair.slice(0, eq),
        value: pair.slice(eq + 1),
        host: fromHost,
        hostOnly: domain === null,
        domain,
      });
    },
    /** The names of the cookies a browser would send to `host` (the port is not part of the match). */
    sentTo(host: string): string[] {
      return jars
        .filter((c) => (c.hostOnly ? c.host === host : host === c.domain || host.endsWith(`.${c.domain}`)))
        .map((c) => c.name);
    },
  };
}

describe('the session cookie belongs to the Cockpit’s own name and no other', () => {
  async function pairedCookie(secure = false) {
    const auth = testLocalAuth({ unpaired: true, autoConfirm: true });
    const { get } = build({ auth });
    const { code } = auth.mintPairCode();
    const r = await get(`/api/v1/session/pair?code=${code}`, `${COCKPIT_HOST}:7700`, {
      ...NAVIGATE,
      ...(secure && { 'x-forwarded-proto': 'https' }),
    });
    return { setCookie: r.headers.get('set-cookie') ?? '', get, auth };
  }

  it('is HttpOnly, SameSite=Strict, Path=/ and has no Domain', async () => {
    const { setCookie } = await pairedCookie();
    const attrs = setCookie.split(';').map((s) => s.trim().toLowerCase());
    expect(attrs[0]).toMatch(/^ancile_session_7700=[A-Za-z0-9_-]{43}$/);
    expect(attrs).toContain('httponly');
    expect(attrs).toContain('samesite=strict');
    expect(attrs).toContain('path=/');
    expect(attrs.some((a) => a.startsWith('domain'))).toBe(false);
    // Plain http: a __Host- prefix is not allowed there, so none is used.
    expect(attrs).not.toContain('secure');
    expect(setCookie.startsWith('__Host-')).toBe(false);
  });

  it('over https takes the __Host- prefix, Secure and Path=/, still with no Domain', async () => {
    const { setCookie } = await pairedCookie(true);
    const attrs = setCookie.split(';').map((s) => s.trim().toLowerCase());
    expect(setCookie.startsWith('__Host-ancile_session_7700=')).toBe(true);
    expect(attrs).toContain('secure');
    expect(attrs).toContain('path=/');
    expect(attrs.some((a) => a.startsWith('domain'))).toBe(false);
  });

  it('is not sent to another port, another name on localhost or 127.0.0.1', async () => {
    const { setCookie } = await pairedCookie();
    const jar = cookieJar();
    jar.store(COCKPIT_HOST, setCookie);
    // Every port of the Cockpit's own name gets it (ports are not part of a cookie's scope); nothing else does.
    expect(jar.sentTo(COCKPIT_HOST)).toEqual(['ancile_session_7700']);
    for (const other of [
      'localhost',
      '127.0.0.1',
      '[::1]',
      'evil.example',
      'zzzzzzzzzzzzzzzz.ancile.localhost',
      'ancile.localhost',
    ])
      expect(jar.sentTo(other), other).toEqual([]);
    // What the old arrangement did, for contrast: a cookie scoped to localhost reaches every app on every port of it.
    const old = cookieJar();
    old.store('localhost', 'ancile_session_7700=x; Path=/; HttpOnly; SameSite=Strict');
    expect(old.sentTo('localhost')).toEqual(['ancile_session_7700']);
    old.store('localhost', 'ancile_session_7700=x; Domain=localhost; Path=/');
    expect(old.sentTo('app.localhost')).toEqual(['ancile_session_7700']);
  });

  it('is accepted back on the Cockpit’s own name, and the pending one is no session', async () => {
    const { setCookie, get } = await pairedCookie();
    const cookie = setCookie.split(';')[0] as string;
    const ok = await get('/api/v1/session/paired', `${COCKPIT_HOST}:7700`, {
      ...BROWSER_FETCH,
      cookie,
      origin: `http://${COCKPIT_HOST}:7700`,
    });
    expect(ok.status).toBe(200);
  });
});

describe('pairing still needs a confirm, on the Cockpit’s own name', () => {
  it('a stranger’s code makes a request, not a session, until a paired browser says yes', async () => {
    const auth = testLocalAuth();
    const { get, app } = build({ auth });
    const own = (extra: Record<string, string> = {}) => ({
      ...BROWSER_FETCH,
      origin: `http://${COCKPIT_HOST}:7700`,
      ...extra,
    });
    const { code } = auth.mintPairCode({ userAgent: 'node' });
    const asked = await get(`/api/v1/session/pair?code=${code}`, `${COCKPIT_HOST}:7700`, {
      ...NAVIGATE,
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    });
    expect(asked.status).toBe(303);
    expect(asked.headers.get('location')).toBe('/?pairing=waiting');
    const pending = asked.headers.get('set-cookie') ?? '';
    expect(pending).toMatch(/^ancile_pending_7700=/);
    expect(pending).not.toMatch(/ancile_session/);
    const pendingPair = pending.split(';')[0] as string;
    // The pending cookie is no session: nothing opens with it.
    expect(
      (await get('/api/v1/session/paired', `${COCKPIT_HOST}:7700`, own({ cookie: pendingPair }))).status,
    ).toBe(401);
    const waiting = await get(
      '/api/v1/session/pair/status',
      `${COCKPIT_HOST}:7700`,
      own({ cookie: pendingPair }),
    );
    expect(((await waiting.json()) as { status: string }).status).toBe('waiting');
    expect(waiting.headers.get('set-cookie')).toBeNull();
    // A script with the key cannot confirm it: that is a paired browser's.
    const [request] = auth.pendingList();
    const confirmPath = `/api/v1/session/pairings/${request?.id}/confirm`;
    const asScript = await app.request(confirmPath, {
      method: 'POST',
      headers: { host: '127.0.0.1:7700', 'content-type': 'application/json', ...asKey },
      body: '{}',
    });
    expect(asScript.status).toBe(403);
    expect(await errorCode(asScript)).toBe('auth.browser_session_required');
    // The paired browser says yes, and only then does the waiting one get its session.
    const yes = await app.request(confirmPath, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headersFor(auth, { cookie: true, origin: COCKPIT_ORIGIN }),
      },
      body: '{}',
    });
    expect(yes.status).toBe(200);
    const done = await get(
      '/api/v1/session/pair/status',
      `${COCKPIT_HOST}:7700`,
      own({ cookie: pendingPair }),
    );
    expect(((await done.json()) as { status: string }).status).toBe('approved');
    const session = (
      done.headers.getSetCookie().find((c) => c.startsWith('ancile_session_7700=')) ?? ''
    ).split(';')[0] as string;
    expect(session).toMatch(/^ancile_session_7700=[A-Za-z0-9_-]{43}$/);
    expect(
      (await get('/api/v1/session/paired', `${COCKPIT_HOST}:7700`, own({ cookie: session }))).status,
    ).toBe(200);
  });
});

describe('nothing that answers a request is built without the gate', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '../../src', f), 'utf8');

  it('the host gate is the first thing every app runs, right after the trace id is made', () => {
    for (const f of ['app.ts', 'system/startup.ts']) {
      const text = src(f);
      const trace = text.indexOf("app.use('*', traceMiddleware());");
      const gate = text.indexOf("app.use('*', hostGate(");
      expect(trace, f).toBeGreaterThan(-1);
      expect(gate, f).toBeGreaterThan(trace);
      // Nothing is mounted between them, and no route comes before the gate.
      expect(text.slice(trace, gate), f).not.toMatch(/app\.(get|post|all|route)\(/);
    }
  });

  it('main.ts gives all three apps the policy it made, and builds no LocalAuth or policy of its own', () => {
    const main = src('main.ts');
    for (const call of ['bootRestore({', 'stoppedApp({', 'createApp({'])
      expect(main.slice(main.indexOf(call), main.indexOf(call) + 1500), call).toMatch(/\bhosts,/);
    expect(main).toMatch(/await startLocalAccess\(/);
    expect(main).not.toMatch(/new (LocalAuth|HostPolicy)\(/);
  });

  it('the dev server keeps the browser’s Host on the way to Core, so Core sees the Cockpit’s own name', () => {
    const vite = readFileSync(join(import.meta.dirname, '../../../../apps/cockpit/vite.config.ts'), 'utf8');
    const proxies = /proxy:\s*\{([\s\S]*?)'\/testbed-cdn'/.exec(vite)?.[1] ?? '';
    expect(proxies).toMatch(/'\/api'/);
    expect(proxies).toMatch(/'\/internal'/);
    expect(proxies).not.toMatch(/changeOrigin/);
  });
});
describe('the name is the one Core made', () => {
  it('Core’s own origins list names the Cockpit on both ports and keeps the loopback ones scripts send', () => {
    const hosts = testHosts();
    const list = cockpitOrigins(undefined, [], hosts.cockpitOrigins([7700, 7701]));
    for (const port of [7700, 7701]) expect(list).toContain(`http://${COCKPIT_HOST}:${port}`);
    expect(list).toContain('http://localhost:7701');
    expect(list.some((o) => o.includes('evil'))).toBe(false);
    expect(hosts.classify(`${COCKPIT_HOST}:7700`).kind).toBe('cockpit');
    expect(hosts.classify('localhost:7700').kind).toBe('loopback');
  });

  it('SCRIPT credentials are a bearer key and nothing else, so a script never needs the Cockpit’s name', () => {
    expect(Object.keys(headersFor(testLocalAuth(), SCRIPT))).toEqual(['authorization']);
  });
});
