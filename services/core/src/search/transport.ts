/**
 * ------------------------------------------------------------------
 *  Title    |  How the search layer reaches the web
 *  Ref      |  WB2 §3 (Identity), §4 (Privacy) · SC6 (net/pinned.ts,
 *           |  permissions/netaddr.ts) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one door every request of the layer goes through:
 *           |  engine APIs, robots.txt and pages. It says honestly who
 *           |  it is, refuses private and link-local addresses, and
 *           |  connects only to the address it checked.
 *  How      |  hop() sends one request: http or https only, no user or
 *           |  password in the address, the default ports only, the
 *           |  host resolved once with every answer checked (SC6's
 *           |  floors), then the request made to that address over
 *           |  net/pinned.ts, or through the person's proxy over
 *           |  net/proxied.ts. It sets the User-Agent itself, last, so
 *           |  no adapter can send a browser's. follow() follows
 *           |  redirects hop by hop, checking every one again. read()
 *           |  reads a body to a size cap, unpacking gzip and deflate.
 *  Note     |  The person's own SearXNG is the one address that may be
 *           |  on their own network or another port: they set it in
 *           |  Settings. Nothing else is.
 * ------------------------------------------------------------------
 */

import { lookup } from 'node:dns/promises';
import { Readable } from 'node:stream';
import { createGunzip, createInflate } from 'node:zlib';
import { AddressRefused, type Pinned, pinnedRequest, publicAddress, type Resolve } from '../net/pinned';
import { proxiedRequest } from '../net/proxied';
import { foldHost, parseAddress } from '../permissions/netaddr';

/** One request to the checked address (a fake in tests). */
export type Connect = (url: string, init: RequestInit, pinned: Pinned) => Promise<Response>;

export interface TransportDeps {
  /** The User-Agent in force now (it carries the contact address only when the person entered one). */
  userAgent: () => string;
  /** The person's proxy, or null. */
  proxy: () => string | null;
  resolve?: Resolve;
  /** Tests: the request itself. Absent: pinned.ts, or proxied.ts when a proxy is set. */
  connect?: Connect;
  /** The person's own SearXNG origin (scheme, host and port), which may be on their network. */
  ownOrigin?: () => string | null;
}

export interface HopInit {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/** Why a request was not sent, in words the person reads. */
export class Refused extends Error {
  constructor(
    readonly why: 'scheme' | 'credentials' | 'port' | 'inside' | 'not_found',
    message: string,
  ) {
    super(message);
    this.name = 'Refused';
  }
}

const defaultResolve: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Any address for an own host (their SearXNG may be on this computer); still one lookup, then pinned. */
async function anyAddress(host: string, resolve: Resolve): Promise<Pinned> {
  const h = foldHost(host);
  const literal = parseAddress(h);
  if (literal) {
    const text = literal.v === 4 ? literal.bytes.join('.') : h.replace(/^\[|\]$/g, '');
    return { address: text, family: literal.v };
  }
  const answers = await resolve(h).catch(() => [] as string[]);
  const first = answers[0];
  if (!first) throw new Refused('not_found', 'Its address could not be found');
  return { address: first, family: first.includes(':') ? 6 : 4 };
}

export class SearchTransport {
  private readonly resolve: Resolve;

  constructor(private readonly deps: TransportDeps) {
    this.resolve = deps.resolve ?? defaultResolve;
  }

  /** The address may be fetched at all (before any lookup): its scheme, credentials and port. */
  check(raw: string): URL {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new Refused('scheme', 'It is not a web address');
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:')
      throw new Refused('scheme', 'It is not http or https');
    if (u.username || u.password) throw new Refused('credentials', 'It carries a user name or password');
    if (u.port && u.port !== '80' && u.port !== '443' && !this.own(u))
      throw new Refused('port', 'It names an unusual port');
    return u;
  }

  private own(u: URL): boolean {
    const o = this.deps.ownOrigin?.();
    if (!o) return false;
    try {
      return new URL(o).origin === u.origin;
    } catch {
      return false;
    }
  }

  /** One request, never following a redirect. */
  async hop(raw: string, init: HopInit = {}): Promise<Response> {
    const u = this.check(raw);
    let pinned: Pinned;
    try {
      pinned = this.own(u)
        ? await anyAddress(u.hostname, this.resolve)
        : await publicAddress(u.hostname, this.resolve);
    } catch (e) {
      if (e instanceof Refused) throw e;
      if (e instanceof AddressRefused)
        throw new Refused(
          e.why,
          e.why === 'inside' ? 'It points inside your network or at this computer' : e.message,
        );
      throw new Refused('not_found', 'Its address could not be found');
    }
    const headers: Record<string, string> = {
      accept: '*/*',
      ...(init.headers ?? {}),
      // Set last, so nothing sends a browser's string: who we are, honestly (WB2 §3).
      'accept-encoding': 'gzip, deflate',
      'user-agent': this.deps.userAgent(),
    };
    const req: RequestInit = {
      method: init.method ?? 'GET',
      headers,
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      ...(init.body !== undefined && { body: init.body }),
      ...(init.signal && { signal: init.signal }),
    };
    const proxy = this.deps.proxy();
    const connect: Connect =
      this.deps.connect ??
      (proxy ? (url, i, p) => proxiedRequest(url, i, p, proxy) : (url, i, p) => pinnedRequest(url, i, p));
    return connect(u.toString(), req, pinned);
  }

  /**
   * Follow redirects hop by hop, each address checked again (and `before` asked first: robots.txt for a page).
   * Returns the last reply and where it came from.
   */
  async follow(
    raw: string,
    init: HopInit,
    opts: { maxHops: number; before?: (url: URL) => Promise<void> },
  ): Promise<{ res: Response; url: string }> {
    let url = raw;
    for (let hop = 0; hop <= opts.maxHops; hop++) {
      if (opts.before) await opts.before(this.check(url));
      const res = await this.hop(url, init);
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const loc = res.headers.get('location');
        if (!loc) return { res, url };
        url = new URL(loc, url).toString();
        continue;
      }
      return { res, url };
    }
    throw new Refused('not_found', 'It redirected too often');
  }
}

/** A body read to at most `max` bytes, unpacked; `truncated` when it went past. */
export async function readBody(res: Response, max: number): Promise<{ bytes: Buffer; truncated: boolean }> {
  if (!res.body) return { bytes: Buffer.alloc(0), truncated: false };
  const enc = (res.headers.get('content-encoding') ?? '').toLowerCase().trim();
  let stream: AsyncIterable<Uint8Array> = res.body as unknown as AsyncIterable<Uint8Array>;
  if (enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate') {
    const src = Readable.fromWeb(res.body as never);
    stream = src.pipe(enc === 'deflate' ? createInflate() : createGunzip());
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const b = Buffer.from(chunk);
    if (total + b.length > max) {
      chunks.push(b.subarray(0, max - total));
      total = max;
      (stream as { destroy?: () => void }).destroy?.();
      await res.body.cancel().catch(() => undefined);
      return { bytes: Buffer.concat(chunks), truncated: true };
    }
    chunks.push(b);
    total += b.length;
  }
  return { bytes: Buffer.concat(chunks), truncated: false };
}

/** Text in the reply's charset (UTF-8 when it says none or one Node cannot read). */
export function decodeText(bytes: Buffer, contentType: string | null, sniff = true): string {
  let charset = /charset=([^;\s]+)/i.exec(contentType ?? '')?.[1]?.replace(/["']/g, '');
  if (!charset && sniff)
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1];
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
