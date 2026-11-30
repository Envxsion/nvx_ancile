/**
 * ------------------------------------------------------------------
 *  Title    |  Ports for the perf run
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Pick ports for Core, Knowledge and the Cockpit that
 *           |  nothing else is using, above 7900, and never one a
 *           |  stack or the gallery owns.
 *  How      |  Counts up from 7921 and tests each port on IPv4 and
 *           |  IPv6, because a dev server that listens on `localhost`
 *           |  may hold only the IPv6 side (that is how :7911 is held).
 * ------------------------------------------------------------------
 */

import { connect, createServer } from 'node:net';

/** Everything `pnpm start`, `pnpm start:e2e`, the gallery and the fixtures-only Cockpit use. */
export const RESERVED = new Set([
  7700, 7701, 7710, 7720, 7730, 7800, 7801, 7810, 7820, 7830, 7901, 7911, 7912, 5433, 5434,
]);

const listensOn = (port, host) =>
  new Promise((resolve) => {
    const s = createServer();
    s.once('error', (e) => resolve(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT'));
    s.listen({ port, host, exclusive: true }, () => s.close(() => resolve(true)));
  });

/** Free on both address families. */
export async function portIsFree(port) {
  return (
    (await listensOn(port, '127.0.0.1')) && (await listensOn(port, '::1')) && (await listensOn(port, '::'))
  );
}

/** Is something accepting connections on this port (either family)? */
export function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = connect({ port, host });
    s.once('connect', () => {
      s.end();
      resolve(true);
    });
    s.once('error', () => resolve(false));
    s.setTimeout(800, () => {
      s.destroy();
      resolve(false);
    });
  });
}

/** `count` free ports from `from` up, skipping reserved ones. */
export async function pickPorts(count, from = 7921) {
  const out = [];
  for (let p = from; out.length < count && p < from + 500; p++) {
    if (RESERVED.has(p) || p <= 7900) continue;
    if (await portIsFree(p)) out.push(p);
  }
  if (out.length < count) throw new Error(`Could not find ${count} free ports from ${from} up.`);
  return out;
}

/** One free port from `from` up that is not in `skip` (for Postgres: 5499 by default). */
export async function pickPort(from, skip = []) {
  for (let p = from; p < from + 200; p++) {
    if (RESERVED.has(p) || skip.includes(p)) continue;
    if (await portIsFree(p)) return p;
  }
  throw new Error(`Could not find a free port from ${from} up.`);
}
