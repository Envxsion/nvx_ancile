/**
 * ------------------------------------------------------------------
 *  Title    |  Docs fragments into docs/api.md and docs/errors.md
 *  Ref      |  LT2
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  A change adds its API section or error codes as a
 *           |  file in docs/fragments/api/ or docs/fragments/errors/,
 *           |  never as an edit in the middle of the big file, so two
 *           |  changes never conflict there.
 *  How      |  node scripts/docs-compile.mjs          rewrite the
 *           |                                         generated region
 *           |  node scripts/docs-compile.mjs --check  exit 1 when it
 *           |                                         is out of date
 *           |  The region is at the end of each doc, between the
 *           |  fragments markers. Fragments go in by file name.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFragments } from './lib/lt2.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
let stale = 0;

for (const name of ['api', 'errors']) {
  const docFile = join(ROOT, 'docs', `${name}.md`);
  const dir = join(ROOT, 'docs', 'fragments', name);
  const fragments = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }))
    : [];
  const before = readFileSync(docFile, 'utf8');
  const after = compileFragments(before, fragments);
  if (after === before) continue;
  if (check) {
    stale++;
    console.error(
      `docs/${name}.md is out of date with docs/fragments/${name}/. Run: node scripts/docs-compile.mjs`,
    );
  } else writeFileSync(docFile, after);
}
process.exit(stale ? 1 : 0);
