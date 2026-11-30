/**
 * ------------------------------------------------------------------
 *  Title    |  No perf mode in the release build
 *  Ref      |  EF1 · docs/testing.md (Efficiency budgets)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail the build when the timer counter that `pnpm perf`
 *           |  puts on the page (src/lib/perfTimers.ts) is anywhere in
 *           |  dist/, the folder Core serves and the desktop app
 *           |  embeds.
 *  How      |  Two strings count as the counter: the sentinel it carries
 *           |  (read from perfTimers.ts, so the two cannot drift) and the
 *           |  name it gives the page (window.__ancilePerf). A bundle
 *           |  that holds the counter holds both.
 *           |    node scripts/no-perf.mjs [dist-dir]
 *           |  runs after `vite build` (package.json "build").
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(HERE, '..', 'src', 'lib', 'perfTimers.ts');
const TEXT = /\.(js|mjs|css|html|map|json|txt)$/i;

/** The strings that mean the counter is in a file. */
export function markers(source = SOURCE) {
  const m = /PERF_SENTINEL\s*=\s*'([^']+)'/.exec(readFileSync(source, 'utf8'));
  if (!m) throw new Error(`No PERF_SENTINEL in ${source}; scripts/no-perf.mjs reads it from there.`);
  return [m[1], '__ancilePerf'];
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** What in `distDir` holds the counter, as sentences that say what to do. Empty when it is clean. */
export function findPerf(distDir, words = markers()) {
  const problems = [];
  for (const file of walk(distDir)) {
    if (!TEXT.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    const hit = words.find((w) => text.includes(w));
    if (hit)
      problems.push(
        `${relative(distDir, file).replace(/\\/g, '/')} contains "${hit}": the perf timer counter was bundled. Only src/lib/perfBoot.ts may import perfTimers.ts, behind import.meta.env.DEV.`,
      );
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dist = process.argv[2] ?? join(HERE, '..', 'dist');
  const problems = findPerf(dist);
  if (problems.length) {
    console.error(`The release build contains perf mode:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`No perf mode in ${relative(process.cwd(), dist) || dist}.`);
}
