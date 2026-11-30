/**
 * ------------------------------------------------------------------
 *  Title    |  Bundle budget
 *  Ref      |  ROADMAP P1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fail the build when the first download grows past what
 *           |  we agreed it may be.
 *  How      |  "First download" is the script the shell route needs to
 *           |  start: the entry named in dist/index.html plus every
 *           |  chunk it imports statically (dynamic import() is not
 *           |  counted; that is what the lazy routes and hosts are
 *           |  for). Raw bytes and gzip are both checked.
 *           |    node scripts/bundle-budget.mjs [dist-dir]
 *           |  runs after `vite build` (package.json "build").
 *  Note     |  Budgets are ratchets: lower them when a split lands,
 *           |  never raise one without saying why in the change.
 *           |  Measured 19 Oct 2026 after P1 (round two): 1,210 KB raw
 *           |  and 394 KB gzip (was 2,494 KB and 776 KB at the start,
 *           |  1,316 KB and 423 KB before this round), budget +3%.
 *           |  This round: the sample workspace (fixtures/demo.ts, 34 KB)
 *           |  loads only in demo mode (lib/demoData.ts); the tool step
 *           |  cards (ToolStepCards.tsx and what only they use: diff view,
 *           |  terminal, search hits, Python and image bodies) load on
 *           |  demand behind a closed row of the same height
 *           |  (ToolStepLazy.tsx); the error boundary's full card is its
 *           |  own chunk; and the Cockpit imports the contracts by module
 *           |  (@nvx/contracts/engines, not the barrel), so only the
 *           |  schema files it really uses are in. The 900 KB goal is
 *           |  still out of reach, and what remains is measured: React
 *           |  DOM 211 KB, zod 94 KB (the run and global event schemas
 *           |  validate every live event, so zod is needed at start),
 *           |  the router and query 90 KB, Motion's core 77 KB, Radix
 *           |  and floating-ui about 100 KB; the contracts the events
 *           |  need (flows, events, config, messages) about 25 KB; the
 *           |  rest is the thread, composer, rail and shell that an idle
 *           |  thread needs. Next candidates: the Composer's slash and
 *           |  mention pickers, the Rail's selection bar, and splitting
 *           |  events.ts so the shell validates only the global events.
 *           |  Lowered 26 Oct 2026 (EF1b), 1,356 KB raw and 435 KB gzip
 *           |  to 1,182 KB and 385 KB, budget +3%: the contracts package
 *           |  is marked free of side effects (a screen that needs one
 *           |  schema no longer brings the schemas of every other
 *           |  domain), and the thread screen (ThreadView, Message, the
 *           |  tool steps and what only they use) loads with its route.
 *           |  main.tsx asked the screens for their preload functions,
 *           |  which put whole screens in the first download; it asks
 *           |  for the chunks by path now.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

/**
 * The limits, in bytes. Raised on 31 Oct 2026, from
 * 1,216 / 397 KB to 500 KB gzip, with the raw limit in the same ratio: the
 * entry is served by Core on this computer, so its cost is parse and compile
 * time, and EF1's start-up budgets (scripts/perf/budgets.json: a usable window
 * in 2 s warm, 5 s cold) are the rule that decides. This leaves headroom.
 */
export const BUDGET = { raw: 1_530_000, gzip: 500_000 };

const STATIC_IMPORT = /(?:^|[;}\s,])(?:import|export)\s*(?:[^'"()]*?from\s*)?["']\.\/([^"']+\.js)["']/g;

/** The chunks the shell route needs before it can start, with their sizes. */
export function measureEntry(distDir) {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const entry = /<script[^>]*type="module"[^>]*src="\/assets\/([^"]+\.js)"/.exec(html)?.[1];
  if (!entry) throw new Error(`No module script in ${join(distDir, 'index.html')}; build the Cockpit first.`);
  const queue = [entry];
  for (const m of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\/assets\/([^"]+\.js)"/g))
    queue.push(m[1]);
  const seen = new Set();
  const chunks = [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const buf = readFileSync(join(distDir, 'assets', file));
    chunks.push({ file, raw: buf.length, gzip: gzipSync(buf).length });
    for (const m of buf.toString('utf8').matchAll(STATIC_IMPORT)) queue.push(m[1]);
  }
  chunks.sort((a, b) => b.raw - a.raw);
  return {
    entry,
    chunks,
    raw: chunks.reduce((n, c) => n + c.raw, 0),
    gzip: chunks.reduce((n, c) => n + c.gzip, 0),
  };
}

/** What is over budget, as sentences that say what to do. Empty when the build is within it. */
export function overBudget(measured, budget = BUDGET) {
  const kb = (n) => `${(n / 1000).toFixed(0)} KB`;
  const out = [];
  if (measured.raw > budget.raw)
    out.push(`The first download is ${kb(measured.raw)} raw; the budget is ${kb(budget.raw)}.`);
  if (measured.gzip > budget.gzip)
    out.push(`The first download is ${kb(measured.gzip)} gzipped; the budget is ${kb(budget.gzip)}.`);
  if (out.length)
    out.push(
      'Load the new code on demand (lazyRouteComponent, lazyHost, a dynamic import) or, if the growth is deliberate, say why and raise BUDGET in scripts/bundle-budget.mjs.',
    );
  return out;
}

function main() {
  const dist = process.argv[2] ?? 'dist';
  const m = measureEntry(dist);
  const kb = (n) => (n / 1000).toFixed(1).padStart(8);
  console.log(`First download (entry ${m.entry} and its static imports):`);
  for (const c of m.chunks) console.log(`  ${kb(c.raw)} KB raw ${kb(c.gzip)} KB gzip  ${c.file}`);
  console.log(
    `  ${kb(m.raw)} KB raw ${kb(m.gzip)} KB gzip  total (budget ${BUDGET.raw / 1000} / ${BUDGET.gzip / 1000})`,
  );
  const problems = overBudget(m);
  if (problems.length) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
