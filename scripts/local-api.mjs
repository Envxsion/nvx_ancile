/**
 * ------------------------------------------------------------------
 *  Title    |  The install key, for scripts
 *  Ref      |  docs/api.md (Calling the API)
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Core's /api/v1 answers only the owner: a script with the
 *           |  install key, or a browser paired with it. This is how a
 *           |  script in this checkout finds the key of the profile it
 *           |  talks to, calls Core with it, and pairs a browser.
 *  How      |  The key is the file local-api.key in the profile's data
 *           |  folder (data/ for `pnpm start`, data/e2e/ for
 *           |  `pnpm start:e2e`). readLocalKey() reads it;
 *           |  localHeaders() is the Authorization header; pairUrl()
 *           |  asks Core for a one-time code and returns the address
 *           |  that starts a pairing; openBrowser() opens it. The key
 *           |  is a script's proof, never a browser's: a pairing becomes
 *           |  a session when someone confirms it, in a window that is
 *           |  already paired or, while none is, here in the terminal
 *           |  (confirmInTerminal). Nothing here prints the key or a code.
 *           |  A browser is opened on the Cockpit's own host name, never on
 *           |  localhost: cockpitAddress() swaps it in, and ensureCockpitLabel()
 *           |  makes the label once per data folder (cockpit-host, the same
 *           |  file Core reads: packages/contracts/src/cockpit-host.ts).
 *  Note     |  No dependencies on purpose (it runs before `pnpm i`).
 *           |  A child process is handed the key's FILE, never its
 *           |  value: environments are copied and logged, files are not.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

export const LOCAL_KEY_FILE = 'local-api.key';
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** Where this profile's key is: <data folder>/local-api.key. */
export const keyFileIn = (dataDir) => join(dataDir, LOCAL_KEY_FILE);

/** The key in a file, or null when there is none (Core has not started on this data folder yet). */
export function readKeyFile(file) {
  if (!existsSync(file)) return null;
  const key = readFileSync(file, 'utf8').trim();
  return KEY_SHAPE.test(key) ? key : null;
}

/** The file in the data folder that names the Cockpit's own host name (packages/contracts/src/cockpit-host.ts). */
export const COCKPIT_HOST_FILE = 'cockpit-host';
const COCKPIT_LABEL = /^[a-z0-9]{16}$/;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** `<label>.ancile.localhost`: where a browser is opened and paired. Cookies belong to a name, so never `localhost`. */
export const cockpitHostName = (label) => `${label}.ancile.localhost`;

/** The label in a data folder, or null (Core has not made it; or the file is not a label). */
export function readCockpitLabel(dataDir) {
  try {
    const label = readFileSync(join(dataDir, COCKPIT_HOST_FILE), 'utf8').trim();
    return COCKPIT_LABEL.test(label) ? label : null;
  } catch {
    return null;
  }
}

/** 80 random bits as 16 characters of a 32-letter alphabet (5 bits each): the same arithmetic as Core's and the desktop's. */
export function cockpitLabelFrom(bytes) {
  let bits = 0;
  let value = 0;
  let label = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      label += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return label;
}

/**
 * The label for a data folder: read it, or make it (16 random characters, written whole under a temporary name and
 * linked into place, so a starter that races Core ends with the same one). Core reads the same file.
 */
export function ensureCockpitLabel(dataDir) {
  const existing = readCockpitLabel(dataDir);
  if (existing) return existing;
  mkdirSync(dataDir, { recursive: true });
  const label = cockpitLabelFrom(randomBytes(10));
  const path = join(dataDir, COCKPIT_HOST_FILE);
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${label}\n`, { mode: 0o600, flag: 'wx' });
  try {
    try {
      linkSync(tmp, path);
    } catch (e) {
      // Someone made it first: theirs. A file that is not a label is replaced; so is a file system with no hard links.
      const theirs = e.code === 'EEXIST' ? readCockpitLabel(dataDir) : null;
      if (theirs) return theirs;
      renameSync(tmp, path);
    }
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* already moved into place */
    }
  }
  return label;
}

/**
 * `where` (an address on this computer) with its host swapped for the Cockpit's own name, same port, when it names
 * `localhost` or `127.0.0.1` and the data folder has a label. Anything else comes back as it was.
 */
export function cockpitAddress(where, dataDir) {
  const label = dataDir ? readCockpitLabel(dataDir) : null;
  if (!label) return where;
  const url = new URL(where);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return where;
  url.hostname = cockpitHostName(label);
  return url.toString();
}

/** The Authorization header that proves a script is the owner. */
export const bearer = (key) => ({ authorization: `Bearer ${key}` });

/** Why there is no key, in words for a person. */
export const noKeyHelp = (file) =>
  `There is no install key at ${file}. Core makes it the first time it starts: run pnpm start (or pnpm start:e2e for the test profile) and try again.`;

/**
 * A one-time code from Core and the address that spends it. `where` is the address the browser should
 * open (the Cockpit's dev address, or Core's own); the code is good for 60 seconds, once.
 */
export async function pairUrl({ coreUrl, key, where = coreUrl, next = '/', dataDir }) {
  let res;
  try {
    res = await fetch(`${coreUrl}/api/v1/session/pair-codes`, {
      method: 'POST',
      headers: bearer(key),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new Error(`Core is not answering at ${coreUrl}. Start it with pnpm start, then try again.`);
  }
  if (res.status === 401)
    throw new Error(
      'Core did not accept the install key. If Core was started before the key was replaced, restart it (pnpm stop, then pnpm start).',
    );
  if (!res.ok) throw new Error(`Core answered ${res.status} when asked for a pairing code.`);
  const { code } = await res.json();
  const url = new URL('/api/v1/session/pair', dataDir ? cockpitAddress(where, dataDir) : where);
  url.searchParams.set('code', code);
  if (next !== '/') url.searchParams.set('next', next);
  return url.toString();
}

const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0] ?? '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Confirm a waiting pairing from this terminal. Core lets the install key do it only while NO browser is
 * paired (a fresh install, or after the last one was removed); once one is, the confirm is that browser's and
 * Core says so (403). `ask(request)` decides each waiting request: true pairs it, false declines it. The
 * request has { id, match_code, browser, asked_by, address }, which are the words to show a person. sk may also
 * answer null, to leave a request alone (a script answers only the one it started).
 * Resolves to 'confirmed', 'declined', 'in-browser' (a browser is paired: answer there) or 'timeout'.
 */
export async function confirmInTerminal({ coreUrl, key, ask, waitMs = 120_000, signal }) {
  const seen = new Set();
  const until = Date.now() + waitMs;
  const call = (method, path) =>
    fetch(`${coreUrl}/api/v1/session/terminal-pairings${path}`, {
      method,
      headers: { ...bearer(key), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      ...(method === 'POST' ? { body: '{}' } : {}),
      signal: AbortSignal.timeout(5_000),
    });
  while (Date.now() < until && !signal?.aborted) {
    let res;
    try {
      res = await call('GET', '');
    } catch {
      await sleep(1_000);
      continue;
    }
    if (res.status === 403) return 'in-browser';
    if (res.ok) {
      for (const request of (await res.json()).items ?? []) {
        if (seen.has(request.id)) continue;
        seen.add(request.id);
        const yes = await ask(request);
        // null: not this one's to answer (another request is waiting too); leave it for whoever asked.
        if (yes === null) continue;
        const answered = await call(
          'POST',
          `/${encodeURIComponent(request.id)}/${yes ? 'confirm' : 'decline'}`,
        );
        if (answered.status === 403) return 'in-browser';
        return yes && answered.ok ? 'confirmed' : 'declined';
      }
    }
    await sleep(1_000);
  }
  return 'timeout';
}

/** Ask a yes or no in this terminal; only a typed y or yes is a yes. Ctrl+C still stops the script that asked. */
export async function askYesNo(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => {
    rl.close();
    if (process.listenerCount('SIGINT') > 0) process.emit('SIGINT');
    else process.exit(130);
  });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

/** The words that say who is asking, for a prompt in a terminal. Nothing in it is secret. */
export const describeRequest = (r) =>
  `${r.browser}${r.asked_by ? `, asked for by ${r.asked_by}` : ''}, at ${r.address}. Its code is ${r.match_code.slice(0, 2)} ${r.match_code.slice(2)}`;

/**
 * The headers of a paired browser, for a script that must do what only the paired browser may (finish
 * setup, which sets the permission preset; change a key; restore a backup). Pairs through the same one-time
 * code as `pnpm pair`, then returns `{ cookie, origin }` to send with the request. `origin` is one Core allows.
 * In the test profile a code is a session at once. Elsewhere it is a request that must be confirmed: here, in the
 * terminal, while nothing is paired; otherwise in the NVX Ancile window that is (this waits for that, and says so).
 */
export async function sessionHeaders({ coreUrl, key, origin, waitMs = 120_000, log = console.log }) {
  const res = await fetch(await pairUrl({ coreUrl, key }), {
    redirect: 'manual',
    signal: AbortSignal.timeout(5_000),
  });
  const done = (cookie) => ({ cookie, origin });
  const session = cookiesOf(res).find((c) => c.startsWith('ancile_session_'));
  if (res.status === 303 && session) return done(session);
  const pending = cookiesOf(res).find((c) => c.startsWith('ancile_pending_'));
  if (res.status !== 303 || !pending)
    throw new Error(`Core did not pair this script (it answered ${res.status}).`);
  // A fresh install: this terminal may confirm the request this script started, and only that one. Core refuses
  // once a browser is paired.
  const mine = await fetch(`${coreUrl}/api/v1/session/pair/status`, {
    headers: { cookie: pending },
    signal: AbortSignal.timeout(5_000),
  });
  const own = (await mine.json().catch(() => ({}))).match_code;
  const outcome = await confirmInTerminal({
    coreUrl,
    key,
    ask: async (r) => (r.match_code === own ? true : null),
    waitMs: 3_000,
  });
  if (outcome === 'in-browser')
    log('A pairing request is waiting. Confirm it in NVX Ancile, in the window that is already connected.');
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const status = await fetch(`${coreUrl}/api/v1/session/pair/status`, {
      headers: { cookie: pending },
      signal: AbortSignal.timeout(5_000),
    });
    const body = await status.json().catch(() => ({}));
    const got = cookiesOf(status).find((c) => c.startsWith('ancile_session_'));
    if (body.status === 'approved' && got) return done(got);
    if (body.status === 'declined') throw new Error('The pairing request was declined.');
    if (body.status === 'expired') throw new Error('The pairing request expired before it was confirmed.');
    await sleep(1_000);
  }
  throw new Error('Nobody confirmed the pairing request in time. Run it again and confirm it in NVX Ancile.');
}

/** Open an address in the default browser. Resolves to false when the system has no way to. */
export function openBrowser(url) {
  return new Promise((resolve) => {
    let child;
    try {
      if (process.platform === 'win32')
        // No shell in between, so nothing in the address is read as a command.
        child = spawn('rundll32', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore' });
      else if (process.platform === 'darwin') child = spawn('open', [url], { stdio: 'ignore' });
      else child = spawn('xdg-open', [url], { stdio: 'ignore' });
    } catch {
      resolve(false);
      return;
    }
    // Wait for the opener to hand the address over (it exits at once). Unref'ing it first let the script end
    // before 'exit' arrived, so the await never settled and Node exited 13 on Windows; the timer is the fallback.
    const giveUp = setTimeout(() => {
      child.unref();
      resolve(true);
    }, 10_000);
    child.on('error', () => {
      clearTimeout(giveUp);
      resolve(false);
    });
    child.on('exit', (code) => {
      clearTimeout(giveUp);
      resolve(code === 0);
    });
  });
}
