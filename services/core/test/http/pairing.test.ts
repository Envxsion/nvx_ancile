/**
 * A key holder is not a browser. The install key is a script's proof: it reads and works. A browser's session is a
 * random token Core hands out when a person confirms a pairing, kept only as a hash, so no program that read the key
 * (a file) can make one, compute one or ask for one without a click from the person. Each test here fails if the
 * check it names is taken out.
 */
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryGuardLedger } from '../../src/guard/ledger';
import { requestGuard } from '../../src/http/guard';
import { readHostSecret } from '../../src/http/hostPipe';
import {
  autoPairAllowed,
  browserName,
  FileSessionStore,
  LocalAuth,
  MemorySessionStore,
  pairedBrowsersPath,
} from '../../src/http/localAuth';
import { pairingRoutes } from '../../src/http/pairing';
import { sessionEvents } from '../../src/http/sessionEvents';
import { errorHandler } from '../../src/obs/errors';
import { browserCookie, COCKPIT_ORIGIN, LOCAL_KEY, LOCAL_PORT, testLocalAuth } from '../support/local';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ancile-pairing-'));
  dirs.push(d);
  return d;
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** What the session cookie used to be: made from the install key, so any program that read the key could make it. */
const oldCookie = (key = LOCAL_KEY) =>
  createHmac('sha256', key).update('ancile.browser-session.v1').digest('base64url');

/** The guard and the pairing routes in front of two routes: one any caller may reach, one that decides what agents may do. */
function appFor(auth: LocalAuth) {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use('*', requestGuard({ origins: [COCKPIT_ORIGIN], auth }));
  api.route('/', pairingRoutes(auth));
  api.get('/threads', (c) => c.json({ ok: true }));
  api.get('/approvals', (c) => c.json({ owner: c.get('owner') !== undefined }));
  app.route('/api/v1', api);
  return {
    app,
    call: (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
      app.request(`/api/v1${path}`, {
        method,
        headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
  };
}

const KEY = { authorization: `Bearer ${LOCAL_KEY}` };
const cookieOf = (res: Response, name: string) =>
  (res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? '').split(';')[0] ?? '';
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error;

/** A browser that redeems a code: its pending cookie and the request it made. */
async function redeem(call: ReturnType<typeof appFor>['call'], headers: Record<string, string> = {}) {
  const { code } = (await (await call('POST', '/session/pair-codes', KEY)).json()) as { code: string };
  const res = await call('GET', `/session/pair?code=${encodeURIComponent(code)}`, {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36',
    ...headers,
  });
  return { res, pending: cookieOf(res, `ancile_pending_${LOCAL_PORT}`) };
}

describe('a program that holds the install key cannot become a browser', () => {
  it('is refused with the old kind of cookie, made from the key, on every kind of route', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const cookie = `ancile_session_${LOCAL_PORT}=${oldCookie()}`;
    for (const [method, path] of [
      ['GET', '/threads'],
      ['GET', '/approvals'],
      ['POST', '/approvals/apr_1'],
      ['PUT', '/permissions/preset'],
    ] as const) {
      const res = await call(
        method,
        path,
        { cookie, origin: COCKPIT_ORIGIN },
        method === 'GET' ? undefined : {},
      );
      expect(res.status, `${method} ${path}`).toBe(401);
      expect((await errorOf(res)).code, `${method} ${path}`).toBe('auth.session_replaced');
    }
  });

  it('does not take that cookie even when it comes with the key (the key keeps its own access, nothing more)', async () => {
    const { call } = appFor(testLocalAuth());
    const withKey = { ...KEY, cookie: `ancile_session_${LOCAL_PORT}=${oldCookie()}`, origin: COCKPIT_ORIGIN };
    expect((await call('GET', '/threads', withKey)).status).toBe(200);
    const owner = await call('GET', '/approvals', withKey);
    expect(owner.status).toBe(403);
    expect((await errorOf(owner)).code).toBe('auth.browser_session_required');
  });

  it('gets only a waiting request from a code, and a waiting request opens nothing', async () => {
    const { call } = appFor(testLocalAuth());
    const { res, pending } = await redeem(call);
    expect(res.headers.getSetCookie().some((c) => c.startsWith('ancile_session_'))).toBe(false);
    expect(pending).toMatch(/^ancile_pending_7700=[A-Za-z0-9_-]{43}$/);
    for (const headers of [{ cookie: pending }, { cookie: pending, origin: COCKPIT_ORIGIN }] as Record<
      string,
      string
    >[]) {
      expect((await call('GET', '/threads', headers)).status).toBe(401);
      expect((await call('GET', '/approvals', headers)).status).toBe(401);
    }
    // With the key too, it is still only the key's access.
    const owner = await call('GET', '/approvals', { ...KEY, cookie: pending, origin: COCKPIT_ORIGIN });
    expect(owner.status).toBe(403);
  });

  it('cannot confirm its own request: not with the key, not with the pending cookie, not with a forged Origin', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const { pending } = await redeem(call);
    const id = auth.pendingList()[0]?.id ?? '';
    const confirm = `/session/pairings/${id}/confirm`;
    expect((await call('POST', confirm, KEY, {})).status).toBe(403);
    expect((await call('POST', confirm, { ...KEY, origin: COCKPIT_ORIGIN }, {})).status).toBe(403);
    expect((await call('POST', confirm, { cookie: pending, origin: COCKPIT_ORIGIN }, {})).status).toBe(401);
    expect((await call('GET', '/session/pairings', KEY)).status).toBe(403);
    expect(auth.anyPaired()).toBe(true); // the test's own browser, and no more than that
    expect(auth.sessionList(null).map((s) => s.name)).toEqual(['A test browser']);
  });

  it('is the only way to a session: nothing but pairing (and a test) makes one', () => {
    const src = join(import.meta.dirname, '../../src');
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && /\.issueSession\(/.test(readFileSync(p, 'utf8')))
          users.push(p.slice(src.length + 1).replace(/\\/g, '/'));
      }
    };
    walk(src);
    // localAuth.ts makes them itself (its own confirm and desktop pairing); no route, job or tool calls it.
    expect(users).toEqual(['http/localAuth.ts']);
    expect(readFileSync(join(src, 'http/localAuth.ts'), 'utf8')).toContain('issueSession(');
  });
});

describe('a session is a random token that Core keeps only as a hash', () => {
  it('is 32 random bytes or more, different each time, and is not made from the key', () => {
    const auth = testLocalAuth({ unpaired: true });
    const a = auth.issueSession('confirmed', 'One').token;
    const b = auth.issueSession('confirmed', 'Two').token;
    expect(Buffer.from(a, 'base64url').length).toBeGreaterThanOrEqual(32);
    expect(a).not.toBe(b);
    for (const t of [a, b]) {
      expect(t).not.toBe(oldCookie());
      expect(t).not.toContain(LOCAL_KEY);
    }
    // Another install, with the same key, makes other tokens and takes none of these.
    const other = testLocalAuth({ unpaired: true });
    expect(other.inspect({ cookie: `ancile_session_${LOCAL_PORT}=${a}` }).cookie).toBe(false);
  });

  it('is on disk as a hash only, in a file that is not the install key, and survives a restart', () => {
    const dir = tmp();
    const path = pairedBrowsersPath(dir);
    const first = new LocalAuth({ key: LOCAL_KEY, port: LOCAL_PORT, store: new FileSessionStore(path) });
    const { token, session } = first.issueSession('confirmed', 'Chrome on Windows');
    const text = readFileSync(path, 'utf8');
    expect(text).not.toContain(token);
    expect(text).toContain(sha(token));
    expect(text).toContain(session.id);
    expect(readdirSync(dir)).toEqual(['paired-browsers.json']);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    const again = new LocalAuth({ key: LOCAL_KEY, port: LOCAL_PORT, store: new FileSessionStore(path) });
    expect(again.inspect({ cookie: `ancile_session_${LOCAL_PORT}=${token}` })).toMatchObject({
      cookie: true,
      sessionId: session.id,
    });
    expect(again.inspect({ cookie: `ancile_session_${LOCAL_PORT}=${token}x` }).cookie).toBe(false);
  });

  it('is forgotten after the 400 days its cookie lasts, and a damaged list means everyone pairs again', () => {
    const dir = tmp();
    const path = pairedBrowsersPath(dir);
    let now = 1_000_000_000_000;
    const first = new LocalAuth({
      key: LOCAL_KEY,
      port: LOCAL_PORT,
      store: new FileSessionStore(path),
      now: () => now,
    });
    const { token } = first.issueSession('confirmed', 'Old');
    now += 399 * 24 * 3600 * 1000;
    expect(
      new LocalAuth({
        key: LOCAL_KEY,
        port: LOCAL_PORT,
        store: new FileSessionStore(path),
        now: () => now,
      }).anyPaired(),
    ).toBe(true);
    now += 2 * 24 * 3600 * 1000;
    const late = new LocalAuth({
      key: LOCAL_KEY,
      port: LOCAL_PORT,
      store: new FileSessionStore(path),
      now: () => now,
    });
    expect(late.inspect({ cookie: `ancile_session_${LOCAL_PORT}=${token}` }).cookie).toBe(false);
    // A file that is not a list.
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{ not json');
    const told: string[] = [];
    expect(new FileSessionStore(bad, (m) => told.push(m)).load()).toEqual([]);
    expect(told).toHaveLength(1);
  });

  it('is compared against every stored hash in constant time', () => {
    const text = readFileSync(join(import.meta.dirname, '../../src/http/localAuth.ts'), 'utf8');
    expect(text).toContain('timingSafeEqual(a, b)');
    // The token itself is never compared with `===`: only its hash goes through `same`.
    expect(text).not.toMatch(/token\s*===|===\s*token/);
  });
});

describe('a paired browser answers a waiting request', () => {
  it('shows who asks in words, and confirms it over HTTP: the new browser then gets its own session', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const mine = { cookie: browserCookie(auth), origin: COCKPIT_ORIGIN };
    const mint = await call('POST', '/session/pair-codes', { ...KEY, 'user-agent': 'python-requests/2.31' });
    const { code } = (await mint.json()) as { code: string };
    const res = await call('GET', `/session/pair?code=${code}`, {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
      host: 'localhost:7701',
    });
    const pending = cookieOf(res, `ancile_pending_${LOCAL_PORT}`);
    const listed = await call('GET', '/session/pairings', mine);
    const items = ((await listed.json()) as { items: Record<string, string>[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      browser: 'Chrome on Windows',
      asked_by: 'python-requests/2.31',
      address: 'localhost:7701',
    });
    expect(items[0]?.match_code).toMatch(/^\d{4}$/);
    const status = await call('GET', '/session/pair/status', { cookie: pending });
    expect(await status.json()).toMatchObject({ status: 'waiting', match_code: items[0]?.match_code });
    const confirmed = await call('POST', `/session/pairings/${items[0]?.id}/confirm`, mine, {});
    expect(confirmed.status).toBe(200);
    const done = await call('GET', '/session/pair/status', { cookie: pending });
    const cookie = cookieOf(done, `ancile_session_${LOCAL_PORT}`);
    expect(cookie).toMatch(/^ancile_session_7700=[A-Za-z0-9_-]{43}$/);
    expect((await call('GET', '/threads', { cookie })).status).toBe(200);
    expect(auth.sessionList(null).map((s) => [s.name, s.how])).toContainEqual([
      'Chrome on Windows',
      'confirmed',
    ]);
    // A request that is gone is said to be gone.
    const again = await call('POST', `/session/pairings/${items[0]?.id}/confirm`, mine, {});
    expect(again.status).toBe(404);
    expect((await errorOf(again)).code).toBe('pairing.not_found');
  });
  it('lets Decline end it: no session, and the new browser is told', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const { pending } = await redeem(call);
    const before = auth.sessionList(null).length;
    const declined = await call(
      'POST',
      `/session/pairings/${auth.pendingList()[0]?.id}/decline`,
      { cookie: browserCookie(auth), origin: COCKPIT_ORIGIN },
      {},
    );
    expect(declined.status).toBe(200);
    const status = await call('GET', '/session/pair/status', { cookie: pending });
    expect(await status.json()).toMatchObject({ status: 'declined' });
    expect(cookieOf(status, `ancile_session_${LOCAL_PORT}`)).toBe('');
    expect(auth.sessionList(null)).toHaveLength(before);
    expect(auth.pendingList()).toEqual([]);
  });

  it('lets a request wait two minutes and no longer, and keeps no more than five waiting', async () => {
    let now = 1_000_000;
    const auth = testLocalAuth({ now: () => now, unpaired: true });
    const { call } = appFor(auth);
    const { pending } = await redeem(call);
    const id = auth.pendingList()[0]?.id ?? '';
    now += 119_000;
    expect(auth.pendingList()).toHaveLength(1);
    now += 2_000;
    expect(auth.confirm(id, 'terminal')).toBeNull();
    expect(auth.pendingList()).toEqual([]);
    expect(await (await call('GET', '/session/pair/status', { cookie: pending })).json()).toMatchObject({
      status: 'expired',
    });
    // The sixth waiting request is turned away, and says so.
    for (let i = 0; i < 5; i++)
      expect((await redeem(call)).res.headers.get('location')).toBe('/?pairing=waiting');
    const sixth = await redeem(call);
    expect(sixth.res.headers.get('location')).toBe('/?pair=busy');
    expect(sixth.res.headers.get('set-cookie')).toBeNull();
    expect(auth.pendingList()).toHaveLength(5);
  });

  it('takes a confirm only from a browser session with an Origin, over HTTP', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    await redeem(call);
    const id = auth.pendingList()[0]?.id ?? '';
    const path = `/session/pairings/${id}/confirm`;
    expect((await call('POST', path, { origin: COCKPIT_ORIGIN }, {})).status).toBe(401);
    // A cookie with no Origin is a script that borrowed one.
    expect((await call('POST', path, { cookie: browserCookie(auth) }, {})).status).toBe(403);
    expect(auth.pendingList()).toHaveLength(1);
    expect(
      (await call('POST', path, { cookie: browserCookie(auth), origin: COCKPIT_ORIGIN }, {})).status,
    ).toBe(200);
  });
});
describe('the terminal confirms only while nothing is paired', () => {
  it('lists and confirms with the key on an install nobody has paired, and the browser then gets its session', async () => {
    const auth = testLocalAuth({ unpaired: true });
    const { call } = appFor(auth);
    const { pending } = await redeem(call);
    const listed = await call('GET', '/session/terminal-pairings', KEY);
    expect(listed.status).toBe(200);
    const id = ((await listed.json()) as { items: { id: string }[] }).items[0]?.id ?? '';
    expect((await call('POST', `/session/terminal-pairings/${id}/confirm`, KEY, {})).status).toBe(200);
    const done = await call('GET', '/session/pair/status', { cookie: pending });
    const cookie = cookieOf(done, `ancile_session_${LOCAL_PORT}`);
    expect((await call('GET', '/threads', { cookie })).status).toBe(200);
    expect(auth.sessionList(null)[0]?.how).toBe('terminal');
  });

  it('turns the key away once any browser is paired: the confirm is that browser’s', async () => {
    const auth = testLocalAuth(); // one browser is paired
    const { call } = appFor(auth);
    await redeem(call);
    const id = auth.pendingList()[0]?.id ?? '';
    for (const [method, path] of [
      ['GET', '/session/terminal-pairings'],
      ['POST', `/session/terminal-pairings/${id}/confirm`],
      ['POST', `/session/terminal-pairings/${id}/decline`],
    ] as const) {
      const res = await call(method, path, KEY, method === 'GET' ? undefined : {});
      expect(res.status, path).toBe(403);
      expect((await errorOf(res)).code).toBe('auth.pairing_in_browser');
    }
    expect(auth.pendingList()).toHaveLength(1);
  });

  it('is the key’s alone: a cookie or nothing does not reach it, and removing the last browser opens it again', async () => {
    const auth = testLocalAuth({ unpaired: true });
    const { call } = appFor(auth);
    expect((await call('GET', '/session/terminal-pairings', {})).status).toBe(401);
    expect((await call('GET', '/session/terminal-pairings', { origin: COCKPIT_ORIGIN })).status).toBe(401);
    const { session } = auth.issueSession('confirmed', 'The only one');
    expect((await call('GET', '/session/terminal-pairings', KEY)).status).toBe(403);
    auth.remove(session.id);
    expect((await call('GET', '/session/terminal-pairings', KEY)).status).toBe(200);
  });
});

describe('the desktop pairs its own window with a secret from its launcher, not the key', () => {
  const secret = 'S'.repeat(43);

  it('gets a code only with the secret, and the code makes a session at once, with no confirm', async () => {
    const auth = testLocalAuth({ unpaired: true });
    auth.setHostSecret(secret);
    const { call } = appFor(auth);
    for (const headers of [
      {},
      KEY,
      { authorization: `Bearer ${'x'.repeat(43)}` },
      { authorization: secret },
    ]) {
      expect((await call('POST', '/session/host-pair-codes', headers)).status).toBe(401);
    }
    const minted = await call('POST', '/session/host-pair-codes', { authorization: `Bearer ${secret}` });
    expect(minted.status).toBe(201);
    const { code } = (await minted.json()) as { code: string };
    const res = await call('GET', `/session/pair?code=${code}&next=/notebooks`);
    expect(res.headers.get('location')).toBe('/notebooks');
    const cookie = cookieOf(res, `ancile_session_${LOCAL_PORT}`);
    expect((await call('GET', '/threads', { cookie })).status).toBe(200);
    expect(auth.sessionList(null)[0]).toMatchObject({ name: 'NVX Ancile desktop', how: 'desktop' });
    // The secret is not the key and not a session: it opens nothing else.
    expect((await call('GET', '/threads', { authorization: `Bearer ${secret}` })).status).toBe(401);
  });

  it('is refused when no secret was ever handed over, even one that looks right', async () => {
    const { call } = appFor(testLocalAuth({ unpaired: true }));
    expect(
      (await call('POST', '/session/host-pair-codes', { authorization: `Bearer ${secret}` })).status,
    ).toBe(401);
  });

  it('has one window at a time: pairing it again takes the earlier cookie away', async () => {
    const auth = testLocalAuth({ unpaired: true });
    auth.setHostSecret(secret);
    const { call } = appFor(auth);
    const pairOnce = async () => {
      const { code } = (await (
        await call('POST', '/session/host-pair-codes', { authorization: `Bearer ${secret}` })
      ).json()) as {
        code: string;
      };
      return cookieOf(await call('GET', `/session/pair?code=${code}`), `ancile_session_${LOCAL_PORT}`);
    };
    const first = await pairOnce();
    const second = await pairOnce();
    expect((await call('GET', '/threads', { cookie: first })).status).toBe(401);
    expect((await call('GET', '/threads', { cookie: second })).status).toBe(200);
    expect(auth.sessionList(null).filter((s) => s.how === 'desktop')).toHaveLength(1);
  });

  it('is read from one line of a pipe, and kept nowhere: not the environment, not a file', async () => {
    const before = { ...process.env };
    const dir = tmp();
    const input = new PassThrough();
    const read = readHostSecret(input);
    input.write(`${secret}\n`);
    expect(await read).toBe(secret);
    const auth = new LocalAuth({
      key: LOCAL_KEY,
      port: LOCAL_PORT,
      store: new FileSessionStore(pairedBrowsersPath(dir)),
    });
    auth.setHostSecret(secret);
    auth.issueSession('desktop', 'NVX Ancile desktop');
    expect(Object.values(process.env)).not.toContain(secret);
    expect(Object.keys(process.env).sort()).toEqual(Object.keys(before).sort());
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8')).not.toContain(secret);
    expect(auth.isHostSecret(secret)).toBe(true);
    expect(auth.isHostSecret(undefined)).toBe(false);
    expect(auth.isHostSecret(`${secret}x`)).toBe(false);
  });

  it('is taken only if it looks like a secret, and never waited for', async () => {
    for (const bad of [
      '',
      'short',
      'has space in it that is long enough to be a secret value',
      `${'a'.repeat(600)}`,
    ]) {
      const input = new PassThrough();
      const read = readHostSecret(input, 50);
      input.write(`${bad}\n`);
      expect(await read, bad).toBeNull();
    }
    const silent = new PassThrough();
    expect(await readHostSecret(silent, 30)).toBeNull();
    const closed = new PassThrough();
    const ended = readHostSecret(closed);
    closed.end(`${secret}\n`);
    expect(await ended).toBe(secret);
  });
});

describe('a browser can be taken off the list', () => {
  it('lists name, how, when paired and last seen, and marks the one asking', async () => {
    let now = 1_700_000_000_000;
    const auth = testLocalAuth({ now: () => now, unpaired: true });
    const mine = auth.issueSession('confirmed', 'Chrome on Windows');
    now += 5 * 60_000;
    auth.issueSession('terminal', 'Firefox on Linux');
    const { call } = appFor(auth);
    const cookie = `ancile_session_${LOCAL_PORT}=${mine.token}`;
    now += 90_000;
    const res = await call('GET', '/session/paired', { cookie });
    expect(res.status).toBe(200);
    const items = ((await res.json()) as { items: Record<string, unknown>[] }).items;
    expect(items.map((i) => [i.name, i.how, i.current])).toEqual([
      ['Firefox on Linux', 'terminal', false],
      ['Chrome on Windows', 'confirmed', true],
    ]);
    expect(items[1]?.paired_at).toBe(new Date(1_700_000_000_000).toISOString());
    // Last seen moves when the browser is used, and not on every request.
    expect(items[1]?.last_seen_at).toBe(new Date(now).toISOString());
    expect(JSON.stringify(items)).not.toContain(mine.token);
    expect(JSON.stringify(items)).not.toContain(sha(mine.token));
  });

  it('is the paired browser’s alone: a script with the key cannot read it or change it', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const id = auth.sessionList(null)[0]?.id ?? '';
    expect((await call('GET', '/session/paired', KEY)).status).toBe(403);
    expect((await call('DELETE', `/session/paired/${id}`, KEY)).status).toBe(403);
    expect((await call('DELETE', `/session/paired/${id}`, { ...KEY, origin: COCKPIT_ORIGIN })).status).toBe(
      403,
    );
    expect(auth.sessionList(null)).toHaveLength(1);
  });

  it('stops another browser’s cookie at once when it is removed', async () => {
    const auth = testLocalAuth();
    const { call } = appFor(auth);
    const me = auth.issueSession('confirmed', 'Mine');
    const other = auth.issueSession('confirmed', 'Theirs');
    const mine = { cookie: `ancile_session_${LOCAL_PORT}=${me.token}`, origin: COCKPIT_ORIGIN };
    const theirs = { cookie: `ancile_session_${LOCAL_PORT}=${other.token}` };
    expect((await call('GET', '/threads', theirs)).status).toBe(200);
    const gone = await call('DELETE', `/session/paired/${other.session.id}`, mine);
    expect(await gone.json()).toEqual({ removed: true, signed_out: false });
    expect(gone.headers.get('set-cookie')).toBeNull();
    expect((await call('GET', '/threads', theirs)).status).toBe(401);
    expect((await call('GET', '/threads', mine)).status).toBe(200);
    expect((await call('DELETE', `/session/paired/${other.session.id}`, mine)).status).toBe(404);
  });

  it('signs this browser out when it is the one removed: the cookie is cleared and stops working', async () => {
    const auth = testLocalAuth({ unpaired: true });
    const { call } = appFor(auth);
    const me = auth.issueSession('confirmed', 'Mine');
    const mine = { cookie: `ancile_session_${LOCAL_PORT}=${me.token}`, origin: COCKPIT_ORIGIN };
    const res = await call('DELETE', `/session/paired/${me.session.id}`, mine);
    expect(await res.json()).toEqual({ removed: true, signed_out: true });
    expect(res.headers.get('set-cookie')).toMatch(/^ancile_session_7700=;.*Max-Age=0/);
    expect((await call('GET', '/threads', mine)).status).toBe(401);
    expect(auth.anyPaired()).toBe(false);
  });
});

describe('every pairing, and every refused old cookie, is a ledger line and a notice', () => {
  function watched(now = () => 1_000_000) {
    const ledger = new MemoryGuardLedger();
    const notes: Record<string, unknown>[] = [];
    const bus = { publish: async (e: Record<string, unknown>) => void notes.push(e) };
    const auth = testLocalAuth({ now, unpaired: true });
    auth.observe(sessionEvents({ ledger, bus: bus as never }));
    return { auth, ledger, notes };
  }

  it('says a browser was paired, by name, and keeps a line without any token in it', () => {
    const { auth, ledger, notes } = watched();
    const { token } = auth.issueSession('confirmed', 'Chrome on Windows');
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({
      resource: 'session',
      kind: 'paired',
      label: 'Chrome on Windows',
    });
    expect(JSON.stringify(ledger.events)).not.toContain(token);
    expect(notes[0]).toMatchObject({ type: 'notification', title: 'A browser was paired' });
    // Whatever the person's notification settings say, it is shown.
    expect(notes[0]).not.toHaveProperty('category');
    expect(String(notes[0]?.body)).toContain('Paired browsers');
  });

  it('writes a line for the desktop and the test browser too, and a notice for neither', () => {
    const { auth, ledger, notes } = watched();
    auth.setHostSecret('H'.repeat(43));
    const { code } = auth.mintPairCode({ host: true });
    auth.redeemPairCode(code, {});
    expect(ledger.events.map((e) => e.label)).toEqual(['NVX Ancile desktop']);
    expect(notes).toEqual([]);
  });

  it('says a browser asked, and that it was taken off the list', () => {
    const { auth, ledger, notes } = watched();
    const { code } = auth.mintPairCode({ userAgent: 'curl/8.4.0' });
    auth.redeemPairCode(code, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14) Safari/605.1' });
    expect(notes.map((n) => n.title)).toEqual(['A browser asks to be paired']);
    expect(String(notes[0]?.body)).toContain('Safari on macOS');
    const { session } = auth.issueSession('confirmed', 'Safari on macOS');
    ledger.events.length = 0;
    auth.remove(session.id);
    expect(ledger.events[0]).toMatchObject({ kind: 'unpaired', label: 'Safari on macOS' });
  });

  it('refuses the old cookie, writes a line and a notice, and not a line for each of a flood', () => {
    let now = 1_000_000;
    const { auth, ledger, notes } = watched(() => now);
    const asked = { cookie: `ancile_session_${LOCAL_PORT}=${oldCookie()}` };
    for (let i = 0; i < 30; i++) expect(auth.inspect(asked)).toMatchObject({ cookie: false, legacy: true });
    expect(ledger.events).toHaveLength(1);
    expect(ledger.events[0]).toMatchObject({ resource: 'session', kind: 'old_cookie', count: 1 });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ level: 'warn', title: 'An old sign-in was refused' });
    expect(String(notes[0]?.body)).toContain('pnpm pair');
    now += 61_000;
    auth.inspect(asked);
    expect(ledger.events.map((e) => e.count)).toEqual([1, 30]);
    // A cookie that is merely wrong is not "old": nothing is written for it.
    auth.inspect({ cookie: `ancile_session_${LOCAL_PORT}=${'z'.repeat(43)}` });
    expect(ledger.events).toHaveLength(2);
  });

  it('holds what happened before anyone listened, and tells it when someone does', () => {
    const ledger = new MemoryGuardLedger();
    const auth = testLocalAuth({ unpaired: true });
    auth.issueSession('confirmed', 'Early');
    auth.observe(sessionEvents({ ledger }));
    expect(ledger.events.map((e) => e.label)).toEqual(['Early']);
  });
});

describe('a pairing that needs no confirm is for the test profile alone', () => {
  const e2e = { ANCILE_PROFILE: 'e2e', ANCILE_PORT: 7800, ANCILE_DATA_DIR: 'C:\\repo\\data\\e2e' };

  it('is allowed in the test profile, on its own port and in its own data folder', () => {
    expect(autoPairAllowed(e2e)).toBe(true);
    expect(autoPairAllowed({ ...e2e, ANCILE_DATA_DIR: '/repo/data/e2e/' })).toBe(true);
    expect(autoPairAllowed({ ...e2e, ANCILE_PORT: '8201' })).toBe(true);
  });

  it('cannot be switched on in the everyday profile, whatever else is set', () => {
    expect(autoPairAllowed({})).toBe(false);
    expect(autoPairAllowed({ ANCILE_PORT: 7700, ANCILE_DATA_DIR: '/repo/data' })).toBe(false);
    for (const wrong of [
      { ...e2e, ANCILE_PROFILE: undefined },
      { ...e2e, ANCILE_PROFILE: 'dev' },
      { ...e2e, ANCILE_PROFILE: 'perf' },
      { ...e2e, ANCILE_PROFILE: 'E2E' },
      { ...e2e, ANCILE_PORT: 7700 },
      { ...e2e, ANCILE_PORT: '7700' },
      { ...e2e, ANCILE_PORT: undefined, ANCILE_DATA_DIR: '/repo/data' },
      { ...e2e, ANCILE_DATA_DIR: '/repo/data' },
      { ...e2e, ANCILE_DATA_DIR: '/repo/data/e2e/inner' },
      { ...e2e, ANCILE_DATA_DIR: undefined },
      { ...e2e, ANCILE_RUNTIME: 'desktop' },
    ])
      expect(autoPairAllowed(wrong), JSON.stringify(wrong)).toBe(false);
  });

  it('is off in a LocalAuth unless Core says so, and Core says so only through autoPairAllowed', () => {
    const auth = testLocalAuth({ unpaired: true });
    const { code } = auth.mintPairCode();
    expect(auth.redeemPairCode(code, {})).toMatchObject({ kind: 'pending' });
    const on = testLocalAuth({ unpaired: true, autoConfirm: true });
    const second = on.mintPairCode();
    expect(on.redeemPairCode(second.code, { userAgent: 'Mozilla/5.0 Chrome/120 Safari/537' })).toMatchObject({
      kind: 'session',
    });
    expect(on.sessionList(null)[0]).toMatchObject({ how: 'test' });
    // The one place in Core that builds a LocalAuth hands it nothing but that function's answer.
    const src = join(import.meta.dirname, '../../src');
    const flagged: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && /autoConfirm:\s*\w+\(/.test(readFileSync(p, 'utf8')))
          flagged.push(p.slice(src.length + 1).replace(/\\/g, '/'));
      }
    };
    walk(src);
    expect(flagged).toEqual(['http/localSetup.ts']);
    expect(readFileSync(join(src, 'http/localSetup.ts'), 'utf8')).toMatch(/autoConfirm:\s*autoPairAllowed\(/);
    // ...and main.ts builds its LocalAuth only through that function.
    expect(readFileSync(join(src, 'main.ts'), 'utf8')).not.toMatch(/new LocalAuth\(/);
  });
});

describe('what a browser is called', () => {
  it('is the browser and the system in plain words, and never the header itself', () => {
    expect(
      browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'),
    ).toBe('Chrome on Windows');
    expect(
      browserName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36 Edg/120'),
    ).toBe('Edge on Windows');
    expect(
      browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/605 Version/17 Safari/605'),
    ).toBe('Safari on macOS');
    expect(browserName('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0')).toBe(
      'Firefox on Linux',
    );
    expect(browserName(undefined)).toBe('A browser that did not say what it is');
    expect(browserName('node')).toBe('A browser');
  });

  it('keeps its pairing store in memory when told to, so a test never touches the data folder', () => {
    const store = new MemorySessionStore();
    const auth = new LocalAuth({ key: LOCAL_KEY, port: LOCAL_PORT, store });
    auth.issueSession('confirmed', 'x');
    expect(store.load()).toHaveLength(1);
    expect(existsSync(join(tmpdir(), 'paired-browsers.json'))).toBe(false);
  });
});
