/**
 * GH1d: the real database password is never on a command line.
 *
 * The unit tests cover what is decided in code: the arguments pg0 is started with, the quoting of the statement that
 * sets the password, and the one-time move of an older install's stored password. The live test goes through the real
 * entry point, `startPostgres` in scripts/runtime.mjs, against a throwaway pg0 instance of its own (own name, own
 * data folder, port ANCILE_TEST_PG_PORT or 5528), with a made-up password. It records the arguments of every process
 * the launcher starts and the machine's whole process list, and fails if the password appears in either. It runs when a
 * pg0 binary is found (PG0, this checkout's .ancile/bin, or the main checkout's) and is skipped otherwise.
 */
import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  alterRoleSql,
  BOOTSTRAP_PASSWORD,
  loginState,
  pg0StartArgs,
  pgInstanceFile,
  resetStoredPassword,
  SUPERUSER_MARK,
} from '../lib/pgpass.mjs';
import { startPostgres } from '../runtime.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REAL = 'made-up-real-password-for-the-test-7Qx';

test('pg0 is started with the throwaway password and nothing else secret', () => {
  const args = pg0StartArgs({
    name: 'x',
    port: 5528,
    dataDir: '/d',
    user: 'ancile',
    database: 'ancile',
    config: ['fsync=on'],
  });
  assert.equal(args[args.indexOf('--password') + 1], BOOTSTRAP_PASSWORD);
  assert.equal(args.filter((a) => a === '--password').length, 1);
  assert.deepEqual(args.slice(-2), ['-c', 'fsync=on']);
  assert.ok(!args.join(' ').includes(REAL));
});

test('the statement that sets the password is quoted, and keeps the password out of the server log', () => {
  const sql = alterRoleSql('anc"ile', `it's "odd"`);
  assert.ok(sql.indexOf('log_statement') < sql.indexOf('ALTER ROLE'));
  assert.ok(sql.indexOf("log_min_error_statement = 'panic'") < sql.indexOf('ALTER ROLE'));
  assert.ok(sql.includes(`ALTER ROLE "anc""ile" WITH PASSWORD 'it''s "odd"';`));
});

test("an older install's stored password is moved to the throwaway once, and nothing else in the file changes", () => {
  const home = mkdtempSync(join(tmpdir(), 'gh1d-home-'));
  try {
    assert.equal(resetStoredPassword('inst', home), 'absent');
    const file = pgInstanceFile('inst', home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'not json');
    assert.equal(resetStoredPassword('inst', home), 'unreadable');
    writeFileSync(
      file,
      JSON.stringify({ pid: 1, port: 5, username: 'ancile', password: REAL, database: 'ancile' }),
    );
    assert.equal(resetStoredPassword('inst', home), 'reset');
    const meta = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(meta.password, BOOTSTRAP_PASSWORD);
    assert.deepEqual(
      { ...meta, password: '' },
      { pid: 1, port: 5, username: 'ancile', password: '', database: 'ancile' },
    );
    assert.equal(resetStoredPassword('inst', home), 'same');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function findPg0() {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const here = join(ROOT, '.ancile', 'bin', `pg0${ext}`);
  const main = join(ROOT, '..', '..', '..', '.ancile', 'bin', `pg0${ext}`);
  return [process.env.PG0, here, main].find((p) => p && existsSync(p)) ?? null;
}

/** Every command line on this machine, one per line. */
function processCommandLines() {
  if (process.platform === 'win32') {
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'],
      { encoding: 'utf8', timeout: 60_000, windowsHide: true },
    );
    return r.stdout ?? '';
  }
  return spawnSync('ps', ['-eww', '-o', 'args='], { encoding: 'utf8', timeout: 30_000 }).stdout ?? '';
}

const PG0 = findPg0();
const PORT = Number(process.env.ANCILE_TEST_PG_PORT ?? 5528);
const NAME = 'gh1d-test';

test('startPostgres: the real password is never in an argument or in the process list, through a fresh start, a restart, an upgrade and a cut-off start', {
  skip: PG0 ? false : 'no pg0 binary found (set PG0)',
  timeout: 600_000,
}, async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'gh1d-pg-'));
  const seen = [];
  const realSpawn = childProcess.spawn;
  const realSpawnSync = childProcess.spawnSync;
  // Record the program and arguments of every process the launcher and its helpers start.
  childProcess.spawn = (file, args = [], ...rest) => {
    seen.push([file, ...(Array.isArray(args) ? args : [])]);
    return realSpawn(file, args, ...rest);
  };
  childProcess.spawnSync = (file, args = [], ...rest) => {
    seen.push([file, ...(Array.isArray(args) ? args : [])]);
    return realSpawnSync(file, args, ...rest);
  };
  syncBuiltinESMExports();
  const env = {
    POSTGRES_PORT: String(PORT),
    POSTGRES_USER: 'ancile',
    POSTGRES_PASSWORD: REAL,
    POSTGRES_DB: 'ancile',
    ANCILE_PG_DIR: dataDir,
  };
  const opts = { pg0: PG0, instance: NAME };
  const conn = { user: 'ancile', port: PORT, database: 'postgres' };
  const stop = () => realSpawnSync(PG0, ['stop', '--name', NAME], { encoding: 'utf8', timeout: 60_000 });
  const notInArgv = (when) => {
    const hit = seen.find((cmd) => cmd.some((a) => String(a).includes(REAL)));
    assert.equal(hit, undefined, `${when}: the real password was in an argument list`);
  };
  const noLeak = (when) => {
    notInArgv(when);
    assert.ok(!processCommandLines().includes(REAL), `${when}: the real password is in the process list`);
  };
  const works = (pw) => loginState(PG0, NAME, conn, pw);
  try {
    // 1. A fresh data folder: started with the throwaway, then the real one is set before startPostgres returns.
    const t0 = Date.now();
    await startPostgres(env, () => {}, opts);
    assert.equal(works(REAL), 'ok');
    assert.equal(
      works(BOOTSTRAP_PASSWORD),
      'denied',
      'the throwaway must stop working once the real one is set',
    );
    assert.equal(JSON.parse(readFileSync(pgInstanceFile(NAME), 'utf8')).password, BOOTSTRAP_PASSWORD);
    const started = seen.find((c) => c[1] === 'start');
    assert.ok(started, 'pg0 start was recorded');
    assert.equal(started[started.indexOf('--password') + 1], BOOTSTRAP_PASSWORD);
    noLeak('fresh start');
    console.log(`fresh start to real password in place: ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    // 2. A restart on the existing folder (pg0 does not re-apply --password; the real one stays).
    stop();
    await startPostgres(env, () => {}, opts);
    assert.equal(works(REAL), 'ok');
    assert.equal(works(BOOTSTRAP_PASSWORD), 'denied');
    noLeak('restart');

    // 3. An install from before this change: pg0 remembers the real password, which it would refuse to start without.
    stop();
    const file = pgInstanceFile(NAME);
    const meta = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, `${JSON.stringify({ ...meta, password: REAL }, null, 2)}\n`);
    await startPostgres(env, () => {}, opts);
    assert.equal(works(REAL), 'ok');
    assert.equal(
      JSON.parse(readFileSync(file, 'utf8')).password,
      BOOTSTRAP_PASSWORD,
      'the stored password was moved off',
    );
    noLeak('upgrade');

    // 4. A start cut off before the real password was set: the role still has the throwaway.
    const cut = realSpawnSync(
      PG0,
      ['psql', '--name', NAME, '--', '-w', '-d', `postgresql://ancile@127.0.0.1:${PORT}/postgres`, '-f', '-'],
      {
        input: alterRoleSql('ancile', BOOTSTRAP_PASSWORD),
        encoding: 'utf8',
        env: { ...process.env, PGPASSWORD: REAL },
      },
    );
    assert.equal(cut.status, 0);
    stop();
    await startPostgres(env, () => {}, opts);
    assert.equal(works(REAL), 'ok');
    assert.equal(works(BOOTSTRAP_PASSWORD), 'denied');
    noLeak('cut-off start');

    // 5. A password that is neither: refused with a plain message that does not repeat it.
    stop();
    await assert.rejects(
      () => startPostgres({ ...env, POSTGRES_PASSWORD: `${REAL}-changed` }, () => {}, opts),
      (e) => /refused the password in POSTGRES_PASSWORD/.test(e.message) && !e.message.includes(REAL),
    );
  } finally {
    childProcess.spawn = realSpawn;
    childProcess.spawnSync = realSpawnSync;
    syncBuiltinESMExports();
    stop();
    realSpawnSync(PG0, ['drop', '--name', NAME, '--force'], { encoding: 'utf8', timeout: 60_000 });
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(dirname(pgInstanceFile(NAME)), { recursive: true, force: true });
  }
});

test('startPostgres: an install made before GH1d (pg0 gave both roles the real password) starts, keeps the real password, and starts again', {
  skip: PG0 ? false : 'no pg0 binary found (set PG0)',
  timeout: 600_000,
}, async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'gh1d-old-'));
  const port = PORT + 1;
  const name = 'gh1d-old-test';
  const env = {
    POSTGRES_PORT: String(port),
    POSTGRES_USER: 'ancile',
    POSTGRES_PASSWORD: REAL,
    POSTGRES_DB: 'ancile',
    ANCILE_PG_DIR: dataDir,
  };
  const opts = { pg0: PG0, instance: name };
  const stop = () => spawnSync(PG0, ['stop', '--name', name], { encoding: 'utf8', timeout: 60_000 });
  const as = (user, pw) => loginState(PG0, name, { user, port, database: 'postgres' }, pw);
  try {
    // The way an older Ancile started pg0: the real password on its command line, for a fresh folder.
    const old = spawnSync(
      PG0,
      [
        'start',
        '--name',
        name,
        '--port',
        String(port),
        '--data-dir',
        dataDir,
        '--username',
        'ancile',
        '--password',
        REAL,
        '--database',
        'ancile',
      ],
      { encoding: 'utf8', timeout: 120_000 },
    );
    assert.equal(old.status, 0, `the old-style start failed: ${old.stdout}${old.stderr}`);
    assert.equal(as('postgres', REAL), 'ok', 'an old install gives pg0 own superuser the real password');
    stop();

    // 1. The first start after the upgrade goes through, and the profile's role keeps the real password.
    await startPostgres(env, () => {}, opts);
    assert.equal(as('ancile', REAL), 'ok');
    assert.equal(
      as('postgres', BOOTSTRAP_PASSWORD),
      'ok',
      'pg0 own superuser now takes the throwaway, as on a fresh folder',
    );
    assert.ok(existsSync(join(dataDir, SUPERUSER_MARK)), 'the folder is marked, so the move happens once');

    // 2. And the next start goes straight through.
    stop();
    await startPostgres(env, () => {}, opts);
    assert.equal(as('ancile', REAL), 'ok');

    // 3. A wrong password on an old install is refused plainly, and the folder is left as it was.
    stop();
    const other = mkdtempSync(join(tmpdir(), 'gh1d-old2-'));
    const name2 = `${name}-2`;
    const old2 = spawnSync(
      PG0,
      [
        'start',
        '--name',
        name2,
        '--port',
        String(port),
        '--data-dir',
        other,
        '--username',
        'ancile',
        '--password',
        REAL,
        '--database',
        'ancile',
      ],
      { encoding: 'utf8', timeout: 120_000 },
    );
    assert.equal(old2.status, 0);
    spawnSync(PG0, ['stop', '--name', name2], { encoding: 'utf8', timeout: 60_000 });
    await assert.rejects(
      () =>
        startPostgres({ ...env, ANCILE_PG_DIR: other, POSTGRES_PASSWORD: `${REAL}-changed` }, () => {}, {
          pg0: PG0,
          instance: name2,
        }),
      (e) => /refused the password in POSTGRES_PASSWORD/.test(e.message) && !e.message.includes(REAL),
    );
    assert.ok(!existsSync(join(other, SUPERUSER_MARK)));
    spawnSync(PG0, ['drop', '--name', name2, '--force'], { encoding: 'utf8', timeout: 60_000 });
    rmSync(other, { recursive: true, force: true });
    rmSync(dirname(pgInstanceFile(name2)), { recursive: true, force: true });
  } finally {
    stop();
    spawnSync(PG0, ['drop', '--name', name, '--force'], { encoding: 'utf8', timeout: 60_000 });
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(dirname(pgInstanceFile(name)), { recursive: true, force: true });
  }
});
