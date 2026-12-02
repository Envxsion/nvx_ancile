/**
 * ------------------------------------------------------------------
 *  Title    |  The dev server and the Cockpit's own host name
 *  Ref      |  packages/contracts/src/cockpit-host.ts · docs/api.md
 *           |  (The Cockpit's address)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A browser's session is a cookie, and a cookie belongs to
 *           |  a host name, not a port. Opened on `localhost:7701`, the
 *           |  Cockpit would hand its session to every other app the
 *           |  person opens on `localhost` (a page an agent built, on
 *           |  another port). So the Cockpit lives on
 *           |  `<label>.ancile.localhost`, a name nothing else uses.
 *  How      |  Core makes the label once per install and keeps it in
 *           |  the data folder (cockpit-host). This plugin reads that
 *           |  file and sends a browser that opens a page on
 *           |  `localhost` or `127.0.0.1` (a bookmark, a link, an old
 *           |  `pnpm pair` address) on to the same path on the Cockpit's
 *           |  own name, same port, with a 307. Requests that are not a
 *           |  browser loading a page (modules, the API proxy, scripts)
 *           |  are left alone. The API proxy keeps the Host header the
 *           |  browser used (vite.config.ts), so Core sees the
 *           |  Cockpit's name and not `localhost:7700`.
 *  Note     |  Nothing redirects when the data folder is not named
 *           |  (ANCILE_DATA_DIR, which `pnpm start` sets) or holds no
 *           |  label yet: a fixtures-only dev server has no Core behind
 *           |  it and no reason to move.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import {
  COCKPIT_HOST_FILE,
  cockpitHostName,
  isBrowserNavigation,
  LOOPBACK_HOST_NAMES,
  parseCockpitLabel,
} from '../../packages/contracts/src/cockpit-host';

type Asked = Pick<IncomingMessage, 'method' | 'url' | 'headers'>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Where a request should have gone, or null to answer it as it is. */
export function cockpitAddressFor(req: Asked, label: string | null): string | null {
  if (!label || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
  const host = one(req.headers.host)?.toLowerCase() ?? '';
  const m = /^(\[[0-9a-f:]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(host);
  if (!m?.[1] || !LOOPBACK_HOST_NAMES.includes(m[1])) return null;
  const asks = isBrowserNavigation({
    mode: one(req.headers['sec-fetch-mode']),
    dest: one(req.headers['sec-fetch-dest']),
    site: one(req.headers['sec-fetch-site']),
    accept: one(req.headers.accept),
  });
  if (!asks) return null;
  return `http://${cockpitHostName(label)}${m[2] ? `:${m[2]}` : ''}${req.url ?? '/'}`;
}

/** The label in a data folder, or null: no folder named, no file yet, or something that is not a label. */
export function readLabel(dataDir: string | undefined): string | null {
  if (!dataDir) return null;
  try {
    return parseCockpitLabel(readFileSync(join(dataDir, COCKPIT_HOST_FILE), 'utf8'));
  } catch {
    return null;
  }
}

export function cockpitHostRedirect(dataDir: string | undefined): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const to = cockpitAddressFor(req, readLabel(dataDir));
    if (!to) return next();
    res.statusCode = 307;
    res.setHeader('location', to);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.end();
  };
  return {
    name: 'ancile-cockpit-host',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
