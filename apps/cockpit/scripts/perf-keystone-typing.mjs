/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone typing guard
 *  Ref      |  UI glitch pass (25 Nov) · keystone/match.ts, rank.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail when a key typed into Ctrl K costs the matcher
 *           |  more than a frame. The bar stuttered while typing
 *           |  "compare notion vs obsidian" because every key re-folded,
 *           |  re-split and edit-distanced the whole corpus (15 long
 *           |  tasks of 50 to 143 ms on a maintainer's PC).
 *  How      |    node scripts/perf-keystone-typing.mjs [--budget=16]
 *           |  Builds test/support/keystoneBench.ts with Vite as a
 *           |  minified production bundle (the matcher, the ranker and
 *           |  the fixed 3,900-result corpus), runs it in headless
 *           |  Chromium (the app's own engine) and prints the cost of
 *           |  each of the 26 keys of that sentence: the first pass on
 *           |  a fresh page (cold: nothing prepared yet) and the median
 *           |  of seven later passes (warm: what every key after the
 *           |  first costs). Exits 1 when any warm key is over the
 *           |  budget (default 16 ms), or any cold key over twice it.
 *           |  Nothing here starts the app or touches a workspace.
 *  Note     |  A real ranking is the work of one render of the bar: the
 *           |  rows are drawn after it. React's part is measured in the
 *           |  browser, not here. Before the speed-up (matcher as of
 *           |  81d55988) the same corpus cost about 40 ms a key.
 * ------------------------------------------------------------------
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.slice(name.length + 3)) : fallback;
};
const BUDGET = arg('budget', 16);

const built = await build({
  root,
  configFile: false,
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: 'esbuild',
    target: 'es2023',
    lib: {
      entry: join(root, 'test', 'support', 'keystoneBench.ts'),
      name: 'KeystoneBench',
      formats: ['iife'],
      fileName: 'bench',
    },
  },
});
const outputs = (Array.isArray(built) ? built : [built]).flatMap((b) => b.output);
const code = outputs.find((o) => o.type === 'chunk')?.code;
if (!code) {
  console.error('The bench did not build.');
  process.exit(2);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>bench</title>');
  await page.addScriptTag({ content: code });
  const rows = await page.evaluate(() => globalThis.KeystoneBench.measure(7));
  const width = Math.max(...rows.map((r) => r.key.length));
  console.log(`${'key typed'.padEnd(width)}   cold ms   warm ms   rows`);
  for (const r of rows)
    console.log(
      `${r.key.padEnd(width)}  ${r.cold.toFixed(2).padStart(8)}  ${r.warm.toFixed(2).padStart(8)}  ${String(r.rows).padStart(5)}`,
    );
  const worstWarm = Math.max(...rows.map((r) => r.warm));
  const worstCold = Math.max(...rows.map((r) => r.cold));
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  console.log(
    `\nworst warm key ${worstWarm.toFixed(2)} ms (budget ${BUDGET}), worst cold key ${worstCold.toFixed(2)} ms (budget ${BUDGET * 2}), whole sentence warm ${sum(rows.map((r) => r.warm)).toFixed(1)} ms`,
  );
  const over = rows.filter((r) => r.warm > BUDGET || r.cold > BUDGET * 2);
  if (over.length) {
    console.error(
      `Over budget: ${over.map((r) => `"${r.key}"`).join(', ')}. A key must cost the matcher under ${BUDGET} ms.`,
    );
    process.exitCode = 1;
  } else console.log('Every key is inside the budget.');
} finally {
  await browser.close();
}
