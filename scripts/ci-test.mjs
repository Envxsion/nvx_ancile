/**
 * ------------------------------------------------------------------
 *  Title    |  Workspace test runner for CI
 *  Ref      |  docs/testing.md (Where CI runs it)
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Run one script (`test` by default, or `test:boot`) in
 *           |  every workspace package that has it, and say in the
 *           |  public annotations which tests failed.
 *  How      |    node scripts/ci-test.mjs                  every package's test script
 *           |    node scripts/ci-test.mjs test:boot        the boot suites
 *           |    node scripts/ci-test.mjs test --coverage  extra arguments go to each script
 *           |  Every package runs, so one failure never hides another
 *           |  (pnpm's --no-bail); the exit code is 1 when any failed.
 *           |  CI_TEST_JOBS sets how many run at once (default 2).
 *           |  A package that exits non-zero always gets one ::error
 *           |  annotation with its name and the last 40 lines it printed
 *           |  (scripts/ci-annotate.mjs), whatever runner it used and
 *           |  however it failed; so does a crash of this script.
 *  Note     |  Why not `pnpm -r run test`: pnpm puts the package's name
 *           |  in front of every line it prints ("services/core test: "),
 *           |  and GitHub reads a workflow command (::error, which the
 *           |  vitest github-actions reporter prints for each failing
 *           |  test, with its file and line) only at the very start of
 *           |  a line. So the annotations never appeared. Here each
 *           |  package runs by itself (`pnpm -C <dir>`, which prints no
 *           |  prefix) and its output is printed whole, in a log group,
 *           |  when it ends, with each annotation's file given from the
 *           |  repository's root.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crashAnnotation, escapeProperty, failureAnnotation } from './ci-annotate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [script = 'test', ...extra] = process.argv.slice(2);
// Two at a time, not pnpm's four: Core's and the Cockpit's suites each start a worker per core, and four of them on
// a hosted runner's two to four cores push the git and process tests past their time limits.
const JOBS = Math.max(1, Number(process.env.CI_TEST_JOBS) || 2);
const ON_GITHUB = process.env.GITHUB_ACTIONS === 'true';

/** The workspace's package folders, from pnpm-workspace.yaml (`dir/*` or a folder). */
function workspaceDirs() {
  const text = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [...text.matchAll(/^\s+-\s+'?([^'\s#]+)'?\s*$/gm)].map((m) => m[1]);
  const dirs = [];
  for (const g of globs) {
    if (g.endsWith('/*')) {
      const base = join(ROOT, g.slice(0, -2));
      if (!existsSync(base)) continue;
      for (const e of readdirSync(base, { withFileTypes: true }))
        if (e.isDirectory() && existsSync(join(base, e.name, 'package.json'))) dirs.push(join(base, e.name));
    } else if (existsSync(join(ROOT, g, 'package.json'))) dirs.push(join(ROOT, g));
  }
  return dirs.sort();
}

const packages = workspaceDirs()
  .map((dir) => ({ dir, pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }))
  .filter(({ pkg }) => pkg.scripts?.[script])
  .map(({ dir, pkg }) => ({
    dir,
    name: pkg.name ?? relative(ROOT, dir),
    where: relative(ROOT, dir).replace(/\\/g, '/'),
  }));

/**
 * Leave once everything printed has been written. On Linux and macOS a runner's stdout is a pipe, and `process.exit()`
 * drops what the pipe has not taken yet: with a long log (a package's whole output is written in one piece) the last
 * annotations were lost and the job ended with only "Process completed with exit code 1". Windows writes pipes at once,
 * which is why only Linux and macOS lost them. A write's callback runs after every write before it.
 */
function leave(code) {
  process.exitCode = code;
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

// A failure of the runner itself, not of a package, must be said in the annotations too: without this the job ends with
// only "Process completed with exit code 1".
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (err) => {
    const what = event === 'uncaughtException' ? 'an unhandled error' : 'an unhandled promise rejection';
    if (ON_GITHUB) console.log(crashAnnotation(`The test runner stopped on ${what}`, err));
    console.error(err);
    leave(1);
  });
}

if (packages.length === 0) {
  const why = `No workspace package has a "${script}" script.`;
  if (ON_GITHUB) console.log(crashAnnotation(why, why));
  console.error(why);
  leave(1);
  await new Promise(() => {}); // leave() ends the process once the output is written
}
console.log(`Running "${script}" in ${packages.length} packages, ${JOBS} at a time.`);

/** Run one package and give back what it printed, in one piece. */
function run({ dir, where, name }) {
  return new Promise((done) => {
    const started = Date.now();
    const chunks = [];
    // `pnpm -C dir run script -- args`: pnpm drops the `--`, as it does for `pnpm run`.
    const child = spawn('pnpm', ['-C', dir, 'run', script, ...extra], {
      cwd: ROOT,
      env: process.env,
      shell: process.platform === 'win32',
    });
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('error', (e) => {
      chunks.push(Buffer.from(`Could not start pnpm: ${e.message}\n`));
      done({
        where,
        name,
        code: 1,
        signal: null,
        out: Buffer.concat(chunks).toString('utf8'),
        ms: Date.now() - started,
      });
    });
    child.on('close', (code, signal) =>
      done({
        where,
        name,
        code: code ?? 1,
        signal,
        out: Buffer.concat(chunks).toString('utf8'),
        ms: Date.now() - started,
      }),
    );
  });
}

const unescapeProperty = (s) =>
  s
    .replace(/%3A/g, ':')
    .replace(/%2C/g, ',')
    .replace(/%0D/g, '\r')
    .replace(/%0A/g, '\n')
    .replace(/%25/g, '%');

/**
 * Vitest names the failing file by its full path on the runner. An annotation wants it from the
 * repository's root, which is how GitHub finds the file and shows the line in the change.
 */
function fromRepoRoot(text) {
  return text.replace(/^(::(?:error|warning|notice) file=)([^,\r\n]*)/gm, (whole, head, file) => {
    const absolute = resolve(unescapeProperty(file));
    const rel = relative(ROOT, absolute);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return whole;
    return `${head}${escapeProperty(rel.replace(/\\/g, '/'))}`;
  });
}

const failed = [];
const queue = [...packages];
async function worker() {
  for (let p = queue.shift(); p; p = queue.shift()) {
    const r = await run(p);
    const seconds = Math.round(r.ms / 1000);
    const verdict = r.code === 0 ? 'passed' : `FAILED (exit ${r.code})`;
    if (ON_GITHUB) console.log(`::group::${r.where} ${script}: ${verdict} in ${seconds}s`);
    else console.log(`\n===== ${r.where} ${script}: ${verdict} in ${seconds}s =====`);
    // Workflow commands count only at the start of a line: the package's output goes out as it was written.
    const out = fromRepoRoot(r.out);
    process.stdout.write(out.endsWith('\n') ? out : `${out}\n`);
    if (ON_GITHUB) console.log('::endgroup::');
    if (r.code !== 0) {
      failed.push(r.where);
      // Always one annotation for a package that did not pass, with the last lines it printed: a crash, an
      // unhandled error, a runner that is not vitest, or a process stopped from outside writes none of its own.
      if (ON_GITHUB) console.log(failureAnnotation({ ...r, script }));
    }
  }
}
await Promise.all(Array.from({ length: Math.min(JOBS, packages.length) }, worker));

if (failed.length) {
  console.error(
    `\n${failed.length} of ${packages.length} packages failed ${script}: ${failed.sort().join(', ')}`,
  );
  // Not process.exit(): it would drop whatever the pipe has not taken yet (see `leave`).
  process.exitCode = 1;
} else console.log(`\nAll ${packages.length} packages passed ${script}.`);
