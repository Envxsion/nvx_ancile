/**
 * ------------------------------------------------------------------
 *  Title    |  A backup is proved by restoring it
 *  Ref      |  0.2.0 row DR1 · docs/runbooks/restore-backup.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A backup nobody has restored is a hope. Every week (and
 *           |  on request) the newest backup is restored into a
 *           |  scratch database, checked, and the scratch dropped. The
 *           |  result is kept and shown in Settings.
 *  How      |  runRestoreTest(): wait while memory or disk is low,
 *           |  create ancile_restoretest_<hex> on the same server,
 *           |  pg_restore into it, then check: the schema version
 *           |  matches the backup's, every table's row count lies
 *           |  between its counts before and after the dump (the
 *           |  manifest in the backup's .json), and a row can be read
 *           |  from the biggest tables. Then drop the scratch, always.
 *           |  RestoreTester holds the schedule: due() says whether a
 *           |  week has passed, tick() takes the weekly backup when
 *           |  none is newer than seven days and tests it.
 *           |  The result is <data>/recovery/restore-test.json: a file,
 *           |  not a table, so a restore of the database can never
 *           |  overwrite the record that it was tested.
 *  Note     |  Never touches the live schemas: it reads the dump file
 *           |  and writes only to the scratch database. A scratch
 *           |  left behind by a crash is dropped at the next test. It
 *           |  never runs while this computer's guard (C2) holds
 *           |  backups back for low memory or disk, nor under 1 GB
 *           |  free memory or without room for the restore.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { freemem } from 'node:os';
import { dirname, join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import type { RestoreCheck, RestoreTest, RestoreTestStatus } from '@nvx/contracts/recovery';
import postgres, { type Sql } from 'postgres';
import { type Spawner, spawnProcess } from '../claudecode/cli';
import { logFor } from '../obs/logger';
import { ensureFreeSpace, type StatFs } from '../system/disk';
import {
  type BackupInfo,
  findPgTools,
  listBackups,
  type PgTools,
  pgEnv,
  pruneBackups,
  takeBackup,
} from './backup';

const log = logFor('restore-test');

export const WEEK_MS = 7 * 24 * 3600_000;
/** After a failed test, try again no sooner than this. */
export const RETRY_AFTER_FAIL_MS = 6 * 3600_000;
const LOW_MEMORY_BYTES = 1024 ** 3;
const SCRATCH_PREFIX = 'ancile_restoretest_';
const RESTORE_TIMEOUT_MS = 30 * 60_000;

export const restoreTestErrors = {
  failed: (what: string, hint: string) =>
    new AncileError({
      code: 'system.restore_test_failed',
      title: 'A backup could not be restored as a test',
      hint,
      status: 500,
      errorClass: 'permanent',
      detail: what.slice(0, 600),
    }),
};

export const resultPath = (dataDir: string) => join(dataDir, 'recovery', 'restore-test.json');

export async function readLastTest(dataDir: string): Promise<RestoreTest | null> {
  try {
    return JSON.parse(await readFile(resultPath(dataDir), 'utf8')) as RestoreTest;
  } catch {
    return null;
  }
}

async function writeLastTest(dataDir: string, t: RestoreTest): Promise<void> {
  const path = resultPath(dataDir);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(t, null, 2)}\n`);
  await rename(tmp, path);
}

export interface RestoreTestDeps {
  url: string;
  /** The live database's connection: used only to create and drop the scratch database. */
  sql: Sql;
  dataDir: string;
  tools?: PgTools;
  run?: Spawner;
  now?: () => Date;
  statfs?: StatFs;
  /** Free memory in bytes (tests pass a number). */
  freeMemory?: () => number;
  /** Why this computer's guard (C2) holds a backup back right now, or null. */
  guard?: () => string | null;
  /** Which backup to test; the newest when not given. */
  backup?: BackupInfo;
  signal?: AbortSignal;
}

/** Why a test must wait right now (low memory or disk), or null. */
export async function holdReason(
  deps: Pick<RestoreTestDeps, 'dataDir' | 'statfs' | 'freeMemory' | 'guard'>,
  backup: BackupInfo,
): Promise<string | null> {
  const held = deps.guard?.() ?? null;
  if (held) return held;
  const free = (deps.freeMemory ?? freemem)();
  if (free < LOW_MEMORY_BYTES) return 'Memory is low, so the test is waiting.';
  try {
    await ensureFreeSpace(deps.dataDir, backup.bytes * 4, 'a test restore of a backup', {
      ...(deps.statfs && { statfs: deps.statfs }),
    });
  } catch {
    return 'Disk space is low, so the test is waiting.';
  }
  return null;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

async function dropScratch(sql: Sql, name: string): Promise<void> {
  await sql.unsafe(`drop database if exists ${quote(name)} with (force)`).catch((err: unknown) => {
    log.warn({ err, scratch: name }, 'the scratch database could not be dropped');
  });
}

/** Scratch databases a crash left behind. */
async function dropLeftovers(sql: Sql): Promise<void> {
  const rows = await sql<{ datname: string }[]>`
    select datname from pg_database where datname like ${`${SCRATCH_PREFIX.replace(/_/g, '\\_')}%`}`;
  for (const r of rows) await dropScratch(sql, r.datname);
}

/** The checks, run against the restored scratch database. */
export async function checkRestored(scratch: Sql, backup: BackupInfo): Promise<RestoreCheck[]> {
  const checks: RestoreCheck[] = [];

  // 1. The schema version is the one the backup was taken at.
  try {
    const [row] = await scratch<{ name: string | null }[]>`select max(name) as name from core._migrations`;
    const got = row?.name ?? null;
    if (backup.core_schema === null)
      checks.push({
        name: 'Schema version',
        ok: got !== null,
        detail: got ? `at ${got}` : 'no migrations found',
      });
    else
      checks.push({
        name: 'Schema version',
        ok: got === backup.core_schema,
        detail:
          got === backup.core_schema ? `at ${got}` : `expected ${backup.core_schema}, found ${got ?? 'none'}`,
      });
  } catch (err) {
    checks.push({
      name: 'Schema version',
      ok: false,
      detail: `could not be read: ${(err as Error).message.slice(0, 120)}`,
    });
  }

  // 2. Row counts against the manifest the backup was taken with.
  const manifest = backup.manifest;
  if (!manifest) {
    checks.push({
      name: 'Row counts',
      ok: true,
      detail:
        'This backup has no list of counts (it was taken before they were kept), so only a sample was read.',
    });
  } else {
    const wrong: string[] = [];
    let compared = 0;
    for (const [table, before] of Object.entries(manifest.before)) {
      const after = manifest.after[table];
      if (before === null || after === null || after === undefined) continue;
      const [schema, ...rest] = table.split('.');
      const name = rest.join('.');
      let n: number;
      try {
        const [row] = await scratch.unsafe<{ n: string }[]>(
          `select count(*)::text as n from ${quote(schema ?? '')}.${quote(name)}`,
        );
        n = Number(row?.n ?? 0);
      } catch {
        wrong.push(`${table} is missing`);
        continue;
      }
      compared += 1;
      if (n < Math.min(before, after) || n > Math.max(before, after))
        wrong.push(
          `${table} has ${n} rows, the backup listed ${Math.min(before, after)} to ${Math.max(before, after)}`,
        );
    }
    checks.push({
      name: 'Row counts',
      ok: wrong.length === 0,
      detail: wrong.length ? wrong.slice(0, 3).join('; ') : `${compared} tables match the backup's list`,
    });
  }

  // 3. A row can be read from the biggest tables (a damaged table errors here).
  try {
    const big = await scratch<{ schema: string; name: string }[]>`
      select n.nspname as schema, c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname in ('core', 'knowledge', 'controller')
      order by c.reltuples desc, c.relname limit 3`;
    for (const t of big) await scratch.unsafe(`select * from ${quote(t.schema)}.${quote(t.name)} limit 1`);
    checks.push({ name: 'A sample read', ok: true, detail: `${big.length} tables read` });
  } catch (err) {
    checks.push({ name: 'A sample read', ok: false, detail: (err as Error).message.slice(0, 160) });
  }
  return checks;
}

/**
 * Restore the newest backup into a scratch database, check it, drop it. Resolves with the result (passed or
 * failed) and keeps it. Throws only for what stops a test from starting: no backup, or a scratch that could
 * not be made. A held test (low memory or disk) is the caller's business: ask holdReason() first.
 */
export async function runRestoreTest(deps: RestoreTestDeps): Promise<RestoreTest> {
  const now = deps.now ?? (() => new Date());
  const started = Date.now();
  const backup = deps.backup ?? (await listBackups(deps.dataDir))[0];
  if (!backup)
    throw restoreTestErrors.failed('There is no backup to test.', 'Back up now from Settings, then test it.');
  const tools = deps.tools ?? findPgTools();
  const scratchName = `${SCRATCH_PREFIX}${randomBytes(5).toString('hex')}`;
  const finish = async (
    state: 'passed' | 'failed',
    checks: RestoreCheck[],
    failure: RestoreTest['failure'],
  ) => {
    const result: RestoreTest = {
      at: now().toISOString(),
      backup: backup.name,
      state,
      took_ms: Date.now() - started,
      checks,
      failure,
    };
    await writeLastTest(deps.dataDir, result).catch((err: unknown) =>
      log.warn({ err }, 'the test result could not be saved'),
    );
    log.info({ backup: backup.name, state, ms: result.took_ms }, 'test restore finished');
    return result;
  };

  await dropLeftovers(deps.sql).catch(() => undefined);
  try {
    await deps.sql.unsafe(`create database ${quote(scratchName)}`);
  } catch (err) {
    throw restoreTestErrors.failed(
      (err as Error).message,
      'Ancile could not make a scratch database to test in. Check that the database user may create databases, then test again.',
    );
  }
  let scratch: Sql | null = null;
  try {
    const scratchUrl = withDatabase(deps.url, scratchName);
    scratch = postgres(scratchUrl, { max: 1, onnotice: () => {}, connect_timeout: 10 });
    // What the live database has before any restore: the extensions the dump expects.
    await scratch.unsafe('create extension if not exists vector');
    await scratch.unsafe('create extension if not exists pg_trgm');
    if (deps.signal?.aborted) throw new Error('cancelled');
    const r = await (deps.run ?? spawnProcess)(
      tools.restore,
      [
        '--single-transaction',
        '--exit-on-error',
        '--no-password',
        '--no-owner',
        `--dbname=${scratchName}`,
        backup.path,
      ],
      {
        timeoutMs: RESTORE_TIMEOUT_MS,
        env: { ...pgEnv(deps.url), PGDATABASE: scratchName },
        maxBytes: 16 * 1024,
      },
    );
    if (r.code !== 0) {
      const why = r.timedOut
        ? 'pg_restore took longer than 30 minutes.'
        : r.code === 127
          ? `pg_restore could not start (${tools.restore}).`
          : r.stderr.trim().split(/\r?\n/).slice(-3).join(' ');
      return await finish('failed', [{ name: 'Restore', ok: false, detail: why.slice(0, 200) }], {
        title: 'The latest backup did not restore',
        hint: 'Back up now, then test again. If it fails again, keep the old backup and see docs/runbooks/restore-backup.md.',
      });
    }
    const checks = [
      { name: 'Restore', ok: true, detail: 'The backup restored into a scratch database' },
      ...(await checkRestored(scratch, backup)),
    ];
    const bad = checks.find((c) => !c.ok);
    return await finish(
      bad ? 'failed' : 'passed',
      checks,
      bad
        ? {
            title: `The latest backup restored, but a check failed: ${bad.name}`,
            hint: 'Back up now and test again. The old backup is kept. If it fails again, Settings › Storage and history lists every backup.',
          }
        : null,
    );
  } finally {
    await scratch?.end({ timeout: 3 }).catch(() => undefined);
    await dropScratch(deps.sql, scratchName);
  }
}

/* ---- the schedule ---------------------------------------------------------------- */

export interface TesterDeps extends Omit<RestoreTestDeps, 'backup' | 'signal'> {
  appVersion: string;
  coreSchema: () => string | null;
  /** Called when a scheduled test fails, so the person hears of it (a quiet notice). */
  onFailed?: (t: RestoreTest) => void;
  /** Called when a test passed, with the backup it proved (db/damage.ts offers it after a damaged page). */
  onPassed?: (b: BackupInfo) => void;
}

/** When the next test is due, given the newest backup and the last test. */
export function nextDue(now: Date, last: RestoreTest | null, newest: BackupInfo | null): Date | null {
  if (!newest) return null;
  if (!last) return now;
  const at = Date.parse(last.at);
  return new Date(at + (last.state === 'failed' ? RETRY_AFTER_FAIL_MS : WEEK_MS));
}

export class RestoreTester {
  private busy: Promise<RestoreTest | null> | null = null;
  private held: string | null = null;
  private abort: AbortController | null = null;

  constructor(private readonly deps: TesterDeps) {}

  async status(): Promise<RestoreTestStatus> {
    const now = (this.deps.now ?? (() => new Date()))();
    const newest = (await listBackups(this.deps.dataDir))[0] ?? null;
    const last = await readLastTest(this.deps.dataDir);
    const due = nextDue(now, last, newest);
    return {
      last,
      running: this.busy !== null,
      paused: this.held,
      newest_backup: newest ? { name: newest.name, created_at: newest.created_at } : null,
      next_due: due ? due.toISOString() : null,
    };
  }

  /** Stop a running test at its next step (the scratch is dropped either way). */
  cancel(): void {
    this.abort?.abort();
  }

  /** Test the newest backup now. A test already running answers with the same result. */
  testNow(): Promise<RestoreTest | null> {
    if (this.busy) return this.busy;
    const job = (async () => {
      const newest = (await listBackups(this.deps.dataDir))[0];
      if (!newest) return null;
      this.held = await holdReason(this.deps, newest);
      if (this.held) return null;
      this.abort = new AbortController();
      try {
        const result = await runRestoreTest({ ...this.deps, backup: newest, signal: this.abort.signal });
        if (result.state === 'passed') this.deps.onPassed?.(newest);
        return result;
      } finally {
        this.abort = null;
      }
    })().finally(() => {
      this.busy = null;
    });
    this.busy = job;
    return job;
  }

  /**
   * The weekly beat (called every hour or so): take the weekly backup when none is newer than seven days, then
   * test the newest backup when its week is up. Both wait while memory or disk is low. Never throws.
   */
  async tick(): Promise<void> {
    try {
      const now = (this.deps.now ?? (() => new Date()))();
      let newest = (await listBackups(this.deps.dataDir))[0] ?? null;
      const old = !newest || now.getTime() - Date.parse(newest.created_at) > WEEK_MS;
      if (old && !this.busy) {
        const probe = newest ?? ({ bytes: 0 } as BackupInfo);
        this.held = await holdReason(this.deps, probe);
        if (!this.held) {
          newest = await takeBackup({
            url: this.deps.url,
            sql: this.deps.sql,
            dataDir: this.deps.dataDir,
            reason: 'scheduled',
            appVersion: this.deps.appVersion,
            coreSchema: this.deps.coreSchema(),
            knowledgeRevision: null,
            ...(this.deps.tools && { tools: this.deps.tools }),
            ...(this.deps.statfs && { statfs: this.deps.statfs }),
          });
          await pruneBackups(this.deps.dataDir);
        }
      }
      if (!newest) return;
      const last = await readLastTest(this.deps.dataDir);
      const due = nextDue(now, last, newest);
      // A backup taken after the last test starts a new week's test when the last one is a week old.
      if (due && due.getTime() <= now.getTime()) {
        const result = await this.testNow();
        if (result?.state === 'failed') this.deps.onFailed?.(result);
      }
    } catch (err) {
      log.warn({ err }, 'the weekly backup and test did not finish');
    }
  }
}
