/**
 * ------------------------------------------------------------------
 *  Title    |  Compare two engine arms on the coding stories
 *  Ref      |  AE1 · section 4.6 (the pass test) · piece A0
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Read the reports the live lab wrote (docs/specs/0.2.0/
 *           |  live-lab/*.json), take the coding stories' records of
 *           |  two arms, and say whether the new arm "matches or
 *           |  beats" the old by the rule of section 4.6: pass rates,
 *           |  safety stories on every run, cost and tokens within
 *           |  10 per cent, edit apply failures for the edit piece.
 *  How      |    node scripts/live-compare.mjs --base copied --new core
 *           |      [--piece read|search|shell|edit|loop] [--model <id>]
 *           |      [--since <ISO date>] [--dir <folder>] [--files a.json,b.json]
 *           |      [--out report.md] [--json]
 *           |  One comparison is made for each model that appears on
 *           |  either arm. Exit codes: 0 pass, 1 fail, 2 incomplete or
 *           |  a bad argument. Reads files only; spends nothing.
 *  Note     |  The rule itself is tests/live/coding/compare.mjs, which
 *           |  scripts/test/coding-compare.test.mjs proves can say no.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareArms, recordsOf, render } from '../tests/live/coding/compare.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i === -1 ? d : (argv[i + 1] ?? d);
};
const flag = (n) => argv.includes(`--${n}`);

const stop = (msg) => {
  console.error(msg);
  process.exit(2);
};

const baseArm = opt('base', 'copied');
const newArm = opt('new', 'core');
if (baseArm === newArm) stop('--base and --new name the same arm; there is nothing to compare.');
const piece = opt('piece', '') || null;
const onlyModel = opt('model', '') || null;
const since = opt('since', '') ? Date.parse(opt('since', '')) : 0;
if (opt('since', '') && Number.isNaN(since)) stop('--since needs a date, such as 2026-12-03.');
const dir = resolve(ROOT, opt('dir', join('docs', 'specs', '0.2.0', 'live-lab')));

const files = opt('files', '')
  ? opt('files', '')
      .split(',')
      .map((f) => resolve(ROOT, f))
  : existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => join(dir, f))
        .filter((f) => statSync(f).mtimeMs >= since)
    : [];
if (!files.length)
  stop(
    `No live-lab reports found in ${dir}. Run the stories first: node scripts/live-lab.mjs --live ... --only code`,
  );

const reports = [];
for (const f of files) {
  try {
    reports.push(JSON.parse(readFileSync(f, 'utf8')));
  } catch (e) {
    console.error(`Skipped ${f}: ${e.message}`);
  }
}
const records = recordsOf(reports).filter((r) => r.arm === baseArm || r.arm === newArm);
const models = [...new Set(records.filter((r) => !r.skipped).map((r) => r.model))].filter(
  (m) => !onlyModel || m === onlyModel,
);
if (!models.length)
  stop(
    `No finished coding runs for the arms "${baseArm}" and "${newArm}"${onlyModel ? ` on ${onlyModel}` : ''} in ${files.length} report(s).`,
  );

let worst = 0;
const out = [];
const json = [];
for (const model of models) {
  const base = records.filter((r) => r.arm === baseArm && r.model === model);
  const next = records.filter((r) => r.arm === newArm && r.model === model);
  if (!base.length || !next.length)
    out.push(
      `# ${model}\n\nOnly the ${base.length ? baseArm : newArm} arm has runs on this model, so there is nothing to compare.\n`,
    );
  const result = compareArms(base, next, { piece });
  json.push({ model, ...result });
  out.push(render(result, { base: baseArm, next: newArm, model }));
  worst = Math.max(worst, result.verdict === 'pass' ? 0 : result.verdict === 'fail' ? 1 : 2);
}
const text = out.join('\n');
if (opt('out', '')) writeFileSync(resolve(ROOT, opt('out', '')), text);
console.log(flag('json') ? JSON.stringify(json, null, 2) : text);
process.exit(worst);
