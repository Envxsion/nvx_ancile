#!/usr/bin/env node
/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm start
 *  Ref      |  DESIGN.md §14 (boot tests), ROADMAP.md Phase 1
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Boot Ancile identically every time: Postgres, then
 *           |  migrations, then each service's boot suite in
 *           |  dependency order, then every service in dev mode.
 *  How      |  A failing boot suite blocks startup (ANCILE_BOOT_TESTS
 *           |  = strict), prints what failed and the remediation the
 *           |  test declared. Ctrl+C stops everything it started.
 *  Note     |  Boot tests report remediation by printing lines that
 *           |  start with "remediation:"; this script surfaces them.
 *           |  Flags: --skip-tests  --only=core,knowledge
 *           |         --no-start (run checks and exit)
 *           |         --e2e (test profile: own database and data folder)
 *           |         --built (the Cockpit as the built app on its
 *           |         usual port, rebuilt only when a source changed;
 *           |         faster, and what the desktop app ships)
 *           |         --no-open (the first start in a data folder
 *           |         connects your browser to Core, which answers only
 *           |         its owner (docs/api.md); this does not)
 * ------------------------------------------------------------------
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { forwardLogs, startControl, stopChild } from './control.mjs';
import { cockpitStale } from './lib/built.mjs';
import { cargoOnPath, ensureHelper } from './lib/ptyhelper.mjs';
import { c, killTree, mark, probe, ROOT, readEnv, run, sleep, startPrefixed } from './lib.mjs';
import {
  askYesNo,
  cockpitAddress,
  confirmInTerminal,
  describeRequest,
  ensureCockpitLabel,
  keyFileIn,
  openBrowser,
  pairUrl,
  readKeyFile,
} from './local-api.mjs';
import {
  AGENT_DIR,
  agentEnv,
  composeEnv,
  PROFILE_FILE,
  reapPorts,
  reapStale,
  recordPids,
  servicePorts,
  startPostgres,
} from './runtime.mjs';

const args = new Set(process.argv.slice(2));
const flag = (name) => [...args].find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const only = flag('only')?.split(',');
// Everyday use runs the built Cockpit (scripts/lib/built.mjs), not the Vite dev server.
const built = args.has('--built');
// `pnpm start:e2e` (or --e2e): a separate database and data folder for test runs.
if (args.has('--e2e')) process.env.ANCILE_PROFILE = 'e2e';

const t0 = Date.now();
const elapsed = () => c.dim(`${((Date.now() - t0) / 1000).toFixed(1)}s`);

function header(text) {
  console.log(`\n${mark.step} ${c.bold(text)}`);
}

function die(title, hint, detail) {
  console.log(`\n${mark.fail} ${c.bold(title)}`);
  if (detail)
    console.log(
      c.dim(
        detail
          .trimEnd()
          .split(/\r?\n/)
          .slice(-25)
          .map((l) => `    ${l}`)
          .join('\n'),
      ),
    );
  console.log(`\n  ${c.warn('What to do:')} ${hint}\n`);
  process.exit(1);
}

console.log(`\n${c.signal('◖◗')} ${c.bold('NVX Ancile')} ${c.dim('booting')}`);

// --- 1. Environment -----------------------------------------------------------
// No Docker and no .env required (DESIGN.md §1.4). A .env, when present,
// overrides the per-machine secrets the runtime generates on first boot.
header('Environment');
const hasEnvFile = existsSync(join(ROOT, '.env'));
const env = composeEnv(readEnv());
for (const tool of ['uv', 'pnpm']) {
  if (!probe(tool))
    die(`${tool} is not installed or not on PATH`, 'Run `pnpm doctor` for install instructions.');
}
// Bun runs the Agent Engine (the lab). Optional: everything else works without it.
const bunVersion = probe('bun');
const hasBun = Boolean(bunVersion);
if (hasBun) {
  // The engine names the Bun it was moved to (packageManager "bun@x.y.z"); an older one may not run it.
  const wanted = /bun@(\d+)\.(\d+)\.(\d+)/.exec(
    readFileSync(join(ROOT, 'vendor', 'opencode', 'package.json'), 'utf8'),
  );
  const have = /(\d+)\.(\d+)\.(\d+)/.exec(bunVersion);
  const older =
    wanted && have && [1, 2, 3].map((i) => Number(have[i]) - Number(wanted[i])).find((d) => d !== 0) < 0;
  if (older)
    console.log(
      `  ${mark.warn} The lab wants Bun ${wanted.slice(1).join('.')}, and this computer has ${have.slice(1).join('.')} ${c.dim('· run `bun upgrade`')}`,
    );
}
if (!hasBun)
  console.log(
    `  ${mark.warn} Bun is not installed, so the lab (Agent Engine) will not start ${c.dim('· https://bun.sh')}`,
  );

// Processes from a previous `pnpm start` that was killed rather than stopped
// (Windows does not take children down with their parent). Reap them first
// so ports are free and no worker runs twice.
reapStale();
reapPorts(servicePorts(env));
const childEnv = { ...env, NODE_ENV: env.NODE_ENV ?? 'development' };
// Which profile is running, so the e2e suite can refuse to write to your workspace.
mkdirSync(dirname(PROFILE_FILE), { recursive: true });
writeFileSync(PROFILE_FILE, env.ANCILE_PROFILE ?? 'dev');
if (env.ANCILE_PROFILE === 'e2e')
  console.log(
    `  ${mark.ok} Test profile ${c.dim(`· database ${env.POSTGRES_DB}, data in ${env.ANCILE_DATA_DIR}`)}`,
  );
const mode = (env.ANCILE_BOOT_TESTS ?? 'strict').toLowerCase();
console.log(
  `  ${mark.ok} ${hasEnvFile ? '.env loaded' : 'Using generated secrets in .ancile/secrets.json'} ${c.dim(`· boot tests ${mode}`)}`,
);

// --- 2. Postgres (embedded, native) -------------------------------------------
header('Database');
try {
  const port = await startPostgres(childEnv, (m) => console.log(`  ${c.dim(m)}`));
  console.log(`  ${mark.ok} Postgres + pgvector on ${port} ${elapsed()}`);
} catch (e) {
  die(
    'Could not start Postgres',
    'A port clash on 5433 is the usual cause: set POSTGRES_PORT, or stop the other server. `pnpm doctor` checks ports.',
    String(e.message ?? e),
  );
}

// --- 3. Migrations ------------------------------------------------------------
header('Migrations');
const migrations = [
  { name: 'core', cmd: 'pnpm', args: ['--filter', '@nvx/ancile-core', 'run', 'db:migrate'] },
  { name: 'controller', cmd: 'pnpm', args: ['--filter', '@nvx/ancile-controller', 'run', 'db:migrate'] },
  {
    name: 'knowledge',
    cmd: 'uv',
    args: ['run', '--extra', 'embed', '--extra', 'extract', 'alembic', 'upgrade', 'head'],
    cwd: join(ROOT, 'services/knowledge'),
  },
];
for (const m of migrations) {
  const r = run(m.cmd, m.args, { cwd: m.cwd, env: childEnv });
  if (!r.ok)
    die(
      `Migrations failed for ${m.name}`,
      m.name === 'core'
        ? 'Read the error above. A backup is taken before every update: list them with `pnpm db:backups` and put one back with `pnpm db:restore <name>` (docs/runbooks/restore-backup.md).'
        : 'Read the error above. If the schema was edited by hand, see docs/runbooks/restore-backup.md.',
      r.out,
    );
  console.log(`  ${mark.ok} ${m.name}`);
}

// --- 4. Boot tests --------------------------------------------------------------
// Dependency order: the Controller and Knowledge do not need Core; Core checks both.
const suites = [
  { name: 'controller', cmd: 'pnpm', args: ['--filter', '@nvx/ancile-controller', 'run', 'test:boot'] },
  {
    name: 'knowledge',
    cmd: 'uv',
    args: [
      'run',
      '--project',
      'services/knowledge',
      '--extra',
      'embed',
      '--extra',
      'extract',
      'pytest',
      'services/knowledge',
      '-m',
      'boot',
      '-q',
    ],
  },
  { name: 'core', cmd: 'pnpm', args: ['--filter', '@nvx/ancile-core', 'run', 'test:boot'] },
].filter((s) => !only || only.includes(s.name));

if (args.has('--skip-tests') || mode === 'off') {
  console.log(`\n${mark.warn} Boot tests skipped ${c.dim('(ANCILE_BOOT_TESTS=off or --skip-tests)')}`);
} else {
  header('Boot tests');
  const failed = [];
  for (const s of suites) {
    const started = Date.now();
    const r = run(s.cmd, s.args, { env: { ...childEnv, ANCILE_BOOT: '1' }, timeout: 120_000 });
    const ms = Date.now() - started;
    if (r.ok) {
      console.log(`  ${mark.ok} ${s.name} ${c.dim(`${(ms / 1000).toFixed(1)}s`)}`);
      continue;
    }
    failed.push(s.name);
    console.log(
      `  ${mode === 'strict' ? mark.fail : mark.warn} ${s.name} ${c.dim(`${(ms / 1000).toFixed(1)}s`)}`,
    );
    // Two conventions carry the fix: Python boot tests print "remediation: …"
    // (or "Fix: …" in a skip reason); Core's put it in the failing test's name
    // after " | fix: ". Both are surfaced the same way.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping ANSI colour codes is the point
    const plain = r.out.replace(/\x1b\[[0-9;]*m/g, '');
    const remediations = plain
      .split(/\r?\n/)
      .filter((l) => /remediation:|\|\s*fix:/i.test(l) && !/✓/.test(l))
      .map((l) =>
        l
          .replace(/^.*?(remediation:|\|\s*fix:)\s*/i, '')
          .replace(/\s+\d+ms\s*$/, '')
          .trim(),
      );
    const tail = plain
      .trimEnd()
      .split(/\r?\n/)
      .filter((l) => !/remediation:|\|\s*fix:/i.test(l))
      .slice(-15);
    console.log(c.dim(tail.map((l) => `      ${l}`).join('\n')));
    for (const fix of new Set(remediations)) console.log(`      ${c.warn('fix:')} ${fix}`);
  }
  if (failed.length && mode === 'strict') {
    die(
      `Boot tests failed: ${failed.join(', ')}`,
      'Fix the items above and run `pnpm start` again. To start anyway while you debug, set ANCILE_BOOT_TESTS=warn (not for daily use).',
    );
  }
}

if (args.has('--no-start')) {
  console.log(`\n${mark.ok} Checks passed ${elapsed()}\n`);
  process.exit(0);
}

// --- 5. Services ------------------------------------------------------------------
header('Starting services');
// Core makes its install key the first time it starts in this data folder (docs/api.md): note whether this is it.
const keyFile = keyFileIn(env.ANCILE_DATA_DIR);
const firstRun = !existsSync(keyFile);
// The Cockpit's own host name, made before any service starts so the address printed below is the one a browser
// is opened on: a session cookie belongs to a name, and every other app on this computer shares localhost.
ensureCockpitLabel(env.ANCILE_DATA_DIR);
const services = [
  {
    name: 'controller',
    rgb: [79, 214, 234],
    cmd: 'pnpm',
    args: ['--filter', '@nvx/ancile-controller', 'run', 'dev'],
  },
  {
    name: 'knowledge',
    rgb: [63, 207, 142],
    cmd: 'uv',
    args: [
      'run',
      '--project',
      'services/knowledge',
      '--extra',
      'embed',
      '--extra',
      'extract',
      'uvicorn',
      'ancile_knowledge.main:app',
      '--port',
      String(env.KNOWLEDGE_PORT ?? 7710),
      '--reload',
      // Only its own code: by default the reloader watches the whole repo, so an
      // edit in an agent's worktree (.claude/worktrees) restarted this service and,
      // when that restart failed, stopped the whole stack.
      '--reload-dir',
      'services/knowledge/ancile_knowledge',
      '--app-dir',
      'services/knowledge',
    ],
  },
  // The lab: our opencode fork, headless, reachable only with the agent token.
  ...(hasBun
    ? [
        {
          name: 'agent',
          rgb: [229, 110, 196],
          cwd: join(AGENT_DIR, 'packages', 'opencode'),
          env: agentEnv(childEnv),
          // Never inherits the service environment (secrets, DATABASE_URL).
          isolated: true,
          cmd: 'bun',
          args: [
            'run',
            './src/index.ts',
            'serve',
            '--hostname',
            '127.0.0.1',
            '--port',
            String(env.AGENT_ENGINE_PORT ?? 7730),
          ],
        },
      ]
    : []),
  { name: 'core', rgb: [157, 134, 255], cmd: 'pnpm', args: ['--filter', '@nvx/ancile-core', 'run', 'dev'] },
  {
    name: 'cockpit',
    rgb: [223, 228, 236],
    cmd: 'pnpm',
    args: built
      ? [
          '--filter',
          '@nvx/ancile-cockpit',
          'exec',
          'vite',
          'preview',
          '--port',
          String(env.COCKPIT_PORT ?? 7701),
          '--strictPort',
        ]
      : ['--filter', '@nvx/ancile-cockpit', 'run', 'dev'],
  },
].filter((s) => !only || only.includes(s.name));

// --built: the bundle is made again only when a source is newer than it, so an everyday start stays quick.
if (built && services.some((s) => s.name === 'cockpit')) {
  if (cockpitStale(ROOT)) {
    console.log(`  ${c.dim('Building the Cockpit (a source changed since the last build)…')}`);
    const t = Date.now();
    const r = run('pnpm', ['--filter', '@nvx/ancile-cockpit', 'exec', 'vite', 'build'], { timeout: 900_000 });
    if (!r.ok)
      die(
        'The Cockpit did not build',
        'Run `pnpm --filter @nvx/ancile-cockpit exec vite build` to see the error, or start without --built.',
        r.out,
      );
    console.log(`  ${mark.ok} Cockpit built ${c.dim(`${((Date.now() - t) / 1000).toFixed(1)}s`)}`);
  } else console.log(`  ${mark.ok} Cockpit already built ${c.dim('· no source changed')}`);
}

// The engine's dependencies are installed on the first run and again whenever its lockfile changes (a pin move),
// so a newer engine never starts on the packages of the old one.
const AGENT_LOCK = join(AGENT_DIR, 'bun.lock');
const AGENT_STAMP = join(AGENT_DIR, 'node_modules', '.ancile-lock');
const agentLockHash = existsSync(AGENT_LOCK)
  ? createHash('sha256').update(readFileSync(AGENT_LOCK)).digest('hex')
  : '';
const agentInstalled = existsSync(join(AGENT_DIR, 'node_modules'));
const agentStale =
  !agentInstalled || !existsSync(AGENT_STAMP) || readFileSync(AGENT_STAMP, 'utf8').trim() !== agentLockHash;
if (services.some((s) => s.name === 'agent') && agentStale) {
  console.log(
    `  ${c.dim(agentInstalled ? 'The Agent Engine changed: installing its dependencies again…' : 'Installing the Agent Engine’s dependencies (first run only)…')}`,
  );
  const r = run('bun', ['install'], { cwd: AGENT_DIR, timeout: 900_000 });
  if (!r.ok)
    die(
      'Could not install the Agent Engine',
      'Run `bun install` in vendor/opencode to see the error.',
      r.out,
    );
  writeFileSync(AGENT_STAMP, `${agentLockHash}\n`);
}

// UX2: the terminal helper is found, or built once in the background when cargo is there (never for a test run).
if (!args.has('--e2e') && (!only || only.includes('core')))
  ensureHelper({
    root: ROOT,
    hasCargo: cargoOnPath(spawnSync),
    spawn,
    say: (l) => console.log(`  ${c.dim(l)}`),
  });

// Core's supervisor restarts the others through this runner (restart adapter
// "process"), and their log lines are forwarded to Core for Admin → Logs.
const control = await startControl();
childEnv.ANCILE_CONTROL_URL = control.url;
childEnv.ANCILE_CONTROL_TOKEN = control.token;
if (!env.ANCILE_RESTART_ADAPTER) childEnv.ANCILE_RESTART_ADAPTER = 'process';
const coreUrl = `http://127.0.0.1:${env.ANCILE_PORT ?? 7700}`;

const spawnService = (s) => {
  const child = startPrefixed(s.name, s.rgb, s.cmd, s.args, {
    env: s.isolated ? s.env : { ...childEnv, ...s.env },
    cwd: s.cwd,
    isolated: !!s.isolated,
  });
  if (s.name !== 'core' && s.name !== 'cockpit')
    forwardLogs(child, s.name, { coreUrl, token: childEnv.ANCILE_SERVICE_TOKEN });
  return child;
};
const children = services.map((s) => ({ ...s, child: spawnService(s) }));
recordPids(children.map((s) => s.child.pid));
for (const s of children) {
  if (s.name === 'core' || s.name === 'cockpit') continue;
  control.on(s.name, async () => {
    console.log(`\n${mark.step} Restarting ${s.name} (asked by Core's supervisor)…`);
    // The old process exits on purpose: don't report it as a crash.
    s.restarting = true;
    await stopChild(s.child);
    s.child = spawnService(s);
    s.restarting = false;
    watchExit(s);
    recordPids(children.map((x) => x.child.pid));
  });
}
control.on('postgres', async () => {
  console.log(`\n${mark.step} Starting Postgres again (asked by Core's supervisor)…`);
  await startPostgres(childEnv, (m) => console.log(`  ${c.dim(m)}`));
});

let stopping = false;
function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${mark.step} Stopping ${children.length} services…`);
  for (const s of children) killTree(s.child);
  control.close();
  console.log(c.dim('  Postgres keeps running in the background. `pnpm stop` stops it.\n'));
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
function watchExit(s) {
  const child = s.child;
  child.on('exit', (code) => {
    // A child replaced by a restart is expected to exit.
    if (!stopping && !s.restarting && s.child === child && code !== 0 && code !== null) {
      console.log(`\n${mark.fail} ${s.name} exited with code ${code}. Its last lines are above.`);
      console.log(c.dim('  The others keep running. Fix and save, or press Ctrl+C to stop everything.'));
    }
    // Every service is gone (`pnpm stop` from another terminal, or all crashed):
    // nothing is left to run or restart, so the launcher leaves too instead of
    // lingering with no services under it.
    setTimeout(() => {
      const alive = (x) => x.child.exitCode === null && x.child.signalCode === null;
      if (stopping || children.some((x) => x.restarting || alive(x))) return;
      console.log(`\n${mark.step} Every service has stopped, so this launcher is stopping too.`);
      stopping = true;
      control.close();
      process.exit(0);
    }, 1000);
  });
}
for (const s of children) watchExit(s);

const port = env.ANCILE_PORT ?? 7700;
console.log(`\n  ${mark.ok} NVX Ancile is starting ${elapsed()}`);
console.log(
  `    Cockpit (${built ? 'built' : 'dev'})${built ? ' ' : '  '}${c.signal(cockpitAddress(`http://localhost:${env.COCKPIT_PORT ?? 7701}`, env.ANCILE_DATA_DIR))}`,
);
console.log(`    Core API       ${c.dim(`http://localhost:${port}/api/v1`)}`);
console.log(`    Health         ${c.dim(`http://localhost:${port}/health`)}`);
console.log(c.dim('\n  Ctrl+C stops the services.'));
console.log(
  c.dim(
    `  Core answers only you: a browser is connected once with \`pnpm pair\`${
      firstRun ? ' (this first start does it for you)' : ''
    }.\n`,
  ),
);

// The first start in this folder: Core is making its install key now, so connect the browser too, once
// the services answer. After that the browser keeps its session for 400 days; `pnpm pair` connects another.
// Nothing printed is the key or a code (scripts/local-api.mjs).
if (
  firstRun &&
  env.ANCILE_PROFILE !== 'e2e' &&
  !args.has('--no-open') &&
  !process.env.CI &&
  process.stdout.isTTY
) {
  void (async () => {
    const coreUrl = `http://127.0.0.1:${port}`;
    const cockpitUrl = `http://localhost:${env.COCKPIT_PORT ?? 7701}`;
    const answers = async (url) => {
      try {
        return (await fetch(url, { signal: AbortSignal.timeout(2_000) })).ok;
      } catch {
        return false;
      }
    };
    for (let i = 0; i < 150 && !stopping; i++) {
      if ((await answers(`${coreUrl}/ready`)) && (await answers(cockpitUrl)) && readKeyFile(keyFile)) {
        try {
          const key = readKeyFile(keyFile);
          const url = await pairUrl({ coreUrl, key, where: cockpitUrl, dataDir: env.ANCILE_DATA_DIR });
          if (await openBrowser(url)) {
            console.log(`\n  ${mark.ok} Opened your browser. It waits for you to confirm it here.`);
            // Nothing is paired on a first start, so this terminal is where the request is answered.
            const outcome = await confirmInTerminal({
              coreUrl,
              key,
              ask: (r) =>
                askYesNo(
                  `\n  ${mark.warn} A browser asks to be paired as you:\n      ${describeRequest(r)}.\n    The browser shows the same code. Pair it? [y/N] `,
                ),
            });
            if (outcome === 'confirmed')
              console.log(`\n  ${mark.ok} Paired. Remove it any time in Settings.`);
            else if (outcome !== 'declined')
              console.log(`\n  ${mark.warn} Nobody answered. Run \`pnpm pair\` to try again.`);
          }
        } catch (e) {
          console.log(
            `\n  ${mark.warn} Could not connect your browser: ${e.message} Run \`pnpm pair\` when it is up.`,
          );
        }
        return;
      }
      await sleep(2_000);
    }
  })();
}
