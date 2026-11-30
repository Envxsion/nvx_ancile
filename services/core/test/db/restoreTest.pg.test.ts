/**
 * DR1: a backup is proved by restoring it (needs CORE_TEST_DATABASE_URL: the throwaway Postgres; the real
 * pg_dump and pg_restore from pg0 are used). A good backup restores into a scratch database, the checks pass
 * and the scratch is dropped; a broken backup, a backup that does not match its own list of counts, and a
 * damaged file are each reported with what to do. Low memory or disk holds the test.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { findPgTools, listBackups, takeBackup } from '../../src/db/backup';
import { migrate } from '../../src/db/migrate';
import {
  holdReason,
  nextDue,
  RETRY_AFTER_FAIL_MS,
  RestoreTester,
  readLastTest,
  runRestoreTest,
  WEEK_MS,
} from '../../src/db/restoreTest';
import { type Throwaway, throwawayDb } from '../support/throwaway-db';

const base = inject('pgUrl');

describe.skipIf(!base)('the tested restore (postgres)', () => {
  let db: Throwaway;
  let dataDir: string;
  /** The newest migration, read from the database so a later migration never breaks these tests. */
  let latest = '';
  const dirs: string[] = [];
  const tools = findPgTools();

  const scratchLeft = async () =>
    (
      await db.sql<
        { datname: string }[]
      >`select datname from pg_database where datname like 'ancile\\_restoretest\\_%'`
    ).length;

  const backup = (reason: 'manual' | 'scheduled' = 'manual') =>
    takeBackup({
      url: db.url,
      sql: db.sql,
      dataDir,
      reason,
      appVersion: '0.0.0-test',
      coreSchema: latest,
      knowledgeRevision: null,
      tools,
    });

  beforeAll(async () => {
    db = await throwawayDb(base as string, 'ancile_coretest_restore_test');
    await migrate(db.sql);
    latest =
      (await db.sql<{ name: string }[]>`select max(name) as name from core._migrations`)[0]?.name ?? '';
    // some rows to restore
    await db.sql`insert into core.users (id, display_name) values ('usr_a', 'Ada'), ('usr_b', 'Bo')`;
    await db.sql`insert into core.workspaces (id, name, slug) values ('ws_a', 'Home', 'home')`;
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  const fresh = () => {
    dataDir = mkdtempSync(join(tmpdir(), 'ancile-rt-'));
    dirs.push(dataDir);
    return dataDir;
  };

  it('a backup restores into a scratch database, passes its checks, and the scratch is dropped', async () => {
    fresh();
    const b = await backup();
    expect(b.manifest).toBeDefined();
    const r = await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(r.state).toBe('passed');
    expect(r.failure).toBeNull();
    expect(r.checks.map((c) => c.name)).toEqual(['Restore', 'Schema version', 'Row counts', 'A sample read']);
    expect(r.checks.every((c) => c.ok)).toBe(true);
    expect(r.backup).toBe(b.name);
    expect(await scratchLeft()).toBe(0);
    // the result is kept in the data folder
    expect((await readLastTest(dataDir))?.state).toBe('passed');
  }, 120_000);

  it('does not touch the live database', async () => {
    fresh();
    await backup();
    const before = await db.sql`select count(*)::int as n from core.users`;
    await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    const after = await db.sql`select count(*)::int as n from core.users`;
    expect(after[0]?.n).toBe(before[0]?.n);
  }, 120_000);

  it('reports a broken backup, with what to do, and still drops the scratch', async () => {
    fresh();
    const b = await backup();
    writeFileSync(b.path, 'this is not a dump');
    const r = await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(r.state).toBe('failed');
    expect(r.failure?.title).toMatch(/did not restore/);
    expect(r.failure?.hint).toMatch(/Back up now/);
    expect(r.checks[0]).toMatchObject({ name: 'Restore', ok: false });
    expect(await scratchLeft()).toBe(0);
    expect((await readLastTest(dataDir))?.state).toBe('failed');
  }, 120_000);

  it('fails when the restored rows do not match the backup list of counts', async () => {
    fresh();
    const b = await backup();
    const metaPath = `${b.path}.json`;
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      manifest: { before: Record<string, number>; after: Record<string, number> };
    };
    meta.manifest.before['core.users'] = 50;
    meta.manifest.after['core.users'] = 60;
    writeFileSync(metaPath, JSON.stringify(meta));
    const r = await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(r.state).toBe('failed');
    const counts = r.checks.find((c) => c.name === 'Row counts');
    expect(counts?.ok).toBe(false);
    expect(counts?.detail).toMatch(/core\.users has \d+ rows/);
    expect(r.failure?.title).toMatch(/a check failed: Row counts/);
  }, 120_000);

  it('fails when the schema version is not the one the backup was taken at', async () => {
    fresh();
    const b = await backup();
    const metaPath = `${b.path}.json`;
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    meta.core_schema = '9999_from_the_future.sql';
    writeFileSync(metaPath, JSON.stringify(meta));
    const r = await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(r.checks.find((c) => c.name === 'Schema version')?.ok).toBe(false);
    expect(r.state).toBe('failed');
  }, 120_000);

  it('an old backup without counts passes on the restore and a sample read, and says so', async () => {
    fresh();
    const b = await backup();
    const metaPath = `${b.path}.json`;
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    meta.manifest = undefined;
    writeFileSync(metaPath, JSON.stringify(meta));
    const r = await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(r.state).toBe('passed');
    expect(r.checks.find((c) => c.name === 'Row counts')?.detail).toMatch(/no list of counts/);
  }, 120_000);

  it('removes a scratch database that a crash left behind', async () => {
    fresh();
    await backup();
    await db.sql.unsafe('create database ancile_restoretest_deadbeef00');
    expect(await scratchLeft()).toBe(1);
    await runRestoreTest({ url: db.url, sql: db.sql, dataDir, tools });
    expect(await scratchLeft()).toBe(0);
  }, 120_000);

  it('waits while memory or disk is low', async () => {
    fresh();
    const b = await backup();
    expect(await holdReason({ dataDir, freeMemory: () => 200 * 1024 ** 2 }, b)).toMatch(/Memory is low/);
    expect(
      await holdReason(
        { dataDir, freeMemory: () => 8 * 1024 ** 3, statfs: async () => ({ bavail: 10, bsize: 4096 }) },
        b,
      ),
    ).toMatch(/Disk space is low/);
    expect(await holdReason({ dataDir, freeMemory: () => 8 * 1024 ** 3 }, b)).toBeNull();
    // C2: this computer's guard holding backups back is reason enough, in its own words.
    const guard = () => 'Memory is low, so this backup waits.';
    expect(await holdReason({ dataDir, freeMemory: () => 8 * 1024 ** 3, guard }, b)).toBe(guard());
    expect(await holdReason({ dataDir, freeMemory: () => 8 * 1024 ** 3, guard: () => null }, b)).toBeNull();

    const tester = new RestoreTester({
      url: db.url,
      sql: db.sql,
      dataDir,
      tools,
      appVersion: '0.0.0-test',
      coreSchema: () => latest,
      freeMemory: () => 100 * 1024 ** 2,
    });
    expect(await tester.testNow()).toBeNull();
    const st = await tester.status();
    expect(st.paused).toMatch(/Memory is low/);
    expect(st.last).toBeNull();
    expect(await scratchLeft()).toBe(0);
  }, 120_000);

  it('the weekly beat takes the weekly backup when none is newer than seven days, tests it, then waits a week', async () => {
    fresh();
    // The backup itself is stamped with the real clock, so the beat's clock starts there too (a fixed day failed
    // once that day was more than a week old).
    let now = new Date();
    const failed: unknown[] = [];
    const tester = new RestoreTester({
      url: db.url,
      sql: db.sql,
      dataDir,
      tools,
      appVersion: '0.0.0-test',
      coreSchema: () => latest,
      freeMemory: () => 8 * 1024 ** 3,
      now: () => now,
      onFailed: (t) => failed.push(t),
    });
    expect((await tester.status()).next_due).toBeNull(); // no backup yet
    await tester.tick();
    const list = await listBackups(dataDir);
    expect(list).toHaveLength(1);
    expect(list[0]?.reason).toBe('scheduled');
    const first = await readLastTest(dataDir);
    expect(first?.state).toBe('passed');
    // an hour later nothing is due
    now = new Date(now.getTime() + 3600_000);
    await tester.tick();
    expect(await listBackups(dataDir)).toHaveLength(1);
    // a week and a day later: a new backup and a new test
    now = new Date(now.getTime() + WEEK_MS + 24 * 3600_000);
    await tester.tick();
    expect(await listBackups(dataDir)).toHaveLength(2);
    expect((await readLastTest(dataDir))?.at).not.toBe(first?.at);
    expect(failed).toHaveLength(0);
  }, 240_000);

  it('nextDue: never tested is due now, a pass waits a week, a failure retries in six hours', () => {
    const now = new Date('2026-11-13T06:00:00Z');
    const newest = { name: 'b', created_at: now.toISOString() } as never;
    expect(nextDue(now, null, null)).toBeNull();
    expect(nextDue(now, null, newest)?.getTime()).toBe(now.getTime());
    const base = { at: now.toISOString(), backup: 'b', took_ms: 1, checks: [], failure: null };
    expect(nextDue(now, { ...base, state: 'passed' }, newest)?.getTime()).toBe(now.getTime() + WEEK_MS);
    expect(nextDue(now, { ...base, state: 'failed' }, newest)?.getTime()).toBe(
      now.getTime() + RETRY_AFTER_FAIL_MS,
    );
  });
});
