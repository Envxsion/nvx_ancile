/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm start --built: the Cockpit as a built app
 *  Ref      |  pnpm start --built
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Everyday use runs the Cockpit as the built bundle the
 *           |  desktop app ships, served on the usual port, instead of
 *           |  the Vite dev server (React's development build, slower
 *           |  typing in the search bar, slower thread opening).
 *  How      |  cockpitStale() says whether apps/cockpit/dist is older
 *           |  than any source it is built from (the Cockpit, the
 *           |  contracts and Aperture). boot.mjs rebuilds only then,
 *           |  and serves dist with `vite preview` on COCKPIT_PORT, so
 *           |  /api still reaches Core through the same proxy.
 *  Note     |  A change to the Cockpit needs a rebuild in this mode:
 *           |  start again, or run `pnpm --filter @nvx/ancile-cockpit
 *           |  exec vite build`.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SKIP = new Set(['node_modules', 'dist', 'dist-gallery', 'dist-contracts', '.turbo', 'test']);

/** The newest modification time (ms) of any file under a folder, 0 when there is none. */
export function newestMtime(dir) {
  if (!existsSync(dir)) return 0;
  let newest = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          newest = Math.max(newest, statSync(p).mtimeMs);
        } catch {
          /* gone while we looked */
        }
      }
    }
  }
  return newest;
}

/** What the Cockpit bundle is built from, relative to the repo root. */
export const COCKPIT_SOURCES = [
  'apps/cockpit/src',
  'apps/cockpit/index.html',
  'apps/cockpit/vite.config.ts',
  'apps/cockpit/public',
  'packages/contracts/src',
  'packages/aperture/src',
];

/** True when there is no built Cockpit, or a source is newer than it. */
export function cockpitStale(root, sources = COCKPIT_SOURCES) {
  const index = join(root, 'apps/cockpit/dist/index.html');
  if (!existsSync(index)) return true;
  const built = statSync(index).mtimeMs;
  return sources.some((s) => {
    const p = join(root, s);
    if (!existsSync(p)) return false;
    const st = statSync(p);
    return (st.isDirectory() ? newestMtime(p) : st.mtimeMs) > built;
  });
}
