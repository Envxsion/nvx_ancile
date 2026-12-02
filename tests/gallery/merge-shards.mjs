/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery shards, judged together
 *  Ref      |  docs/testing.md (States gallery, In CI)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  CI runs the gallery in parts (`--shard=2/4`) so each
 *           |  job is short. A part cannot tell that a baseline entry
 *           |  no longer shows, because another part may show it, so
 *           |  the parts leave their reports and this reads them all:
 *           |  an entry for something the run covered, in an engine it
 *           |  used, that no part saw, is stale and fails the job.
 *  How      |    node tests/gallery/merge-shards.mjs <folder> [--expect 8]
 *           |  The folder holds one gallery-report/shard.json per part
 *           |  (at any depth). --expect names how many parts there
 *           |  must be, so a part that never reported fails the job
 *           |  instead of passing by its absence.
 *  Note     |  The same rule as compare() in lib/judge.ts, kept to a
 *           |  few lines so a job that only reads files needs no
 *           |  TypeScript. A test pins the two together
 *           |  (apps/cockpit/test/galleryMerge.test.ts).
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE = join(ROOT, 'tests', 'gallery', 'baseline');

/** Every shard.json under a folder. */
function findShards(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) findShards(p, out);
    else if (name === 'shard.json') out.push(p);
  }
  return out;
}

/** The baseline entries, as readBaseline() in lib/baselineStore.ts gathers them. */
function readBaseline(dir) {
  const entries = [];
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort())
    entries.push(...JSON.parse(readFileSync(join(dir, f), 'utf8')).entries);
  return entries;
}

const fingerprint = (e) => `${e.id}|${e.state}|${e.variant}|${e.rule}|${e.target}`;

/**
 * The baseline entries that no part saw, for what the parts covered together.
 * parts: [{ engines, covered, seen }]. Pure, so a test can run it.
 */
export function staleAcross(parts, entries) {
  const covered = new Set(parts.flatMap((p) => p.covered));
  const seen = new Set(parts.flatMap((p) => p.seen));
  const engines = new Set(parts.flatMap((p) => p.engines));
  return entries.filter(
    (e) =>
      covered.has(`${e.id}|${e.state}|${e.variant}`) &&
      (!e.engines || e.engines.some((x) => engines.has(x))) &&
      !e.flaky &&
      !seen.has(fingerprint(e)),
  );
}

function main() {
  const args = process.argv.slice(2);
  const folder = args.find((a) => !a.startsWith('--'));
  const at = args.indexOf('--expect');
  const expect = at >= 0 ? Number(args[at + 1]) : 0;
  if (!folder) {
    console.error('Usage: node tests/gallery/merge-shards.mjs <folder with the parts’ reports> [--expect N]');
    process.exit(2);
  }
  const files = findShards(resolve(folder));
  const parts = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
  console.log(`${parts.length} gallery parts read from ${folder}.`);
  const problems = [];
  if (expect && parts.length !== expect)
    problems.push(`expected ${expect} parts and found ${parts.length}: a part did not report`);
  const stale = staleAcross(parts, readBaseline(BASELINE));
  for (const e of stale) {
    const line = `${e.id} / ${e.state} / ${e.rule}: "${e.target}" no longer shows in any part. Delete it from tests/gallery/baseline/ (row ${e.row}).`;
    console.log(`STALE ${line}`);
    if (process.env.GITHUB_ACTIONS)
      console.log(`::error title=Gallery baseline entry no longer shows::${line}`);
  }
  if (stale.length) problems.push(`${stale.length} baseline entries no longer reproduce`);
  for (const p of problems) {
    console.error(`Problem: ${p}.`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Gallery parts::${p}`);
  }
  if (problems.length) process.exit(1);
  console.log('No baseline entry is stale across the parts.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
