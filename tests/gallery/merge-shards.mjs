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
 *           |  It also gathers the faults outside the baseline that
 *           |  every part found (GL1), so one run says all of them:
 *           |  at most 10 annotations (GitHub drops the rest), one per
 *           |  story and check with its count and an example, and the
 *           |  full list in the job summary ($GITHUB_STEP_SUMMARY).
 *  How      |    node tests/gallery/merge-shards.mjs <folder> [--expect 8]
 *           |  The folder holds one gallery-report/shard.json per part
 *           |  (at any depth), and beside it results.json, where the
 *           |  part listed its new faults. --expect names how many
 *           |  parts there must be, so a part that never reported
 *           |  fails the job instead of passing by its absence.
 *  Note     |  The same rule as compare() in lib/judge.ts, kept to a
 *           |  few lines so a job that only reads files needs no
 *           |  TypeScript. A test pins the two together
 *           |  (apps/cockpit/test/galleryMerge.test.ts). The grouping
 *           |  and the wording are in lib/groups.mjs.
 * ------------------------------------------------------------------
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annotation,
  faultFinding,
  groupFaults,
  mergeFresh,
  pickFindings,
  plural,
  staleFindings,
  summaryMarkdown,
} from './lib/groups.mjs';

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

/**
 * What the parts say together: what is wrong, the new faults and the stale entries, and the annotations to show.
 * parts: each part's shard.json; results: each part's results.json (its `fresh` lists the faults the baseline does
 * not). Pure, so a test can run it.
 */
export function judgeParts({ parts, results, entries, expect = 0 }) {
  const problems = [];
  const first = [];
  if (expect && parts.length !== expect) {
    const p = `expected ${expect} parts and found ${parts.length}: a part did not report`;
    problems.push(p);
    first.push({ title: 'Gallery parts', message: p, count: 1 });
  }
  const faults = mergeFresh(results);
  const stale = staleAcross(parts, entries);
  const groups = groupFaults(faults);
  if (faults.length)
    problems.push(
      `${plural(faults.length, 'fault')} not in the baseline, in ${plural(groups.length, 'group')} (listed in the job summary)`,
    );
  if (stale.length)
    problems.push(
      `${plural(stale.length, 'baseline entry', 'baseline entries')} no longer ${stale.length === 1 ? 'shows' : 'show'} in any part`,
    );
  const findings = pickFindings(first, [...groups.map(faultFinding), ...staleFindings(stale)]);
  return { problems, faults, stale, findings };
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
  // A part's results.json sits beside its shard.json and lists the faults it found that the baseline does not.
  const results = files.map((f) => {
    const p = join(dirname(f), 'results.json');
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
  });
  console.log(`${parts.length} gallery parts read from ${folder}.`);
  const { problems, faults, stale, findings } = judgeParts({
    parts,
    results,
    entries: readBaseline(BASELINE),
    expect,
  });
  // The log says every one, a line each, for whoever searches it.
  for (const f of faults)
    console.log(
      `FAULT ${f.id} / ${f.state} / ${f.rule}${f.variant === 'base' ? '' : ` [${f.variant}]`}: ${f.message} (${f.engines.join(', ')})`,
    );
  for (const e of stale)
    console.log(
      `STALE ${e.id} / ${e.state} / ${e.rule}: "${e.target}" no longer shows in any part. Delete it from tests/gallery/baseline/ (row ${e.row}).`,
    );
  // GitHub keeps ten annotations a step and drops the rest: one per group, the job summary holds every fault.
  if (process.env.GITHUB_ACTIONS) for (const f of findings) console.log(annotation(f));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      summaryMarkdown({
        title: 'States gallery, all parts together',
        parts: parts.length,
        problems,
        faults,
        stale,
      }),
    );
  for (const p of problems) console.error(`Problem: ${p}.`);
  if (problems.length) process.exit(1);
  console.log('Every part reported, no fault is outside the baseline and no baseline entry is stale.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
