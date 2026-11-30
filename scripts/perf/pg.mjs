/**
 * ------------------------------------------------------------------
 *  Title    |  Throwaway Postgres for the perf run
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  A Postgres of its own for `pnpm perf`: started with
 *           |  pg_stat_statements loaded, used for one run, then
 *           |  dropped with its data, whether the run passed or not.
 *           |  It also counts the statements the services run.
 *  How      |  pg0 (the same embedded build `pnpm start` uses) starts a
 *           |  named instance, "ancile-perf", on its own port and data
 *           |  folder. It is never the everyday instance, and `pg0 list`
 *           |  is never run: the harness only asks about its own name.
 *           |  StatementCounter resets pg_stat_statements, runs a
 *           |  request, and reads what the app's database executed.
 *  Note     |  Housekeeping statements (BEGIN, COMMIT, SET, SHOW …) are
 *           |  not counted: a query budget is about the work asked of
 *           |  the database.
 * ------------------------------------------------------------------
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { sleep } from '../lib.mjs';
import { ensureBinary } from '../runtime.mjs';
import { portOpen } from './ports.mjs';

const IS_WIN = process.platform === 'win32';
const EXT = IS_WIN ? '.exe' : '';

/** The postgres.js client, from Core's own dependencies (the root has none). */
export function loadPostgres(root) {
  return createRequire(join(root, 'services', 'core', 'package.json'))('postgres');
}

/** The pg0 binary: $PG0, this checkout's .ancile/bin, the main checkout's (a worktree has none), else the pinned download. */
export async function findPg0(root, log = () => {}) {
  const candidates = [];
  if (process.env.PG0) candidates.push(process.env.PG0);
  candidates.push(join(root, '.ancile', 'bin', `pg0${EXT}`));
  const common = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  if (common.status === 0) {
    const gitDir = resolve(root, common.stdout.trim());
    candidates.push(join(dirname(gitDir), '.ancile', 'bin', `pg0${EXT}`));
  }
  const found = candidates.find((c) => existsSync(c));
  return found ?? (await ensureBinary('pg0', log));
}

const pg0Json = (pg0, args) => {
  const r = spawnSync(pg0, args, { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  if (r.status !== 0) return null;
  const out = r.stdout;
  try {
    return JSON.parse(out.slice(out.indexOf('{')));
  } catch {
    return null;
  }
};

/** What pg0 says about one instance of ours, or null. Never lists the others. */
export const pgInfo = (pg0, name) => pg0Json(pg0, ['info', '--name', name, '-o', 'json']);

/** Stop and delete an instance of ours (and its data). Safe when there is none. */
export function dropPg(pg0, name) {
  const r = spawnSync(pg0, ['drop', '--name', name, '--force'], {
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  return r.status === 0;
}

/**
 * Start the instance, wait until it is registered as running, and return what the services need. Any instance of
 * the same name from an earlier run that did not clean up is dropped first: the name is this tool's.
 */
export async function startPg({ pg0, name, port, dataDir, user, password, database, log = () => {} }) {
  const stale = pgInfo(pg0, name);
  // pg0 answers {name, running: false} for a name it has never seen; only a real instance has a folder.
  if (stale?.running || stale?.data_dir) {
    log(`Dropping a leftover ${name} instance from an earlier run`);
    dropPg(pg0, name);
  }
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  const child = spawn(
    pg0,
    [
      'start',
      '--name',
      name,
      '--port',
      String(port),
      '--data-dir',
      dataDir,
      '--username',
      user,
      '--password',
      password,
      '--database',
      database,
      '-c',
      'shared_preload_libraries=pg_stat_statements',
      '-c',
      'pg_stat_statements.max=10000',
    ],
    // pg0 keeps the server attached to whoever started it: detached, with no stdio, it lives on beside this script.
    { detached: true, stdio: 'ignore', windowsHide: true },
  );
  child.unref();
  let info = null;
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    if (await portOpen(port)) {
      info = pgInfo(pg0, name);
      if (info?.running) break;
    }
  }
  if (!info?.running)
    throw new Error(
      `Postgres did not become ready on port ${port} within 2 minutes. Look at \`${pg0} logs --name ${name}\`.`,
    );
  return {
    pid: info.pid,
    port,
    url: `postgres://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`,
  };
}

/**
 * Statements that are bookkeeping, not work: left out of every count. Constants are numbered in the statement log
 * (`select 1` is `select $1` there), and Knowledge's readiness check, which Core's health probe runs every few
 * seconds and which would land in a route's window now and then, is three of them.
 */
export const HOUSEKEEPING =
  '^\\s*(begin|start|commit|end|rollback|savepoint|release|set|reset|show|deallocate|discard|listen|unlisten|notify|select\\s+(1|\\$1)\\s*;?\\s*$|select\\s+(1|\\$1)\\s+from\\s+(pg_extension|information_schema\\.schemata)(\\s|$))';

const WRITES = /^\s*(insert|update|delete|merge|copy)\b/i;

/**
 * Core writes its own log lines and spans to the database in batches, whenever they are flushed. At rest that
 * is real work and is counted; behind one request it is not that route's work and lands in whichever request is
 * open.
 */
const LOG_INSERT = /^\s*insert\s+into\s+core\.(logs|spans)\b/i;

/**
 * Counts what the app's database executes, through pg_stat_statements. One client of the harness's own; the
 * statements it runs to read the counters are left out by name.
 */
export class StatementCounter {
  /** @param {import('postgres').Sql} sql */
  constructor(sql) {
    this.sql = sql;
  }

  async setup() {
    await this.sql`create extension if not exists pg_stat_statements`;
    await this.sql`select pg_stat_statements_reset()`;
  }

  reset() {
    return this.sql`select pg_stat_statements_reset()`;
  }

  /**
   * What ran since the last reset: total statements, writes, database time, and the most repeated.
   * `routeWork` leaves out Core's own log and span inserts, which are flushed in batches and are not a route's.
   */
  async read(top = 5, { routeWork = false } = {}) {
    const all = await this.sql`
      select query, calls::int as calls, total_exec_time as ms
        from pg_stat_statements
       where dbid = (select oid from pg_database where datname = current_database())
         and query !~* 'pg_stat_statements'
         and query !~* ${HOUSEKEEPING}
       order by calls desc`;
    const rows = routeWork ? all.filter((r) => !LOG_INSERT.test(r.query)) : all;
    const statements = rows.reduce((n, r) => n + r.calls, 0);
    const writes = rows.filter((r) => WRITES.test(r.query));
    return {
      statements,
      writes: writes.reduce((n, r) => n + r.calls, 0),
      dbMs: Math.round(rows.reduce((n, r) => n + Number(r.ms), 0) * 10) / 10,
      top: rows
        .slice(0, top)
        .map((r) => ({ calls: r.calls, query: r.query.replace(/\s+/g, ' ').slice(0, 200) })),
    };
  }

  /** Run `fn` against a quiet counter and say what the database did meanwhile. */
  async measure(fn) {
    await this.reset();
    const value = await fn();
    // A little work is left to run after the response (marking a thread seen, an activity row).
    await sleep(120);
    return { value, ...(await this.read(5, { routeWork: true })) };
  }
}
