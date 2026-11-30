/**
 * ------------------------------------------------------------------
 *  Title    |  A pinned request through a proxy the person set
 *  Ref      |  WB2 §4 (an optional proxy) · net/pinned.ts · SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let searches and page reads go through an http proxy
 *           |  the person chose, without giving up the address check:
 *           |  the proxy is told to connect to the address NVX Ancile
 *           |  already checked, never to a name it would look up again.
 *  How      |  https: CONNECT <checked address>:<port> to the proxy,
 *           |  then TLS over that tunnel with the host's name for SNI
 *           |  and the certificate check. http: the request goes to the
 *           |  proxy with an absolute address naming the checked
 *           |  address, and the Host header naming the site. A user and
 *           |  password in the proxy's address become Proxy-
 *           |  Authorization. Redirects are returned, never followed.
 *  Note     |  Added beside pinned.ts (not a rewrite). TODO(phase-5):
 *           |  SOCKS proxies (Tor); a SOCKS proxy resolves names
 *           |  itself, so it needs its own pinning story first.
 * ------------------------------------------------------------------
 */

import { type ClientRequest, request as httpRequest, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { type Pinned, webBody } from './pinned';

const hostOf = (p: Pinned) => (p.family === 6 ? `[${p.address}]` : p.address);

function toResponse(res: IncomingMessage): Response {
  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers))
    if (v !== undefined) for (const x of Array.isArray(v) ? v : [v]) out.append(k, x);
  const status = res.statusCode ?? 502;
  return new Response(webBody(res, status), { status, headers: out });
}

function proxyAuth(proxy: URL): Record<string, string> {
  if (!proxy.username) return {};
  const raw = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { 'proxy-authorization': `Basic ${Buffer.from(raw).toString('base64')}` };
}

function headersOf(init: RequestInit): Record<string, string> {
  const h: Record<string, string> = {};
  new Headers(init.headers ?? {}).forEach((v, k) => {
    h[k] = v;
  });
  return h;
}

function finish(req: ClientRequest, init: RequestInit, reject: (e: unknown) => void) {
  req.on('error', reject);
  if (typeof init.body === 'string') req.write(init.body);
  req.end();
}

/** One request to `url`, through `proxyUrl`, connected to `pinned` whatever DNS says now. */
export function proxiedRequest(
  url: string,
  init: RequestInit,
  pinned: Pinned,
  proxyUrl: string,
): Promise<Response> {
  const u = new URL(url);
  const proxy = new URL(proxyUrl);
  if (proxy.protocol !== 'http:') return Promise.reject(new Error('Only http proxies are supported'));
  const proxyPort = Number(proxy.port || 80);
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  const signal = init.signal as AbortSignal | undefined;
  const headers = { ...headersOf(init), host: u.host };

  if (u.protocol === 'http:')
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: proxy.hostname,
          port: proxyPort,
          method: init.method ?? 'GET',
          // An absolute address naming the checked address: the proxy connects there, not to a fresh lookup.
          path: `http://${hostOf(pinned)}:${port}${u.pathname}${u.search}`,
          headers: { ...headers, ...proxyAuth(proxy) },
          ...(signal && { signal }),
        },
        (res) => resolve(toResponse(res)),
      );
      finish(req, init, reject);
    });

  return new Promise((resolve, reject) => {
    const target = `${hostOf(pinned)}:${port}`;
    const tunnel = httpRequest({
      host: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: target,
      headers: { host: target, ...proxyAuth(proxy) },
      ...(signal && { signal }),
    });
    tunnel.on('connect', (res: IncomingMessage, socket: Socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`The proxy refused the connection (${res.statusCode})`));
        return;
      }
      const req = httpRequest(
        {
          host: u.hostname,
          port,
          method: init.method ?? 'GET',
          path: `${u.pathname}${u.search}`,
          headers,
          // TLS over the tunnel, checking the certificate against the site's name.
          createConnection: () => tlsConnect({ socket, servername: u.hostname, ALPNProtocols: ['http/1.1'] }),
          ...(signal && { signal }),
        },
        (r) => resolve(toResponse(r)),
      );
      finish(req, init, reject);
    });
    tunnel.on('error', reject);
    tunnel.end();
  });
}
