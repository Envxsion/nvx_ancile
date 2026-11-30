/**
 * ------------------------------------------------------------------
 *  Title    |  The stack under test
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Start Core, Knowledge and the Cockpit dev server on a
 *           |  Postgres of their own, for `pnpm perf`, and take every
 *           |  one of them down again, whatever happens.
 *  How      |  Its own ports (from 7921 up, never 7911), its own data
 *           |  folder (.ancile/perf/data, emptied each run), its own
 *           |  Postgres instance ("ancile-perf", see pg.mjs). The
 *           |  environment is built from nothing but system basics and
 *           |  what is set here: no .env, no provider key from your
 *           |  shell, Claude Code off, offline models on, no model
 *           |  download. Services are plain processes (no pnpm, uv or
 *           |  tsx watch in front), so what the sampler measures is the
 *           |  service. A state file lists what was started so that a
 *           |  run that was killed is cleaned up by the next one.
 *  Note     |  Core runs from source under tsx, as `pnpm start` runs
 *           |  it, unless coreMode is "built" (tsup build, node
 *           |  dist/main.js: the installed shape).
 * ------------------------------------------------------------------
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { IS_WIN, killTree, ROOT, sleep } from '../lib.mjs';
import { keyFileIn, readKeyFile } from '../local-api.mjs';
import { systemEnv } from '../runtime.mjs';
import { dropPg, findPg0, loadPostgres, StatementCounter, startPg } from './pg.mjs';
import { pickPort, pickPorts } from './ports.mjs';

export const PERF_DIR = join(ROOT, '.ancile', 'perf');
const STATE_FILE = join(PERF_DIR, 'state.json');
const PG_NAME = process.env.ANCILE_PERF_PG_NAME || 'ancile-perf';
const PG_USER = 'ancile';
const PG_PASSWORD = 'ancile';
const PG_DB = 'ancile';

const token = (n = 24) => randomBytes(n).toString('base64url');

/** Python for Knowledge: the project's venv, else `uv run`. */
function knowledgePython() {
  const dir = join(ROOT, 'services', 'knowledge');
  const py = join(dir, '.venv', IS_WIN ? 'Scripts/python.exe' : 'bin/python');
  if (existsSync(py)) return { cmd: py, pre: [] };
  return { cmd: 'uv', pre: ['run', '--project', dir, '--extra', 'embed', '--extra', 'extract', 'python'] };
}

/** The environment of every service: system basics and what is set below, nothing from the caller's shell. */
export function serviceEnv({ ports, dataDir, dbUrl, secrets }) {
  const claudeEmpty = join(dataDir, 'claude-config-empty');
  mkdirSync(claudeEmpty, { recursive: true });
  const cockpitOrigins = [`http://localhost:${ports.cockpit}`, `http://127.0.0.1:${ports.cockpit}`];
  return {
    ...systemEnv(),
    NODE_ENV: 'development',
    ANCILE_PROFILE: 'perf',
    ANCILE_HOST: '127.0.0.1',
    ANCILE_PORT: String(ports.core),
    ANCILE_PUBLIC_URL: `http://localhost:${ports.core}`,
    ANCILE_ALLOWED_ORIGINS: [...cockpitOrigins, `http://127.0.0.1:${ports.core}`].join(','),
    COCKPIT_PORT: String(ports.cockpit),
    ANCILE_SECRET_KEY: secrets.secretKey,
    ANCILE_SERVICE_TOKEN: secrets.serviceToken,
    ANCILE_DATA_DIR: dataDir,
    ANCILE_CONFIG_DIR: join(ROOT, 'config'),
    ANCILE_PROMPTS_DIR: join(ROOT, 'prompts'),
    ANCILE_BOOT_TESTS: 'off',
    ANCILE_LOG_LEVEL: 'info',
    // Nothing that could reach a paid model or a person's own sessions: Claude Code off, the offline model on.
    ANCILE_CLAUDE_CODE: 'off',
    ANCILE_OFFLINE_MODELS: '1',
    CLAUDE_CONFIG_DIR: claudeEmpty,
    NVX_TIER: 'free',
    DATABASE_URL: dbUrl,
    KNOWLEDGE_URL: `http://127.0.0.1:${ports.knowledge}`,
    KNOWLEDGE_PORT: String(ports.knowledge),
    CORE_INTERNAL_URL: `http://127.0.0.1:${ports.core}/internal/v1`,
    KNOWLEDGE_MODEL_CACHE: join(dataDir, 'models'),
    KNOWLEDGE_MODEL_DOWNLOAD: 'false',
    // A post-ingest job that asks a model about every chunk: work, not rest, and nothing to measure without a model.
    KNOWLEDGE_CONTEXTUAL_CHUNKS: 'false',
    KNOWLEDGE_PROMPTS_DIR: join(ROOT, 'prompts'),
    PYTHONUNBUFFERED: '1',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

/** Run a command to completion with the stack's environment; resolves with its output or throws with it. */
function runToEnd(cmd, args, { cwd, env, timeoutMs = 240_000 }) {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0)
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${out.split('\n').slice(-25).join('\n')}`);
  return out;
}

/** A child with its output counted (the log bytes the disk-write figure subtracts) and kept in a file. */
function launch(name, cmd, args, { cwd, env, logDir }) {
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, `${name}.log`);
  const file = createWriteStream(logPath);
  const child = spawn(cmd, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: !IS_WIN,
    windowsHide: true,
  });
  const logs = { bytes: 0, tail: [], path: logPath };
  const take = (chunk) => {
    logs.bytes += chunk.length;
    file.write(chunk);
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (!line) continue;
      logs.tail.push(line);
      if (logs.tail.length > 40) logs.tail.shift();
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  child.on('exit', () => file.end());
  return { name, child, logs };
}

async function waitFor(what, test, { timeoutMs = 120_000, every = 500, child, logs } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (child && child.exitCode !== null)
      throw new Error(
        `${what}: the process stopped (exit ${child.exitCode}). Its last lines:\n${(logs?.tail ?? []).join('\n')}`,
      );
    try {
      if (await test()) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > until)
      throw new Error(
        `${what} did not come up within ${Math.round(timeoutMs / 1000)} s. Its last lines:\n${(logs?.tail ?? []).join('\n')}`,
      );
    await sleep(every);
  }
}

/** A tsup build of Core, and the migrations it reads from beside it (what `pnpm build` does for the package). */
function buildCore(coreDir, env) {
  const tsup = createRequire(join(coreDir, 'package.json')).resolve('tsup/package.json');
  runToEnd(process.execPath, [join(dirname(tsup), 'dist', 'cli-default.js')], {
    cwd: coreDir,
    env,
    timeoutMs: 300_000,
  });
  cpSync(join(coreDir, 'src', 'db', 'migrations'), join(coreDir, 'dist', 'migrations'), { recursive: true });
}

const answers = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(4000) });
  return res.ok;
};

function commandLineOf(pid) {
  const r = IS_WIN
    ? spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`,
        ],
        { encoding: 'utf8', timeout: 20_000, windowsHide: true },
      )
    : spawnSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { encoding: 'utf8', timeout: 5_000 });
  return r.status === 0 ? r.stdout : '';
}

/** Stop what a run that was killed left behind: its services (only if they are ours) and its Postgres. */
export async function reapPrevious(log = () => {}) {
  if (!existsSync(STATE_FILE)) return;
  let state;
  try {
    state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    rmSync(STATE_FILE, { force: true });
    return;
  }
  for (const pid of state.pids ?? []) {
    try {
      process.kill(pid, 0);
    } catch {
      continue;
    }
    // A PID can have been reused by anything since: only a process that was started from this checkout's perf folder or tree goes.
    const cmd = commandLineOf(pid);
    if (!cmd.includes(ROOT) && !cmd.includes('ancile_knowledge')) continue;
    log(`Stopping process ${pid} left by an earlier perf run`);
    if (IS_WIN) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* gone */
      }
    }
  }
  if (state.pg0 && state.pgName) dropPg(state.pg0, state.pgName);
  rmSync(STATE_FILE, { force: true });
}

const saveState = (state) => {
  mkdirSync(PERF_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state));
};

/**
 * Boot everything. Resolves with the running stack; rejects (after taking down whatever had started) with a
 * message that says which part did not come up and what it printed last.
 */
export async function startStack({ log = () => {}, coreMode = 'dev', builtCockpit = true } = {}) {
  await reapPrevious(log);
  mkdirSync(PERF_DIR, { recursive: true });
  const dataDir = join(PERF_DIR, 'data');
  const logDir = join(PERF_DIR, 'logs');
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(logDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });

  const [core, knowledge, cockpit] = await pickPorts(3, Number(process.env.ANCILE_PERF_PORT_BASE ?? 7921));
  const pgPort = await pickPort(Number(process.env.ANCILE_PERF_PG_PORT ?? 5499));
  const ports = { core, knowledge, cockpit, pg: pgPort };
  const secrets = { secretKey: randomBytes(32).toString('base64'), serviceToken: token(32) };

  const started = []; // children, for the cleanup
  const stack = { ports, dataDir, logDir, procs: {}, pg: null, sql: null, counter: null };
  let pg0 = null;
  let stopped = false;

  stack.stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const c of started) killTree(c);
    try {
      await stack.sql?.end({ timeout: 3 });
    } catch {
      /* closing anyway */
    }
    if (pg0) {
      dropPg(pg0, PG_NAME);
      rmSync(join(PERF_DIR, 'pg'), { recursive: true, force: true });
    }
    rmSync(STATE_FILE, { force: true });
  };

  try {
    pg0 = await findPg0(ROOT, log);
    log(`Postgres on :${pgPort} (instance ${PG_NAME})`);
    stack.pg = await startPg({
      pg0,
      name: PG_NAME,
      port: pgPort,
      dataDir: join(PERF_DIR, 'pg'),
      user: PG_USER,
      password: PG_PASSWORD,
      database: PG_DB,
      log,
    });
    saveState({ pids: [], pg0, pgName: PG_NAME });

    const postgres = loadPostgres(ROOT);
    stack.sql = postgres(stack.pg.url, {
      max: 2,
      onnotice: () => {},
      connection: { application_name: 'ancile-perf' },
    });
    await stack.sql.unsafe(readFileSync(join(ROOT, 'infra', 'db', 'init.sql'), 'utf8'));
    stack.counter = new StatementCounter(stack.sql);
    await stack.counter.setup();

    const env = serviceEnv({ ports, dataDir, dbUrl: stack.pg.url, secrets });
    stack.env = env;
    const urls = {
      core: `http://127.0.0.1:${core}`,
      cockpit: `http://localhost:${cockpit}`,
      knowledge: `http://127.0.0.1:${knowledge}`,
    };
    stack.urls = urls;
    stack.origin = urls.cockpit;

    // Migrations (the same commands `pnpm start` runs, without the package manager in front).
    log('Migrations');
    const coreDir = join(ROOT, 'services', 'core');
    const kn = knowledgePython();
    const knDir = join(ROOT, 'services', 'knowledge');
    runToEnd(process.execPath, ['--import', 'tsx', 'src/db/cli.ts', 'migrate'], { cwd: coreDir, env });
    runToEnd(kn.cmd, [...kn.pre, '-m', 'alembic', 'upgrade', 'head'], { cwd: knDir, env });

    // Knowledge, then Core, then the Cockpit's dev server.
    log('Starting Knowledge, Core and the Cockpit');
    const knowledgeProc = launch(
      'knowledge',
      kn.cmd,
      [
        ...kn.pre,
        '-m',
        'uvicorn',
        'ancile_knowledge.main:app',
        '--host',
        '127.0.0.1',
        '--port',
        String(knowledge),
        '--app-dir',
        knDir,
      ],
      // Not services/knowledge: its settings read a .env in the working directory, and perf reads none.
      { cwd: dataDir, env, logDir },
    );
    started.push(knowledgeProc.child);
    stack.procs.knowledge = knowledgeProc;

    let coreArgs = ['--import', 'tsx', 'src/main.ts'];
    if (coreMode === 'built') {
      log('Building Core');
      buildCore(coreDir, env);
      coreArgs = ['--enable-source-maps', 'dist/main.js'];
    }
    const distDir = join(ROOT, 'apps', 'cockpit', 'dist');
    // Core serves the built Cockpit only when it runs as production (the installed shape); in development the
    // dev server does, and there is nothing built to serve.
    const withDist = builtCockpit && coreMode === 'built' && existsSync(join(distDir, 'index.html'));
    const coreProc = launch('core', process.execPath, coreArgs, {
      cwd: coreDir,
      env: {
        ...env,
        ...(coreMode === 'built' ? { NODE_ENV: 'production' } : {}),
        ...(withDist ? { ANCILE_COCKPIT_DIST: distDir } : {}),
      },
      logDir,
    });
    stack.servesBuiltCockpit = withDist;
    started.push(coreProc.child);
    stack.procs.core = coreProc;

    const viteBin = join(
      dirname(createRequire(join(ROOT, 'apps', 'cockpit', 'package.json')).resolve('vite/package.json')),
      'bin',
      'vite.js',
    );
    const cockpitProc = launch('cockpit', process.execPath, [viteBin], {
      cwd: join(ROOT, 'apps', 'cockpit'),
      env: {
        ...systemEnv(),
        NODE_ENV: 'development',
        COCKPIT_PORT: String(cockpit),
        ANCILE_CORE_URL: urls.core,
        // The timer counter (src/lib/perfBoot.ts) is installed only by this flag, only in a dev server.
        VITE_ANCILE_PERF: '1',
      },
      logDir,
    });
    started.push(cockpitProc.child);
    stack.procs.cockpit = cockpitProc;
    saveState({ pids: started.map((c) => c.pid), pg0, pgName: PG_NAME });

    await waitFor('Knowledge', () => answers(`${urls.knowledge}/health`), {
      child: knowledgeProc.child,
      logs: knowledgeProc.logs,
    });
    await waitFor('Core', () => answers(`${urls.core}/ready`), {
      child: coreProc.child,
      logs: coreProc.logs,
    });
    stack.keyFile = keyFileIn(dataDir);
    await waitFor('Core install key', () => Boolean(readKeyFile(stack.keyFile)), { timeoutMs: 30_000 });
    stack.key = readKeyFile(stack.keyFile);
    await waitFor(
      'Core API',
      () =>
        answers(`${urls.core}/api/v1/system/health`, { headers: { authorization: `Bearer ${stack.key}` } }),
      {
        child: coreProc.child,
        logs: coreProc.logs,
      },
    );
    await waitFor('the Cockpit dev server', () => answers(urls.cockpit), {
      child: cockpitProc.child,
      logs: cockpitProc.logs,
    });

    /** Root pids of each part, for the sampler. Postgres is the instance's own process. */
    stack.rootPids = {
      core: () => [coreProc.child.pid],
      knowledge: () => [knowledgeProc.child.pid],
      cockpitDevServer: () => [cockpitProc.child.pid],
      postgres: () => [stack.pg.pid],
    };
    /** Bytes each service has printed so far (what its pipe carried, which Windows counts as a write). */
    stack.logBytes = () => ({
      core: coreProc.logs.bytes,
      knowledge: knowledgeProc.logs.bytes,
      cockpitDevServer: cockpitProc.logs.bytes,
    });
    stack.coreMode = coreMode;
    stack.tails = () => Object.fromEntries(Object.entries(stack.procs).map(([k, v]) => [k, v.logs.tail]));
    appendFileSync(join(logDir, 'ports.txt'), JSON.stringify(ports));
    return stack;
  } catch (e) {
    await stack.stop();
    throw e;
  }
}
