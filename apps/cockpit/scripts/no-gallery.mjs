/**
 * ------------------------------------------------------------------
 *  Title    |  No gallery in the release build
 *  Ref      |  LI1 · docs/testing.md (States gallery, Never ships)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail the build when anything of the states gallery is
 *           |  in dist/, the folder Core serves and the desktop app
 *           |  embeds.
 *  How      |  Three things count as the gallery: a file or folder
 *           |  named testbed, gallery.html or *.stories*; and the
 *           |  sentinel string from testbed/gallery/sentinel.ts, which
 *           |  defineStories(), the harness and every story carry, so
 *           |  a bundle that holds any of them holds it too.
 *           |    node scripts/no-gallery.mjs [dist-dir]
 *           |  runs after `vite build` (package.json "build"), and in
 *           |  the gallery CI job on the release build.
 *  Note     |  The sentinel is read from its source file, so the two
 *           |  cannot drift. dist-gallery/ is a different folder and
 *           |  is never looked at.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SENTINEL_FILE = join(HERE, '..', 'testbed', 'gallery', 'sentinel.ts');
const TEXT = /\.(js|mjs|css|html|map|json|txt)$/i;

/** The sentinel string, read from the file that defines it. */
export function readSentinel(file = SENTINEL_FILE) {
  const m = /GALLERY_SENTINEL\s*=\s*'([^']+)'/.exec(readFileSync(file, 'utf8'));
  if (!m) throw new Error(`No GALLERY_SENTINEL in ${file}; scripts/no-gallery.mjs reads it from there.`);
  return m[1];
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** What in `distDir` is the gallery, as sentences that say what to do. Empty when it is clean. */
export function findGallery(distDir, sentinel = readSentinel()) {
  const problems = [];
  for (const file of walk(distDir)) {
    const rel = relative(distDir, file).replace(/\\/g, '/');
    if (/(^|\/)testbed(\/|$)/i.test(rel) || /(^|\/)gallery\.html$/i.test(rel) || /\.stories[.-]/i.test(rel))
      problems.push(
        `${rel} is the states gallery. The release build must not emit it: check build.rollupOptions.input in vite.config.ts.`,
      );
    else if (TEXT.test(file) && readFileSync(file, 'utf8').includes(sentinel))
      problems.push(
        `${rel} contains the gallery sentinel "${sentinel}": a story or the gallery harness was bundled. Only testbed/gallery.tsx and *.stories.tsx may import them.`,
      );
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dist = process.argv[2] ?? join(HERE, '..', 'dist');
  const problems = findGallery(dist);
  if (problems.length) {
    console.error(`The release build contains the states gallery:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`No gallery in ${relative(process.cwd(), dist) || dist}.`);
}
