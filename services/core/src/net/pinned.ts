/**
 * ------------------------------------------------------------------
 *  Title    |  A fetch that connects to the address it checked
 *  Ref      |  DESIGN.md §5.8 · docs/permissions.md (Network floors) ·
 *           |  SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Closes DNS rebinding for the fetches NVX Ancile makes
 *           |  itself (remote images today; web.fetch when it lands):
 *           |  a host is resolved once, every address is checked, and
 *           |  the connection goes to that checked address, so a name
 *           |  that answers differently a moment later cannot reach
 *           |  this computer, the local network or a cloud metadata
 *           |  service.
 *  How      |  publicAddress() resolves (or reads an address literal
 *           |  in any spelling), refuses when any answer is not a
 *           |  public address, and returns the first. pinnedRequest()
 *           |  sends one request over node:http or node:https with a
 *           |  lookup that only ever answers that address; TLS still
 *           |  checks the certificate against the host name. It never
 *           |  follows a redirect: the caller checks the next address
 *           |  again, hop by hop.
 *  Note     |  TODO(phase-3): the built-in web.fetch tool fetches
 *           |  through publicAddress() and pinnedRequest() hop by hop,
 *           |  as images/remote.ts does.
 * ------------------------------------------------------------------
 */

import type { LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { addressKind, foldHost, parseAddress } from '../permissions/netaddr';

export type Resolve = (host: string) => Promise<string[]>;

export interface Pinned {
  address: string;
  family: 4 | 6;
}

/** Why an address was refused: it is not on the public internet, or it could not be found. */
export class AddressRefused extends Error {
  constructor(
    readonly why: 'inside' | 'not_found',
    message: string,
  ) {
    super(message);
  }
}

const textOf = (v: 4 | 6, bytes: number[]) => {
  if (v === 4) return bytes.join('.');
  const groups: string[] = [];
  for (let k = 0; k < 16; k += 2)
    groups.push((((bytes[k] as number) << 8) | (bytes[k + 1] as number)).toString(16));
  return groups.join(':');
};

/** The one public address a host is reached at, after every answer for it was checked. */
export async function publicAddress(hostname: string, resolve: Resolve): Promise<Pinned> {
  const host = foldHost(hostname);
  const literal = parseAddress(host);
  const answers = literal
    ? [textOf(literal.v, literal.bytes)]
    : await resolve(host).catch(() => [] as string[]);
  if (!answers.length) throw new AddressRefused('not_found', 'Its address could not be found');
  if (answers.some((a) => (addressKind(a) ?? 'reserved') !== 'public'))
    throw new AddressRefused(
      'inside',
      'It points inside your network, at this computer or at a cloud metadata address',
    );
  const first = answers[0] as string;
  return { address: first, family: first.includes(':') ? 6 : 4 };
}

/**
 * A Node response's body for a web Response: none for a redirect or an empty status. The response is always
 * listened to for errors: a site that drops the connection mid-reply makes Node emit "aborted" on it, and with no
 * listener that is an uncaught exception that stops Core (25 Nov: a redirect's skipped body did this twice in a
 * run fetching stock pages). With a body, the reader sees the error; without one there is nothing to tell.
 */
export function webBody(res: IncomingMessage, status: number): ReadableStream<Uint8Array> | null {
  res.on('error', () => {});
  const empty = status === 204 || status === 304 || (status >= 300 && status < 400);
  if (empty) {
    res.resume();
    return null;
  }
  return Readable.toWeb(res) as ReadableStream<Uint8Array>;
}

/** One request to `url`, connected to `pinned` whatever DNS says now. Redirects are returned, not followed. */
export function pinnedRequest(
  url: string,
  init: RequestInit,
  pinned: Pinned,
  /** node:http's or node:https's request (a fake in tests). */
  sendWith?: typeof httpRequest,
): Promise<Response> {
  const u = new URL(url);
  const send = sendWith ?? (u.protocol === 'https:' ? httpsRequest : httpRequest);
  const headers: Record<string, string> = {};
  new Headers(init.headers ?? {}).forEach((v, k) => {
    headers[k] = v;
  });
  return new Promise<Response>((resolveResponse, reject) => {
    const req = send(
      u,
      {
        method: init.method ?? 'GET',
        headers,
        // Only ever the checked address: a second lookup could answer differently (DNS rebinding).
        lookup: (_host: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => {
          if (opts?.all)
            cb(null, [{ address: pinned.address, family: pinned.family } satisfies LookupAddress]);
          else cb(null, pinned.address, pinned.family);
        },
        ...(init.signal && { signal: init.signal as AbortSignal }),
      } as Parameters<typeof httpRequest>[1],
      (res: IncomingMessage) => {
        const out = new Headers();
        for (const [k, v] of Object.entries(res.headers))
          if (v !== undefined) for (const x of Array.isArray(v) ? v : [v]) out.append(k, x);
        const status = res.statusCode ?? 502;
        resolveResponse(new Response(webBody(res, status), { status, headers: out }));
      },
    );
    req.on('error', reject);
    // WB2a: a search API's JSON body (Exa, Tavily, Parallel). Nothing else here sends one.
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });
}
