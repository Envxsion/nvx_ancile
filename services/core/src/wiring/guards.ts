/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the network and supply-chain floors
 *  Ref      |  SC6 · AM1 (moved out of main.ts to keep it small)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one OutboundGuard every gate shares, built here so
 *           |  main.ts keeps the room agent mail's wiring needs. The
 *           |  code moved unchanged from main.ts.
 *  How      |  `outboundGuard(resolve)` gives the guard the address
 *           |  resolver and a reader for the file an edit replaces
 *           |  (package.json install hooks): a file that cannot be
 *           |  read, or is over 1 MB, is "unknown", which asks.
 * ------------------------------------------------------------------
 */

import { readFile, stat } from 'node:fs/promises';
import { type OutboundDeps, OutboundGuard } from '../permissions/outbound';

export function outboundGuard(resolve: OutboundDeps['resolve']) {
  return new OutboundGuard({
    resolve,
    // The file an edit replaces (package.json install hooks); unreadable or large is "unknown", which asks.
    readText: async (path) => {
      try {
        const info = await stat(path);
        return info.isFile() && info.size <= 1_000_000 ? await readFile(path, 'utf8') : null;
      } catch {
        return null;
      }
    },
  });
}
