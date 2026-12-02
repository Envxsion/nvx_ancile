/**
 * ------------------------------------------------------------------
 *  Title    |  Local caller authentication
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core listens on localhost, so any process on the machine
 *           |  can reach /api/v1, including a command an agent runs
 *           |  through Ancile's own tools. Prove the caller is the
 *           |  owner before any route answers, reads included.
 *  How      |  An install key (32 random bytes, base64url) is made the
 *           |  first time Core starts and kept in Core's data folder as
 *           |  local-api.key, mode 0600. It is a script's proof:
 *           |  `Authorization: Bearer <key>` reads and works, and mints
 *           |  a one-time pairing code (60 s, single use). It is never
 *           |  a browser's, and no session is made from it.
 *           |  A browser's session is a random token, 32 bytes, made
 *           |  when a pairing is confirmed and handed to that browser
 *           |  as an HttpOnly, SameSite=Strict cookie. Core keeps only
 *           |  the token's hash (paired-browsers.json, beside the key)
 *           |  and compares in constant time. Redeeming a code makes
 *           |  a PENDING pairing; it becomes a session when a browser
 *           |  that is already paired confirms it, or, while nothing is
 *           |  paired, when the terminal that started NVX Ancile does.
 *           |  The desktop's own window pairs without a click, with a
 *           |  secret its launcher hands Core over a pipe at start
 *           |  (held in memory, never in a file or the environment).
 *           |  A cookie made the old way, as an HMAC of the key, is
 *           |  refused and counted: it proved nothing a program that
 *           |  read the key could not make.
 *           |  The cookie has no Domain, so it belongs to the one host
 *           |  name that set it: the Cockpit's own (hosts.ts), never
 *           |  `localhost` or `127.0.0.1`, which other apps share. Over
 *           |  https its name takes the `__Host-` prefix.
 *           |  accessFor() (access.ts) sorts routes into open (the
 *           |  pairing routes), key (mint a code, the terminal's
 *           |  confirm), session (approvals, grants, permissions,
 *           |  scopes, privacy and the other routes that decide what an
 *           |  agent may do) and any (the rest).
 *  Note     |  The key is never logged, never put in an error, and
 *           |  never put in a child process's environment: Core holds
 *           |  only a hash of it after start-up. Rotate it by deleting
 *           |  local-api.key and restarting Core (every script pairs
 *           |  again; browsers stay paired, their tokens are their own).
 *           |  Whoever can write the data folder can still add a session
 *           |  to paired-browsers.json: that is the sandbox's job.
 * ------------------------------------------------------------------
 */

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { chmod, link, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  LOCAL_KEY_FILE,
  PAIR_CODE_TTL_S,
  PAIR_PENDING_TTL_S,
  PAIRED_BROWSERS_FILE,
  type PairCode,
  pendingCookieName,
  sessionCookieName,
} from '@nvx/contracts';

const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** How long a paired browser stays paired. */
const SESSION_MAX_AGE_S = 400 * 24 * 60 * 60;
/** Codes waiting to be redeemed; the oldest goes when this many are out. */
const MAX_OPEN_CODES = 20;
/** Pairings waiting for a confirm; a new one is refused while this many wait. */
const MAX_PENDING = 5;
/** A browser's "last seen" moves at most this often (and is written to disk no oftener). */
const SEEN_EVERY_MS = 60_000;
/** The old cookie is told about at most this often. */
const OLD_COOKIE_EVERY_MS = 60_000;
/** What the cookie used to be made from: still computed, to recognise it and refuse it. */
const OLD_COOKIE_LABEL = 'ancile.browser-session.v1';

const sha = (s: string) => createHash('sha256').update(s).digest();
/** Equal secrets, compared as hashes so neither length nor content leaks through timing. */
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export const localKeyPath = (dataDir: string) => join(dataDir, LOCAL_KEY_FILE);

async function readKey(path: string): Promise<string | null> {
  try {
    const key = (await readFile(path, 'utf8')).trim();
    return KEY_SHAPE.test(key) ? key : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Owner-only on POSIX. On Windows the file inherits the user profile folder's access, which is enough. */
async function ownerOnly(path: string): Promise<void> {
  if (process.platform === 'win32') return;
  const { mode } = await stat(path);
  if ((mode & 0o077) !== 0) await chmod(path, 0o600);
}

export interface LocalKey {
  key: string;
  path: string;
  /** Made by this call (the first start), not read. */
  created: boolean;
}

/**
 * The install key: read it, or make it the first time. Two Cores starting at once end up with
 * the same key (the file is made whole under a temporary name and linked into place, which
 * never replaces a key that is already there). A file that is not a key is replaced.
 */
export async function ensureLocalKey(dataDir: string): Promise<LocalKey> {
  const path = localKeyPath(dataDir);
  await mkdir(dataDir, { recursive: true });
  const existing = await readKey(path);
  if (existing) {
    await ownerOnly(path);
    return { key: existing, path, created: false };
  }
  const key = randomBytes(32).toString('base64url');
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, `${key}\n`, { mode: 0o600, flag: 'wx' });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await link(tmp, path);
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') {
          // No hard links here (some file systems): a rename is the next best atomic step.
          await rename(tmp, path);
          break;
        }
        const theirs = await readKey(path);
        if (theirs) return { key: theirs, path, created: false };
        // Something is there that is not a key: clear it away and try again.
        if (attempt >= 3) {
          await rename(tmp, path);
          break;
        }
        await unlink(path).catch(() => undefined);
      }
    }
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
  await ownerOnly(path);
  return { key, path, created: true };
}

/** What a request presented. */
export interface Presented {
  /** `Authorization: Bearer <key>` with the right key. */
  bearer: boolean;
  /** The session cookie of a paired browser: a token Core handed out and still holds. */
  cookie: boolean;
  /** The id of that browser's pairing (for the list in Settings), when `cookie`. */
  sessionId: string | null;
  /** A cookie made the old way (from the key) was sent: refused, and told to the person. */
  legacy: boolean;
}

/** How a browser came to be paired. */
export type PairHow = 'confirmed' | 'terminal' | 'desktop' | 'test';

/** One paired browser, as kept: a hash of its token, never the token. */
export interface PairedSession {
  id: string;
  /** sha256 of the token, hex. */
  hash: string;
  name: string;
  how: PairHow;
  pairedAt: number;
  lastSeenAt: number;
}

/** Where the paired browsers are kept between starts. */
export interface SessionStore {
  load(): PairedSession[];
  save(list: readonly PairedSession[]): void;
}

/** Kept in memory only: a test's, and a Core that cannot write its data folder. */
export class MemorySessionStore implements SessionStore {
  private list: PairedSession[] = [];
  load() {
    return this.list.map((s) => ({ ...s }));
  }
  save(list: readonly PairedSession[]) {
    this.list = list.map((s) => ({ ...s }));
  }
}

/** A JSON file beside the install key, written whole under a temporary name and moved into place. */
export class FileSessionStore implements SessionStore {
  constructor(
    private readonly path: string,
    private readonly onProblem: (message: string) => void = () => undefined,
  ) {}

  load(): PairedSession[] {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.onProblem('the paired browsers could not be read');
      return [];
    }
    try {
      const parsed = JSON.parse(text) as { sessions?: unknown };
      if (!Array.isArray(parsed.sessions)) return [];
      return parsed.sessions.filter(
        (s): s is PairedSession =>
          !!s &&
          typeof s === 'object' &&
          typeof (s as PairedSession).id === 'string' &&
          /^[0-9a-f]{64}$/.test((s as PairedSession).hash) &&
          typeof (s as PairedSession).name === 'string' &&
          typeof (s as PairedSession).pairedAt === 'number' &&
          typeof (s as PairedSession).lastSeenAt === 'number',
      );
    } catch {
      this.onProblem('the list of paired browsers is damaged, so every browser pairs again');
      return [];
    }
  }

  save(list: readonly PairedSession[]): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = join(dirname(this.path), `.${basename(this.path)}.${process.pid}.tmp`);
      writeFileSync(tmp, `${JSON.stringify({ version: 1, sessions: list }, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, this.path);
      if (process.platform !== 'win32') chmodSync(this.path, 0o600);
    } catch {
      this.onProblem('the paired browsers could not be saved');
    }
  }
}

export const pairedBrowsersPath = (dataDir: string) => join(dataDir, PAIRED_BROWSERS_FILE);

/** A pairing waiting for someone to confirm it. */
interface Pending {
  id: string;
  matchCode: string;
  /** sha256 of the token the new browser holds in its pending cookie. */
  tokenHash: Buffer;
  browser: string;
  askedBy: string | null;
  address: string;
  next: string;
  createdAt: number;
  expiresAt: number;
  state: 'waiting' | 'approved' | 'declined';
  /** The session token made when this was confirmed, held until the new browser collects it once. */
  issued: string | null;
  /** The session made when this was confirmed: taken back if the browser never collects its token. */
  sessionId: string | null;
}

/** What a pairing says about itself to the one who confirms it. */
export interface PairingView {
  id: string;
  matchCode: string;
  browser: string;
  askedBy: string | null;
  address: string;
  askedAt: number;
  expiresInS: number;
}

/** What happened that a person should be told, and the ledger should keep. */
export type AuthEvent =
  | { type: 'requested'; request: PairingView }
  | { type: 'paired'; session: PairedSession; announce: boolean }
  | { type: 'declined'; id: string }
  | { type: 'unpaired'; session: PairedSession }
  | { type: 'old_cookie'; count: number };

/** The outcome of spending a pairing code. */
export type Redeemed =
  | { kind: 'session'; token: string; session: PairedSession; next: string }
  | { kind: 'pending'; pendingToken: string; request: PairingView; next: string }
  | { kind: 'busy' };

export interface PairClaim {
  status: 'waiting' | 'approved' | 'declined' | 'expired';
  matchCode: string | null;
  expiresInS: number;
  next: string;
  /** The session token, once, when approved. */
  token?: string;
}

/**
 * The only way a test-only shortcut (a pairing that needs no confirm) can be switched on: the e2e profile, on
 * its own ports, in its own data folder, never the desktop app. The everyday profile, a release, and a profile
 * that merely sets a variable are none of these. Core passes the result, and nothing else, to LocalAuth.
 */
export function autoPairAllowed(env: {
  ANCILE_PROFILE?: string | undefined;
  ANCILE_PORT?: number | string | undefined;
  ANCILE_DATA_DIR?: string | undefined;
  ANCILE_RUNTIME?: string | undefined;
}): boolean {
  const dataFolder = basename((env.ANCILE_DATA_DIR ?? '').replace(/[\\/]+$/, ''));
  return (
    env.ANCILE_PROFILE === 'e2e' &&
    String(env.ANCILE_PORT ?? '') !== '7700' &&
    dataFolder === 'e2e' &&
    env.ANCILE_RUNTIME !== 'desktop'
  );
}

/** "Chrome on Windows", from a User-Agent header. Plain words only; never the header itself. */
export function browserName(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const os = /Windows/i.test(ua)
    ? 'Windows'
    : /Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/i.test(ua)
        ? 'iOS'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux|X11/i.test(ua)
            ? 'Linux'
            : null;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /Tauri|wry/i.test(ua)
              ? 'NVX Ancile desktop'
              : null;
  if (browser && os) return `${browser} on ${os}`;
  if (browser) return browser;
  return ua ? 'A browser' : 'A browser that did not say what it is';
}

/** What a program that asked for the code called itself ("node", "curl/8.4"), kept short and plain. */
function askerName(userAgent: string | undefined): string | null {
  const ua = (userAgent ?? '').replace(/[^\x20-\x7e]/g, '').trim();
  return ua ? ua.slice(0, 60) : null;
}

export interface LocalAuthOptions {
  key: string;
  /** Core's port: it names the session cookie, so the dev and test profiles do not overwrite each other's. */
  port: number;
  now?: () => number;
  /** Where the paired browsers are kept. Absent: in memory only. */
  store?: SessionStore;
  /** A pairing needs no confirm. Core passes `autoPairAllowed(env)` and nothing else. */
  autoConfirm?: boolean;
}

export class LocalAuth {
  /** The session cookie's name over http (the local app); over https it takes the `__Host-` prefix. */
  readonly cookieName: string;
  readonly pendingCookieName: string;
  private readonly secureCookieName: string;
  private readonly securePendingName: string;
  private readonly keyHash: Buffer;
  /** The cookie of the old kind, hashed: held only to recognise it and say no. */
  private readonly oldCookieHash: Buffer;
  private readonly sessions: PairedSession[];
  /** sha256(code) → what the code is for. Hashed, so a lookup never depends on the code's content. */
  private readonly codes = new Map<string, { expires: number; host: boolean; askedBy: string | null }>();
  private readonly pending = new Map<string, Pending>();
  private readonly store: SessionStore;
  private readonly autoConfirm: boolean;
  private readonly now: () => number;
  private hostHash: Buffer | null = null;
  private listener: ((e: AuthEvent) => void) | null = null;
  private held: AuthEvent[] = [];
  private oldCookieAt = Number.NEGATIVE_INFINITY;
  private oldCookieHeld = 0;

  constructor(opts: LocalAuthOptions) {
    if (!KEY_SHAPE.test(opts.key)) throw new Error('The local API key is not 32 bytes of base64url.');
    this.cookieName = sessionCookieName(opts.port);
    this.pendingCookieName = pendingCookieName(opts.port);
    this.secureCookieName = sessionCookieName(opts.port, true);
    this.securePendingName = pendingCookieName(opts.port, true);
    this.keyHash = sha(opts.key);
    this.oldCookieHash = sha(createHmac('sha256', opts.key).update(OLD_COOKIE_LABEL).digest('base64url'));
    this.now = opts.now ?? Date.now;
    this.store = opts.store ?? new MemorySessionStore();
    this.autoConfirm = opts.autoConfirm === true;
    const cutoff = this.now() - SESSION_MAX_AGE_S * 1000;
    this.sessions = this.store.load().filter((s) => s.pairedAt > cutoff);
  }

  /** Where events go (the guard's ledger, the notices). What happened before this was set is delivered first. */
  observe(listener: (e: AuthEvent) => void): void {
    this.listener = listener;
    const held = this.held.splice(0);
    for (const e of held) this.safely(e);
  }

  private emit(e: AuthEvent): void {
    if (!this.listener) {
      if (this.held.length < 50) this.held.push(e);
      return;
    }
    this.safely(e);
  }

  private safely(e: AuthEvent): void {
    try {
      this.listener?.(e);
    } catch {
      // Telling someone never breaks the check.
    }
  }

  /** Which credentials this request carries. Never throws on malformed headers. */
  inspect(headers: { authorization?: string | undefined; cookie?: string | undefined }): Presented {
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(headers.authorization ?? '')?.[1];
    const values = this.cookieValues(headers.cookie, [this.cookieName, this.secureCookieName]);
    let found: PairedSession | null = null;
    let legacy = false;
    for (const v of values) {
      const h = sha(v);
      // Every stored hash is compared, whichever matches, so the time taken does not say which one it was.
      for (const s of this.sessions) if (same(h, Buffer.from(s.hash, 'hex'))) found = s;
      if (same(h, this.oldCookieHash)) legacy = true;
    }
    if (found) this.seen(found);
    else if (legacy) this.noteOldCookie();
    return {
      bearer: bearer !== undefined && same(sha(bearer), this.keyHash),
      cookie: found !== null,
      sessionId: found?.id ?? null,
      legacy: !found && legacy,
    };
  }

  private cookieValues(header: string | undefined, names: readonly string[]): string[] {
    if (!header) return [];
    const out: string[] = [];
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 1) continue;
      if (names.includes(part.slice(0, eq).trim())) out.push(part.slice(eq + 1).trim());
    }
    return out;
  }

  private seen(s: PairedSession): void {
    const at = this.now();
    if (at - s.lastSeenAt < SEEN_EVERY_MS) return;
    s.lastSeenAt = at;
    this.persist();
  }

  private noteOldCookie(): void {
    const at = this.now();
    if (at - this.oldCookieAt < OLD_COOKIE_EVERY_MS) {
      this.oldCookieHeld++;
      return;
    }
    const count = 1 + this.oldCookieHeld;
    this.oldCookieAt = at;
    this.oldCookieHeld = 0;
    this.emit({ type: 'old_cookie', count });
  }

  private persist(): void {
    this.store.save(this.sessions);
  }

  /* ---- codes -------------------------------------------------------------------------- */

  /** A single-use code that starts one pairing (POST /session/pair-codes). `askedBy` is what asked, as it named itself. */
  mintPairCode(opts: { userAgent?: string | undefined; host?: boolean } = {}): PairCode {
    const at = this.now();
    for (const [h, c] of this.codes) if (c.expires <= at) this.codes.delete(h);
    while (this.codes.size >= MAX_OPEN_CODES) {
      const oldest = this.codes.keys().next().value;
      if (oldest === undefined) break;
      this.codes.delete(oldest);
    }
    const code = randomBytes(32).toString('base64url');
    this.codes.set(sha(code).toString('hex'), {
      expires: at + PAIR_CODE_TTL_S * 1000,
      host: opts.host === true,
      askedBy: askerName(opts.userAgent),
    });
    return { code, expires_in_s: PAIR_CODE_TTL_S };
  }

  /** Spend a code: what it was for, once, while it is fresh; null when it is wrong, spent or old. */
  private spendCode(code: string): { host: boolean; askedBy: string | null } | null {
    const h = sha(code).toString('hex');
    const c = this.codes.get(h);
    this.codes.delete(h);
    return c && c.expires > this.now() ? { host: c.host, askedBy: c.askedBy } : null;
  }

  /**
   * Turn a code into a pairing. The desktop's code, and any code in the test profile, makes a session at once. Any
   * other waits for a confirm: nothing about the code or the key makes a session on its own.
   */
  redeemPairCode(
    code: string,
    who: { userAgent?: string | undefined; address?: string | undefined; next?: string | undefined },
  ): Redeemed | null {
    const spent = this.spendCode(code);
    if (!spent) return null;
    const next = who.next ?? '/';
    if (spent.host) {
      // One desktop window at a time: the earlier pairing's token is gone with the earlier window.
      for (const s of this.sessions.filter((x) => x.how === 'desktop')) this.drop(s);
      const { token, session } = this.issueSession('desktop', 'NVX Ancile desktop', false);
      return { kind: 'session', token, session, next };
    }
    if (this.autoConfirm) {
      const { token, session } = this.issueSession('test', `${browserName(who.userAgent)} (test)`, false);
      return { kind: 'session', token, session, next };
    }
    const at = this.now();
    this.purge();
    if ([...this.pending.values()].filter((p) => p.state === 'waiting').length >= MAX_PENDING)
      return { kind: 'busy' };
    const pendingToken = randomBytes(32).toString('base64url');
    const p: Pending = {
      id: `pair_${randomBytes(9).toString('base64url')}`,
      matchCode: String(randomInt(1000, 10000)),
      tokenHash: sha(pendingToken),
      browser: browserName(who.userAgent),
      askedBy: spent.askedBy,
      address: (who.address ?? '').slice(0, 80),
      next,
      createdAt: at,
      expiresAt: at + PAIR_PENDING_TTL_S * 1000,
      state: 'waiting',
      issued: null,
      sessionId: null,
    };
    this.pending.set(p.id, p);
    const request = this.viewOf(p);
    this.emit({ type: 'requested', request });
    return { kind: 'pending', pendingToken, request, next };
  }

  /* ---- pending pairings --------------------------------------------------------------- */

  private purge(): void {
    const at = this.now();
    for (const [id, p] of this.pending) {
      if (p.expiresAt + 60_000 > at) continue;
      // Confirmed, and the browser never came for its token: the session it would have had is taken back.
      const orphan = p.sessionId ? this.sessions.find((s) => s.id === p.sessionId) : undefined;
      if (orphan) this.drop(orphan);
      this.pending.delete(id);
    }
  }

  private viewOf(p: Pending): PairingView {
    return {
      id: p.id,
      matchCode: p.matchCode,
      browser: p.browser,
      askedBy: p.askedBy,
      address: p.address,
      askedAt: p.createdAt,
      expiresInS: Math.max(0, Math.ceil((p.expiresAt - this.now()) / 1000)),
    };
  }

  /** The pairings waiting for someone to confirm them. */
  pendingList(): PairingView[] {
    this.purge();
    const at = this.now();
    return [...this.pending.values()]
      .filter((p) => p.state === 'waiting' && p.expiresAt > at)
      .map((p) => this.viewOf(p));
  }

  /** Confirm one: the browser that asked gets its session when it next looks. Null: it is gone, old or already answered. */
  confirm(id: string, by: 'confirmed' | 'terminal'): PairedSession | null {
    const p = this.pending.get(id);
    if (p?.state !== 'waiting' || p.expiresAt <= this.now()) return null;
    const { token, session } = this.issueSession(by, p.browser, true);
    p.state = 'approved';
    p.issued = token;
    p.sessionId = session.id;
    return session;
  }

  /** Say no to one. */
  decline(id: string): boolean {
    const p = this.pending.get(id);
    if (p?.state !== 'waiting') return false;
    p.state = 'declined';
    this.emit({ type: 'declined', id });
    return true;
  }

  /** Where the new browser's own request stands; once approved, the session token, once. */
  claim(pendingToken: string | undefined): PairClaim {
    const none: PairClaim = { status: 'expired', matchCode: null, expiresInS: 0, next: '/' };
    if (!pendingToken) return none;
    const h = sha(pendingToken);
    let found: Pending | null = null;
    for (const p of this.pending.values()) if (same(h, p.tokenHash)) found = p;
    if (!found) return none;
    const left = Math.max(0, Math.ceil((found.expiresAt - this.now()) / 1000));
    if (found.state === 'approved' && found.issued) {
      const token = found.issued;
      this.pending.delete(found.id);
      return { status: 'approved', matchCode: found.matchCode, expiresInS: 0, next: found.next, token };
    }
    if (found.state === 'declined') {
      this.pending.delete(found.id);
      return { status: 'declined', matchCode: found.matchCode, expiresInS: 0, next: found.next };
    }
    if (left <= 0) {
      this.pending.delete(found.id);
      return { status: 'expired', matchCode: found.matchCode, expiresInS: 0, next: found.next };
    }
    return { status: 'waiting', matchCode: found.matchCode, expiresInS: left, next: found.next };
  }

  /* ---- sessions ----------------------------------------------------------------------- */

  /** Is any browser paired? While none is, the terminal that started NVX Ancile may confirm a pairing. */
  anyPaired(): boolean {
    return this.sessions.length > 0;
  }

  /**
   * Make a session: a random token, of which only the hash is kept. Called when a pairing is confirmed, when the
   * desktop pairs its own window, and by tests; nothing else makes one (test/http/pairing.test.ts looks).
   */
  issueSession(how: PairHow, name: string, announce = true): { token: string; session: PairedSession } {
    const token = randomBytes(32).toString('base64url');
    const at = this.now();
    const session: PairedSession = {
      id: `brw_${randomBytes(9).toString('base64url')}`,
      hash: sha(token).toString('hex'),
      name,
      how,
      pairedAt: at,
      lastSeenAt: at,
    };
    this.sessions.push(session);
    this.persist();
    this.emit({ type: 'paired', session, announce: announce && how !== 'test' });
    return { token, session };
  }

  /** The paired browsers, newest first. `current` is the id of the one asking, if it is paired. */
  sessionList(current: string | null): (PairedSession & { current: boolean })[] {
    return [...this.sessions]
      .sort((a, b) => b.pairedAt - a.pairedAt)
      .map((s) => ({ ...s, current: s.id === current }));
  }

  private drop(s: PairedSession): void {
    const i = this.sessions.indexOf(s);
    if (i >= 0) this.sessions.splice(i, 1);
    this.persist();
  }

  /** Take a browser off the list: its cookie stops working at once. */
  remove(id: string): PairedSession | null {
    const s = this.sessions.find((x) => x.id === id);
    if (!s) return null;
    this.drop(s);
    this.emit({ type: 'unpaired', session: s });
    return s;
  }

  /* ---- the desktop ---------------------------------------------------------------------- */

  /** The secret the desktop's launcher handed Core at start. Only its hash is kept, in memory. */
  setHostSecret(secret: string): void {
    this.hostHash = secret.length >= 32 ? sha(secret) : null;
  }

  /** Is this the launcher's secret? */
  isHostSecret(presented: string | undefined): boolean {
    return !!presented && this.hostHash !== null && same(sha(presented), this.hostHash);
  }

  /* ---- cookies -------------------------------------------------------------------------- */

  // Every cookie is HttpOnly, SameSite=Strict, Path=/ and has no Domain, so it belongs to the one host name that
  // set it (the Cockpit's own: http/hosts.ts) and no page on another name or port of this computer is sent it.
  // Over https the name takes the `__Host-` prefix, which a browser enforces for the same three things.
  private cookie(name: string, value: string, maxAge: number, secure: boolean): string {
    return [
      `${name}=${value}`,
      `Max-Age=${maxAge}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      ...(secure ? ['Secure'] : []),
    ].join('; ');
  }

  /** The Set-Cookie value that pairs a browser: its own session token. */
  setCookie(token: string, secure: boolean): string {
    return this.cookie(secure ? this.secureCookieName : this.cookieName, token, SESSION_MAX_AGE_S, secure);
  }

  /** The Set-Cookie value that ends a browser's session. */
  clearCookie(secure: boolean): string {
    return this.cookie(secure ? this.secureCookieName : this.cookieName, '', 0, secure);
  }

  /** The cookie a browser holds while its pairing waits: it proves the request is its own, and is no session. */
  setPendingCookie(token: string, secure: boolean): string {
    return this.cookie(
      secure ? this.securePendingName : this.pendingCookieName,
      token,
      PAIR_PENDING_TTL_S + 60,
      secure,
    );
  }

  clearPendingCookie(secure: boolean): string {
    return this.cookie(secure ? this.securePendingName : this.pendingCookieName, '', 0, secure);
  }

  /** The pending cookie a request carries, if any. */
  pendingTokenIn(cookie: string | undefined): string | undefined {
    return this.cookieValues(cookie, [this.pendingCookieName, this.securePendingName])[0];
  }
}

export { type Access, accessFor, cleanPath, isMutating, safeNext } from './access';
