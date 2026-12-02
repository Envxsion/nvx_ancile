/**
 * ------------------------------------------------------------------
 *  Title    |  Which host names Core answers on
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (The Cockpit's address)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two things a request's Host header decides before any
 *           |  route runs. First, DNS rebinding: a web page can make a
 *           |  name of its own (`evil.example`) point at 127.0.0.1 and
 *           |  then talk to Core as if it were its own site, so Core
 *           |  answers only the names it knows and refuses the rest
 *           |  with 421. Second, where a browser session may live: only
 *           |  on the Cockpit's own name, never on `localhost` or
 *           |  `127.0.0.1`, which every other app on this computer
 *           |  shares (cookies are scoped by name, not port).
 *  How      |  A name is one of three kinds.
 *           |    cockpit   `<label>.ancile.localhost` (cockpit-host.ts):
 *           |              the Cockpit, and where a browser is paired.
 *           |    loopback  `localhost`, `127.0.0.1`, `[::1]`: what the
 *           |              services, the engine, the desktop shell,
 *           |              scripts and the test profiles call. A browser
 *           |              opening a page here is redirected (307) to the
 *           |              Cockpit's name; a browser API call here is
 *           |              refused (421, host.use_cockpit_address); a
 *           |              script with the install key is answered.
 *           |    allowed   anything else named in ANCILE_ALLOWED_HOSTS,
 *           |              ANCILE_PUBLIC_URL, ANCILE_ALLOWED_ORIGINS or
 *           |              ANCILE_HOST (a Docker service name, a proxy):
 *           |              answered as before, nothing redirected.
 *           |  Every other name gets 421 host.not_allowed, with a plain
 *           |  JSON body that never repeats the header, and one log
 *           |  line (with the trace id, the name cut to 80 plain
 *           |  characters) per name per half minute.
 *  Note     |  The port in the Host header is not part of the check: it
 *           |  is whatever the client typed, and a proxy may change it.
 *           |  The name is what a rebinding page cannot choose.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  cockpitHostName,
  type FetchMetadata,
  fromBrowser as fromBrowserHeaders,
  HOST_NOT_ALLOWED,
  HOST_USE_COCKPIT_ADDRESS,
  isBrowserNavigation,
  LOOPBACK_HOST_NAMES,
} from '@nvx/contracts';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../app';
import { log } from '../obs/logger';
import { cleanPath } from './access';

export type HostKind = 'cockpit' | 'loopback' | 'allowed';

const DNS_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const V6_NAME = /^\[[0-9a-f:.]+\]$/;

/** A Host header taken apart: the name (lower case, no port, no trailing dot) and the port. Null: not a host at all. */
export function splitHost(header: string | undefined): { name: string; port: string } | null {
  if (!header || header.length > 255) return null;
  const h = header.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end < 0) return null;
    const name = h.slice(0, end + 1);
    const rest = h.slice(end + 1);
    if (!V6_NAME.test(name) || (rest !== '' && !/^:\d{1,5}$/.test(rest))) return null;
    return { name, port: rest.slice(1) };
  }
  const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(h);
  if (!m?.[1]) return null;
  const name = m[1].replace(/\.$/, '');
  return DNS_NAME.test(name) ? { name, port: m[2] ?? '' } : null;
}

/** An entry of ANCILE_ALLOWED_HOSTS, or the host of a URL, as a name to allow (no port); null when it is not one. */
export function allowedName(raw: string): string | null {
  const parsed = splitHost(
    raw
      .trim()
      .replace(/^[a-z]+:\/\//i, '')
      .replace(/\/.*$/, ''),
  );
  if (!parsed) return null;
  // A wildcard bind address is not a name anyone calls.
  return parsed.name === '0.0.0.0' || parsed.name === '[::]' ? null : parsed.name;
}

export interface HostPolicyInit {
  /** The Cockpit's label (cockpit-host.ts). */
  label: string;
  /** Other names Core answers on, with or without a port. */
  names?: Iterable<string>;
}

export class HostPolicy {
  readonly cockpitName: string;
  private readonly extra = new Set<string>();

  constructor(init: HostPolicyInit) {
    this.cockpitName = cockpitHostName(init.label);
    for (const raw of init.names ?? []) {
      const name = allowedName(raw);
      if (name && name !== this.cockpitName && !LOOPBACK_HOST_NAMES.includes(name)) this.extra.add(name);
    }
  }

  /** The kind of name a Host header carries; `refused` for one Core does not answer on. */
  classify(header: string | undefined): { kind: HostKind | 'refused'; name: string; port: string } {
    const h = splitHost(header);
    if (!h) return { kind: 'refused', name: '', port: '' };
    if (h.name === this.cockpitName) return { kind: 'cockpit', ...h };
    if (LOOPBACK_HOST_NAMES.includes(h.name)) return { kind: 'loopback', ...h };
    return { kind: this.extra.has(h.name) ? 'allowed' : 'refused', ...h };
  }

  /** The origins a browser on the Cockpit's own name sends, for these ports (the page's and Core's). */
  cockpitOrigins(ports: Iterable<number | string>): string[] {
    return [...new Set(ports)].flatMap((p) => [
      `http://${this.cockpitName}:${p}`,
      `https://${this.cockpitName}:${p}`,
    ]);
  }

  /** The names this policy answers on besides the loopback ones, for tests and the start-up log. */
  names(): string[] {
    return [this.cockpitName, ...this.extra];
  }
}

export const notAllowed = () =>
  new AncileError({
    code: HOST_NOT_ALLOWED,
    title: 'NVX Ancile does not answer on this address',
    hint: 'Open NVX Ancile from the address it printed when it started, or from the desktop app. A program or proxy that has to use another name can be allowed with ANCILE_ALLOWED_HOSTS.',
    status: 421,
    errorClass: 'permanent',
  });

export const useCockpitAddress = () =>
  new AncileError({
    code: HOST_USE_COCKPIT_ADDRESS,
    title: 'Open NVX Ancile from its own address',
    detail:
      'A browser was connected through localhost or 127.0.0.1, which every other app on this computer shares.',
    hint: 'Run `pnpm pair` in the NVX Ancile folder, or open the desktop app: both open the address a browser can safely be connected on.',
    status: 421,
    errorClass: 'permanent',
  });

/** Plain characters only, cut short: what a log line may say about a name nobody chose. */
const plain = (s: string | undefined) => (s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 80);

/** One log line per name per half minute, whatever a rebinding page does. */
function refusalLog() {
  const seen = new Map<string, { at: number; held: number }>();
  return (name: string, traceId: string | undefined) => {
    const now = Date.now();
    const known = seen.get(name);
    if (known && now - known.at < 30_000) {
      known.held++;
      return;
    }
    if (seen.size >= 50) seen.clear();
    seen.set(name, { at: now, held: 0 });
    log.warn(
      { trace_id: traceId, host: name, also: known?.held ?? 0 },
      'a request named a host Core does not answer on (421)',
    );
  };
}

/** What the request's Sec-Fetch headers and Accept say (contracts: cockpit-host.ts). */
const metadata = (c: Context): FetchMetadata => ({
  mode: c.req.header('sec-fetch-mode'),
  dest: c.req.header('sec-fetch-dest'),
  site: c.req.header('sec-fetch-site'),
  accept: c.req.header('accept'),
});

const fromBrowser = (c: Context) => fromBrowserHeaders(metadata(c));
const isNavigation = (c: Context) => isBrowserNavigation(metadata(c));

const PAIR_PATH = /^\/session\/pair\/?$/;
/** Paths a service or a script calls on a loopback name: never redirected. */
const NOT_A_PAGE = /^\/(api|internal|mcp)(\/|$)|^\/(health|ready)\/?$/;

export interface HostGateOptions {
  policy: HostPolicy;
  /** Core serves the built Cockpit here: a page opened on a loopback name goes to the Cockpit's own name. */
  servesCockpit: boolean;
}

/** Where a request on a loopback name should have gone: the same path, query and port, on the Cockpit's own name. */
export function cockpitUrlFor(c: Context, policy: HostPolicy, port: string): string {
  const url = new URL(c.req.url);
  url.hostname = policy.cockpitName;
  url.port = port;
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  if (proto === 'https' || proto === 'http') url.protocol = proto;
  return url.toString();
}

/**
 * The first middleware of every Core app: refuse a host Core does not answer on, and keep a browser off the
 * names it shares with other apps. Sets `hostKind` for the routes behind it.
 */
export function hostGate(opts: HostGateOptions): MiddlewareHandler<AppEnv> {
  const refused = refusalLog();
  return async (c, next) => {
    // The Host header. The server builds the request's address from it, and with none (HTTP/1.0 from a script, or a
    // test's in-process request) uses the address Core listens on, which is a loopback name. A browser always sends one.
    const header = c.req.header('host') ?? new URL(c.req.url).host;
    const seen = opts.policy.classify(header);
    if (seen.kind === 'refused') {
      refused(plain(header), c.get('traceId'));
      throw notAllowed();
    }
    c.set('hostKind', seen.kind);
    if (seen.kind === 'loopback') {
      const path = cleanPath(c.req.path);
      const read = c.req.method === 'GET' || c.req.method === 'HEAD';
      const api = /^\/api\/v1(\/|$)/.test(c.req.path);
      // A browser that opens the pairing address, or any Cockpit page, here goes to the Cockpit's own name.
      // The one-time code in the address is not spent by a redirect.
      if (
        read &&
        isNavigation(c) &&
        ((api && PAIR_PATH.test(path)) || (opts.servesCockpit && !NOT_A_PAGE.test(c.req.path)))
      ) {
        c.header('cache-control', 'no-store');
        c.header('referrer-policy', 'no-referrer');
        return c.redirect(cockpitUrlFor(c, opts.policy, seen.port), 307);
      }
      // A browser's API call, or a pairing spent by a browser's own fetch, would put a session where every other
      // app on this computer can see it. A script with the install key is not a browser and is answered.
      if (api && fromBrowser(c) && c.req.header('authorization') === undefined) throw useCockpitAddress();
    }
    return next();
  };
}
