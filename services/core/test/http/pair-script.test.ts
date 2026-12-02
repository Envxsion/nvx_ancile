/**
 * `pnpm pair` and the dev scripts (scripts/local-api.mjs) against a real HTTP
 * server running Core's app: the script asks for a one-time code with the
 * install key, the address it builds spends the code, and the cookie that comes
 * back is the browser's way in. Also: a stranger on the same machine gets
 * nothing from the same server.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';
import { type Harness, harness, LOCAL_KEY } from '../support/harness';
import { browserCookie, COCKPIT_ORIGIN } from '../support/local';

interface LocalApi {
  pairUrl(o: { coreUrl: string; key: string; where?: string; next?: string }): Promise<string>;
  confirmInTerminal(o: {
    coreUrl: string;
    key: string;
    ask: (r: { id: string; match_code: string; browser: string }) => Promise<boolean>;
    waitMs?: number;
  }): Promise<string>;
  sessionHeaders(o: {
    coreUrl: string;
    key: string;
    origin: string;
    waitMs?: number;
    log?: (m: string) => void;
  }): Promise<{ cookie: string; origin: string }>;
  readKeyFile(file: string): string | null;
  keyFileIn(dir: string): string;
}
const script = (await import(
  pathToFileURL(join(import.meta.dirname, '../../../../scripts/local-api.mjs')).href
)) as LocalApi;

let h: Harness;
let server: ReturnType<typeof serve> | undefined;
const dirs: string[] = [];
afterEach(async () => {
  server?.close();
  server = undefined;
  await h?.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function listen(): Promise<string> {
  h = await harness();
  const s = serve({ fetch: h.app.fetch, hostname: '127.0.0.1', port: 0 });
  server = s;
  await new Promise((r) => s.once('listening', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

describe('scripts/local-api.mjs', () => {
  it('reads the key from its file and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ancile-script-'));
    dirs.push(dir);
    const file = script.keyFileIn(dir);
    expect(script.readKeyFile(file)).toBeNull();
    writeFileSync(file, 'garbage');
    expect(script.readKeyFile(file)).toBeNull();
    writeFileSync(file, `${LOCAL_KEY}\n`);
    expect(script.readKeyFile(file)).toBe(LOCAL_KEY);
  });

  it('starts a pairing: a one-time address, a waiting request that is no session, and no key in the address', async () => {
    const core = await listen();
    const url = await script.pairUrl({ coreUrl: core, key: LOCAL_KEY, where: core, next: '/notebooks' });
    expect(url).not.toContain(LOCAL_KEY);
    expect(new URL(url).pathname).toBe('/api/v1/session/pair');

    const asked = await fetch(url, { redirect: 'manual' });
    expect(asked.status).toBe(303);
    expect(asked.headers.get('location')).toBe('/?pairing=waiting');
    const cookies = asked.headers.getSetCookie().map((c) => c.split(';')[0] ?? '');
    expect(cookies.some((c) => c.startsWith('ancile_session_'))).toBe(false);
    const pending = cookies.find((c) => c.startsWith('ancile_pending_7700=')) ?? '';
    expect(pending).not.toBe('');
    // Waiting is not being paired: the browser with only its pending cookie, and a stranger with nothing, cannot read.
    expect((await fetch(`${core}/api/v1/threads`, { headers: { cookie: pending } })).status).toBe(401);
    expect((await fetch(`${core}/api/v1/threads`)).status).toBe(401);

    // A window that is already paired confirms it; then the waiting browser is given its own session.
    const mine = {
      cookie: browserCookie(h.localAuth),
      origin: COCKPIT_ORIGIN,
      'content-type': 'application/json',
    };
    const list = (await (await fetch(`${core}/api/v1/session/pairings`, { headers: mine })).json()) as {
      items: { id: string }[];
    };
    const confirmed = await fetch(`${core}/api/v1/session/pairings/${list.items[0]?.id}/confirm`, {
      method: 'POST',
      headers: mine,
      body: '{}',
    });
    expect(confirmed.status).toBe(200);
    const status = await fetch(`${core}/api/v1/session/pair/status`, { headers: { cookie: pending } });
    expect(await status.json()).toMatchObject({ status: 'approved', next: '/notebooks' });
    const session = status.headers.getSetCookie().find((c) => c.startsWith('ancile_session_7700=')) ?? '';
    expect(
      (await fetch(`${core}/api/v1/threads`, { headers: { cookie: session.split(';')[0] ?? '' } })).status,
    ).toBe(200);
    // The address works once.
    const again = await fetch(url, { redirect: 'manual' });
    expect(again.headers.get('location')).toBe('/?pair=failed');
    expect(again.headers.get('set-cookie')).toBeNull();
  });

  it('confirms in the terminal only on an install nobody has paired, and says so once someone has', async () => {
    const core = await listen();
    // A browser is paired: the terminal is told to answer there.
    expect(
      await script.confirmInTerminal({ coreUrl: core, key: LOCAL_KEY, ask: async () => true, waitMs: 3_000 }),
    ).toBe('in-browser');
    // Nothing is paired: a request from `pnpm pair` is answered in this terminal.
    for (const s of h.localAuth.sessionList(null)) h.localAuth.remove(s.id);
    const url = await script.pairUrl({ coreUrl: core, key: LOCAL_KEY, where: core });
    const asked = await fetch(url, { redirect: 'manual' });
    const pending =
      asked.headers
        .getSetCookie()
        .find((c) => c.startsWith('ancile_pending_'))
        ?.split(';')[0] ?? '';
    const seen: string[] = [];
    const outcome = await script.confirmInTerminal({
      coreUrl: core,
      key: LOCAL_KEY,
      ask: async (r) => {
        seen.push(r.match_code);
        return true;
      },
      waitMs: 5_000,
    });
    expect(outcome).toBe('confirmed');
    expect(seen[0]).toMatch(/^\d{4}$/);
    const status = await fetch(`${core}/api/v1/session/pair/status`, { headers: { cookie: pending } });
    expect(((await status.json()) as { status: string }).status).toBe('approved');
  });

  it('gives a script a session on a fresh install, and waits for a paired window otherwise, saying so', async () => {
    const core = await listen();
    // A browser is paired and nobody answers: the script says what to do, then gives up.
    const said: string[] = [];
    await expect(
      script.sessionHeaders({
        coreUrl: core,
        key: LOCAL_KEY,
        origin: COCKPIT_ORIGIN,
        waitMs: 1_500,
        log: (m) => said.push(m),
      }),
    ).rejects.toThrow(/Nobody confirmed/);
    expect(said.join(' ')).toMatch(/Confirm it in NVX Ancile/);
    // Nothing is paired: this terminal answers for the script that runs in it.
    for (const s of h.localAuth.sessionList(null)) h.localAuth.remove(s.id);
    const got = await script.sessionHeaders({
      coreUrl: core,
      key: LOCAL_KEY,
      origin: COCKPIT_ORIGIN,
      waitMs: 8_000,
    });
    expect(got.cookie).toMatch(/^ancile_session_7700=/);
    expect((await fetch(`${core}/api/v1/threads`, { headers: { cookie: got.cookie } })).status).toBe(200);
  });
  it('says what is wrong when Core does not accept the key, and never repeats it', async () => {
    const core = await listen();
    const wrong = 'W'.repeat(43);
    const err = await script.pairUrl({ coreUrl: core, key: wrong }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/did not accept the install key/);
    expect((err as Error).message).not.toContain(wrong);
  });

  it('says Core is not running when nothing answers', async () => {
    const err = await script
      .pairUrl({ coreUrl: 'http://127.0.0.1:9', key: LOCAL_KEY })
      .catch((e: Error) => e);
    expect((err as Error).message).toMatch(/not answering/);
  });
});
