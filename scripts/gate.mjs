/**
 * ------------------------------------------------------------------
 *  Title    |  The gate: checks to run before a change is merged
 *  Ref      |  DX6 · scripts/gate.json
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  A few minutes that catch the bugs the full suites kept
 *           |  catching a day late: a change that breaks a rule only a
 *           |  guard test knows (the line caps, the purge plans,
 *           |  reduced motion, tokens, the route inventory). Run it
 *           |  before a change is merged, and again on the branch
 *           |  after each merge.
 *  How      |  node scripts/gate.mjs [--base ref] [--skip a,b] [--list]
 *           |  1. coverage: every test that reads the tree is listed in
 *           |     gate.json as a guard or as batch-only, with a reason
 *           |  2. guards: every listed guard, per package
 *           |  3. typecheck: each touched package (and the packages
 *           |     that use contracts or aperture when those changed)
 *           |  4. lint: biome on the changed files
 *           |  5. related: vitest related on the changed sources
 *           |  6. docs: docs-compile --check
 *           |  7. rust: cargo check when the desktop shell changed
 *           |  "Changed" is the work since the merge base with
 *           |  release/0.2.0 (or the last commit, on the release
 *           |  branch itself), plus anything not committed yet.
 *  Note     |  Never starts a server, touches no port and no data.
 *           |  Cargo runs with two jobs (memory). Exit 1 on any failure,
 *           |  with the step and the end of its output.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const skip = new Set((opt('skip', '') ?? '').split(',').filter(Boolean));
const CONFIG = JSON.parse(readFileSync(join(ROOT, 'scripts', 'gate.json'), 'utf8'));

/** Packages with a tsconfig and a vitest run of their own, by folder. */
export const PACKAGES = [
  'packages/contracts',
  'packages/aperture',
  'services/core',
  'services/controller',
  'apps/cockpit',
];
/** A change here can break the types of these. */
const DEPENDENTS = {
  'packages/contracts': ['services/core', 'services/controller', 'apps/cockpit'],
  'packages/aperture': ['apps/cockpit'],
};
/** A test that reads folders: a guard of the tree, or batch-only. */
export const SCANS = /readdirSync|readdir\(|globSync|ls-files|sources\(\)/;

const run = (cmd, args, cwd = ROOT) => {
  const t = Date.now();
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    windowsHide: true,
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, CARGO_BUILD_JOBS: '2', FORCE_COLOR: '0' },
  });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, s: (Date.now() - t) / 1000 };
};
const git = (...a) => run('git', a).out.trim();
const lines = (s) => s.split(/\r?\n/).filter(Boolean);

export function baseRef() {
  const given = opt('base', null);
  if (given) return given;
  const head = git('rev-parse', 'HEAD');
  const mb = git('merge-base', 'HEAD', 'release/0.2.0');
  return mb && mb !== head ? mb : 'HEAD~1';
}

export function changedFiles(base = baseRef()) {
  const committed = lines(git('diff', '--name-only', `${base}...HEAD`));
  const open = lines(git('status', '--porcelain', '--untracked-files=all')).map((l) =>
    l.slice(3).replace(/^.* -> /, ''),
  );
  return [...new Set([...committed, ...open])]
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => existsSync(join(ROOT, p)));
}

/** Is this repo path covered by an entry (a file, or a folder prefix)? */
const covered = (path, entries) =>
  entries.some((e) => path === e || path.startsWith(`${e.replace(/\/$/, '')}/`));

/** Every test that reads folders, listed neither as a guard nor as batch-only. */
export function uncovered(config = CONFIG) {
  const tests = lines(
    git('ls-files', '-co', '--exclude-standard', '--', ...PACKAGES.map((p) => `${p}/test`)),
  ).filter((p) => /\.test\.(ts|tsx|mts|mjs)$/.test(p));
  const guards = Object.entries(config.guards).flatMap(([pkg, list]) => list.map((e) => `${pkg}/${e}`));
  const batch = Object.keys(config.batchOnly ?? {});
  return tests.filter((t) => {
    if (covered(t, guards) || covered(t, batch)) return false;
    try {
      return SCANS.test(readFileSync(join(ROOT, t), 'utf8'));
    } catch {
      return false;
    }
  });
}

const NEARBY_CAP = 15;
/** File names too common to say which tests are near: they count only inside their own area. */
const GENERIC = new Set([
  'index',
  'service',
  'routes',
  'types',
  'api',
  'store',
  'repo',
  'utils',
  'util',
  'helpers',
]);

/**
 * The tests near a change, relative to the package: the tests that changed, the test folder of each changed
 * source's area (src/memory/x.ts -> test/memory), and test files named after the source or its area. Capped, with
 * the tests named after the file first.
 */
export function nearbyTests(pkg, srcs, touchedTests = []) {
  const all = lines(git('ls-files', '-co', '--exclude-standard', '--', `${pkg}/test`))
    .filter((t) => /\.test\.(ts|tsx|mts)$/.test(t) && !t.includes('.pg.') && !t.includes('.boot.'))
    .map((t) => t.slice(pkg.length + 1));
  const named = new Set();
  const area = new Set();
  for (const s of srcs) {
    const parts = s.split('/');
    const base = (parts.at(-1) ?? '').replace(/\.(tsx?|mts)$/, '').toLowerCase();
    const dir = parts.length > 2 ? (parts[1] ?? '').toLowerCase() : '';
    for (const t of all) {
      const low = t.toLowerCase();
      const file = low.split('/').at(-1) ?? '';
      const inArea = dir !== '' && low.includes(dir);
      if (base.length >= 4 && (!GENERIC.has(base) || inArea) && file.includes(base)) named.add(t);
      else if (dir && (low.startsWith(`test/${dir}/`) || (dir.length >= 4 && file.startsWith(dir))))
        area.add(t);
    }
  }
  const own = touchedTests.map((t) => t.slice(pkg.length + 1));
  return [...new Set([...own, ...named, ...area])].slice(0, Math.max(NEARBY_CAP, own.length));
}

const tail = (s, n = 40) => lines(s).slice(-n).join('\n');
const results = [];
function step(name, fn) {
  if (skip.has(name)) {
    results.push({ name, ok: true, note: 'skipped' });
    return;
  }
  const t = Date.now();
  process.stdout.write(`gate: ${name} ... `);
  const r = fn();
  const s = ((Date.now() - t) / 1000).toFixed(0);
  results.push({ name, s, ...r });
  console.log(r.ok ? `ok (${s} s)${r.note ? `, ${r.note}` : ''}` : `FAILED (${s} s)`);
  if (!r.ok && r.detail) console.log(`${r.detail}\n`);
}

function main() {
  const base = baseRef();
  const changed = changedFiles(base);
  if (argv.includes('--list')) {
    console.log(`base ${base}\n${changed.join('\n')}`);
    return 0;
  }
  console.log(`gate: ${changed.length} changed file(s) since ${base.slice(0, 12)}`);

  step('coverage', () => {
    const miss = uncovered();
    return miss.length
      ? {
          ok: false,
          detail: `These tests read folders but are not in scripts/gate.json (add each to guards, or to batchOnly with a reason):\n${miss.join('\n')}`,
        }
      : { ok: true };
  });

  step('guards', () => {
    const bad = [];
    let n = 0;
    for (const [pkg, list] of Object.entries(CONFIG.guards)) {
      const r = run('npx', ['vitest', 'run', ...list, '--maxWorkers=3', '--reporter=dot'], join(ROOT, pkg));
      n += list.length;
      if (!r.ok) bad.push(`${pkg}:\n${tail(r.out)}`);
    }
    return bad.length ? { ok: false, detail: bad.join('\n\n') } : { ok: true, note: `${n} entries` };
  });

  const touched = new Set(PACKAGES.filter((p) => changed.some((f) => f.startsWith(`${p}/`))));
  for (const p of [...touched]) for (const d of DEPENDENTS[p] ?? []) touched.add(d);

  step('typecheck', () => {
    const bad = [];
    for (const p of touched) {
      const r = run('npx', ['tsc', '--noEmit', '-p', p]);
      if (!r.ok) bad.push(`${p}:\n${tail(r.out, 25)}`);
    }
    return bad.length
      ? { ok: false, detail: bad.join('\n\n') }
      : { ok: true, note: [...touched].join(', ') || 'nothing touched' };
  });

  step('lint', () => {
    const files = changed.filter(
      (f) => /\.(ts|tsx|mts|mjs|js|json|css)$/.test(f) && !f.startsWith('apps/site/'),
    );
    if (!files.length) return { ok: true, note: 'no files' };
    // A Windows command line holds about 8,000 characters, so a large change is checked in batches.
    const batches = [];
    let batch = [];
    let size = 0;
    for (const f of files) {
      if (size + f.length + 1 > 6000 && batch.length) {
        batches.push(batch);
        batch = [];
        size = 0;
      }
      batch.push(f);
      size += f.length + 1;
    }
    if (batch.length) batches.push(batch);
    for (const b of batches) {
      const r = run('npx', ['biome', 'check', '--diagnostic-level=error', '--no-errors-on-unmatched', ...b]);
      if (!r.ok) return { ok: false, detail: tail(r.out) };
    }
    return { ok: true, note: `${files.length} files` };
  });

  // 30 Nov: `vitest related` on a file much of Core imports (memory/service.ts) took 691 s of an 880 s gate. The
  // default is the tests near the change, capped (nearbyTests); the whole related set runs with --related.
  step('related', () => {
    const bad = [];
    const notes = [];
    for (const p of PACKAGES) {
      const srcs = changed
        .filter((f) => f.startsWith(`${p}/src/`) && /\.(ts|tsx)$/.test(f))
        .map((f) => f.slice(p.length + 1));
      const own = changed.filter((f) => f.startsWith(`${p}/test/`) && /\.test\.(ts|tsx|mts)$/.test(f));
      if (!srcs.length && !own.length) continue;
      const files = argv.includes('--related') ? null : nearbyTests(p, srcs, own);
      if (files && !files.length) continue;
      const args = files
        ? ['vitest', 'run', ...files, '--maxWorkers=3', '--reporter=dot', '--passWithNoTests']
        : ['vitest', 'related', '--run', ...srcs, '--maxWorkers=3', '--reporter=dot', '--passWithNoTests'];
      const r = run('npx', args, join(ROOT, p));
      notes.push(`${p} (${files ? `${files.length} nearby` : `related to ${srcs.length}`})`);
      if (!r.ok) bad.push(`${p}:\n${tail(r.out)}`);
    }
    return bad.length
      ? { ok: false, detail: bad.join('\n\n') }
      : { ok: true, note: notes.join(', ') || 'no sources' };
  });

  step('docs', () => {
    const r = run('node', ['scripts/docs-compile.mjs', '--check']);
    return r.ok
      ? { ok: true }
      : { ok: false, detail: `${tail(r.out, 10)}\nRun: node scripts/docs-compile.mjs` };
  });

  step('rust', () => {
    if (!changed.some((f) => f.startsWith('apps/desktop/src-tauri/')))
      return { ok: true, note: 'no Rust changed' };
    const dir = join(ROOT, 'apps/desktop/src-tauri');
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return { ok: true, note: 'no desktop shell' };
    const r = run('cargo', ['check', '--tests', '--quiet'], dir);
    return r.ok ? { ok: true } : { ok: false, detail: tail(r.out) };
  });

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\ngate: FAILED: ${failed.map((r) => r.name).join(', ')}` : '\ngate: passed');
  return failed.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
