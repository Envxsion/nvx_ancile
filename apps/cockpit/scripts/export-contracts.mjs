/**
 * ------------------------------------------------------------------
 *  Title    |  Export the contracts' showcase
 *  Ref      |  UR3 · SW1 · src/contracts/showcase.ts
 *  ID       |  cockpit (a build step)
 * ------------------------------------------------------------------
 *  Purpose  |  Write apps/cockpit/dist-contracts/showcase.json (id,
 *           |  name, what, how, tier) for the website to read, and
 *           |  check every contract file and the export against the
 *           |  hidden-layer word list. Generated, not committed.
 *  How      |  Loads src/contracts/showcase.ts through Vite's own SSR
 *           |  loader (the contracts are TypeScript with workspace
 *           |  imports), so no new dependency. The word list is read
 *           |  at run time from docs/specs/0.2.0/studies/hidden-words
 *           |  .txt, found by walking up from here; it is never copied
 *           |  into the repository, and a hit prints the file, never
 *           |  the word. A clone without the list skips the check and
 *           |  says so.
 * ------------------------------------------------------------------
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORDS = join('docs', 'specs', '0.2.0', 'studies', 'hidden-words.txt');

function findWords(from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const p = join(dir, WORDS);
    if (existsSync(p)) return p;
    if (dirname(dir) === dir) return null;
  }
}

const server = await createServer({
  configFile: false,
  root,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const { showcaseExport, hiddenWordHits } = await server.ssrLoadModule('/src/contracts/showcase.ts');
  const entries = showcaseExport();
  const out = join(root, 'dist-contracts');
  mkdirSync(out, { recursive: true });
  const file = join(out, 'showcase.json');
  const json = `${JSON.stringify(entries, null, 2)}\n`;
  writeFileSync(file, json);

  const list = findWords(root);
  let failed = 0;
  if (!list)
    console.log('contracts: the hidden-layer word list is not on this computer; that check was skipped.');
  else {
    const words = readFileSync(list, 'utf8').split(/\r?\n/);
    const dir = join(root, 'src', 'contracts');
    const targets = [
      ...readdirSync(dir)
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .map((f) => join(dir, f)),
      join(root, '..', '..', 'packages', 'contracts', 'src', 'design-contract.ts'),
      file,
    ];
    for (const t of targets) {
      const hits = hiddenWordHits(readFileSync(t, 'utf8'), words);
      if (hits.length) {
        failed += 1;
        console.error(
          `contracts: ${t} holds ${hits.length} word(s) from the hidden-layer list (not shown). Describe it by material and light.`,
        );
      }
    }
  }
  console.log(`contracts: wrote ${entries.length} entries to ${file}`);
  if (failed) process.exitCode = 1;
} finally {
  await server.close();
}
