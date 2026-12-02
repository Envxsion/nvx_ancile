/**
 * ------------------------------------------------------------------
 *  Title    |  The live campaign runner
 *  Ref      |  live campaign · docs/specs/0.2.0/live-campaign.md
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Run one group of campaign scenarios, or all of them, on
 *           |  the stack you name, one group at a time, with a cap on
 *           |  each group and one on the whole campaign, then write a
 *           |  summary: pass, miss and not exercised per check, skipped
 *           |  scenarios and why, and the cost of each group.
 *  How      |    node scripts/live-campaign.mjs --list
 *           |    node scripts/live-campaign.mjs --live --core-url <url> \
 *           |      --data-dir data --workspace-dir data/workspace \
 *           |      auto            (a group; several may be named)
 *           |    node scripts/live-campaign.mjs --live ... --all
 *           |    node scripts/live-campaign.mjs --print --live ... --all
 *           |    node scripts/live-campaign.mjs --summarise [<folder>]
 *           |  Options: --campaign-cap USD (150) · --model <id> (Haiku
 *           |  5.5) · --runs N · --local-model <id> · --core-log <file>
 *           |  · --has hook,hook · --knowledge-down · --dry-run (the
 *           |  test profile, offline models; the lab starts its own
 *           |  stack) · --out <folder>.
 *  Note     |  `--live` is required to spend anything. The runner never
 *           |  starts or stops a stack, and never uses ports 7700, 7701,
 *           |  7911 or 5433 itself: the address is the one you give it.
 *           |  Each group is its own `live-lab` process, so a group that
 *           |  dies leaves the others' reports in the folder.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  capLeft,
  codingCommands,
  GROUPS,
  HAIKU,
  labArgs,
  renderSummary,
  summarise,
  TOTAL_CAP_USD,
} from './lib/campaign.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (n, d = '') => {
  const i = argv.indexOf(`--${n}`);
  return i === -1 ? d : (argv[i + 1] ?? d);
};
const flag = (n) => argv.includes(`--${n}`);
const VALUE_OPTS = new Set([
  'core-url',
  'data-dir',
  'workspace-dir',
  'campaign-cap',
  'model',
  'runs',
  'local-model',
  'core-log',
  'has',
  'out',
]);
const named = argv.filter((a, i) => !a.startsWith('--') && !VALUE_OPTS.has((argv[i - 1] ?? '').slice(2)));

if (flag('list')) {
  for (const [n, g] of Object.entries(GROUPS))
    console.log(`${n}\t${g.scenarios} scenarios\tcap $${g.cap}\test $${g.est}\t${g.label}`);
  console.log(
    'coding\tthe 13 coding stories, run by node scripts/live-campaign.mjs --coding (prints the commands)',
  );
  process.exit(0);
}

if (flag('coding')) {
  const c = codingCommands({
    coreUrl: opt('core-url') || '<core-url>',
    dataDir: opt('data-dir', 'data'),
    workspaceDir: opt('workspace-dir', 'data/workspace'),
    runs: opt('runs', '3'),
  });
  for (const r of c.runs) console.log(`# ${r.label} on ${r.model}, cap $${r.cap}\n${r.argv.join(' ')}\n`);
  for (const r of c.compares) console.log(`# compare\n${r.argv.join(' ')}\n`);
  console.log(`# ${c.note}`);
  process.exit(0);
}

const out = resolve(
  ROOT,
  opt(
    'out',
    join(
      'docs',
      'specs',
      '0.2.0',
      'live-campaign',
      new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'),
    ),
  ),
);
const readReports = (dir) => {
  const reports = {};
  for (const f of existsSync(dir) ? readdirSync(dir) : [])
    if (f.endsWith('.json') && !f.startsWith('summary') && !f.startsWith('coding-'))
      reports[f.replace(/\.json$/, '')] = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  return reports;
};
const write = (dir, cap) => {
  const s = summarise(readReports(dir));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(s, null, 2)}\n`);
  writeFileSync(join(dir, 'summary.md'), renderSummary(s, { cap }));
  return s;
};

if (flag('summarise')) {
  const s = write(resolve(ROOT, named[0] ?? out), Number(opt('campaign-cap', TOTAL_CAP_USD)));
  console.log(renderSummary(s));
  process.exit(s.ok ? 0 : 1);
}

const dry = flag('dry-run');
if (!dry && !flag('live')) {
  console.error(
    'Say which: --live (the stack at --core-url, real models) or --dry-run (the test profile, offline).',
  );
  process.exit(2);
}
if (!dry && !opt('core-url')) {
  console.error('A live run needs --core-url <the stack under test>.');
  process.exit(2);
}
const groups = flag('all') ? Object.keys(GROUPS) : named;
if (!groups.length) {
  console.error(`Name a group (${Object.keys(GROUPS).join(', ')}) or pass --all.`);
  process.exit(2);
}
const opts = {
  coreUrl: opt('core-url'),
  dataDir: opt('data-dir', 'data'),
  workspaceDir: opt('workspace-dir', 'data/workspace'),
  model: opt('model', HAIKU),
  runs: opt('runs'),
  localModel: opt('local-model'),
  coreLog: opt('core-log'),
  has: opt('has'),
  knowledgeDown: flag('knowledge-down'),
  dry,
};
const cap = Number(opt('campaign-cap', TOTAL_CAP_USD));

mkdirSync(out, { recursive: true });
let exit = 0;
for (const name of groups) {
  const g = GROUPS[name];
  const args = labArgs(name, { ...opts, report: join(out, `${name}.json`) });
  if (flag('print')) {
    console.log(`node ${args.join(' ')}`);
    continue;
  }
  const so = summarise(readReports(out));
  const gate = capLeft({ spent: so.total, cap, next: { est: g.cap } });
  if (!gate.ok) {
    console.log(`SKIP ${name}: ${gate.reason}`);
    exit = 1;
    break;
  }
  console.log(`\n=== ${name}: ${g.label} (cap $${g.cap}) ===`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  if (r.status) exit = 1;
}
if (!flag('print')) {
  const s = write(out, cap);
  console.log(`\n${renderSummary(s, { cap })}\nFolder: ${out}`);
  if (!s.ok) exit = 1;
}
process.exit(exit);
