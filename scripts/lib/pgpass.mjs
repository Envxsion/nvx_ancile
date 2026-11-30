/**
 * ------------------------------------------------------------------
 *  Title    |  The database password, off the command line
 *  Ref      |  DESIGN.md §5.12 · §7 crash safety · GH1d (review A5)
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  pg0 (the bundled Postgres launcher) takes the role's
 *           |  password only as `--password`, so a process list shows
 *           |  it to anything running as the person, who could then
 *           |  connect to the database. Ancile starts pg0 with a fixed
 *           |  throwaway password that is not a secret, then sets the
 *           |  real one over the connection.
 *  How      |  What pg0 v0.15.2 does (proved on a throwaway instance,
 *           |  see spec GH1d):
 *           |  - a fresh data folder gets the password given to
 *           |    `start`, and pg0 writes it to its own instance.json;
 *           |  - a restart does NOT re-apply `--password` to the role,
 *           |    but a password that differs from instance.json makes
 *           |    `start` fail (exit 1, server stopped);
 *           |  - after `ALTER ROLE`, `pg0 info` says "not running"
 *           |    (pg0 checks with its stored password), so readiness is
 *           |    asked of the database, not of pg0.
 *           |  So: always start with the throwaway (an install made
 *           |  before this change has its stored password reset to it
 *           |  first, once), wait until a login works, and set the real
 *           |  password from the throwaway login if it is not set yet.
 *           |  The SQL goes in on stdin and the passwords in PGPASSWORD,
 *           |  never in argv.
 *  Note     |  The throwaway is public on purpose. The window in which
 *           |  a role holds it is the time between the first start of a
 *           |  data folder and the ALTER ROLE that follows (a few
 *           |  hundred milliseconds), and again only after a crash in
 *           |  between. Postgres listens on 127.0.0.1 only. pg0's
 *           |  instance.json holds only the throwaway, so the real
 *           |  password is never written there either.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** What pg0 is started with. Not a secret: it is in the source, and only ever holds a role for a moment. */
export const BOOTSTRAP_PASSWORD = 'ancile-bootstrap-not-a-secret';

/** pg0's `start` arguments. There is no password parameter for the real one, on purpose. */
export function pg0StartArgs({ name, port, dataDir, user, database, config = [] }) {
  const args = [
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
    BOOTSTRAP_PASSWORD,
    '--database',
    database,
  ];
  for (const c of config) args.push('-c', c);
  return args;
}

/** Where pg0 keeps what it knows about an instance (it has no setting for the folder). */
export const pgInstanceFile = (name, home = homedir()) =>
  join(home, '.pg0', 'instances', name, 'instance.json');

/**
 * An instance started before this change was given the real password on argv, and pg0 stored it in
 * instance.json; a start with any other password then fails. Put the throwaway there, once, so the next
 * start goes through. Returns what it found: 'absent', 'unreadable', 'same' or 'reset'.
 */
export function resetStoredPassword(name, home = homedir()) {
  const file = pgInstanceFile(name, home);
  if (!existsSync(file)) return 'absent';
  let meta;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return 'unreadable';
  }
  if (!meta || typeof meta.password !== 'string') return 'unreadable';
  if (meta.password === BOOTSTRAP_PASSWORD) return 'same';
  meta.password = BOOTSTRAP_PASSWORD;
  writeFileSync(file, `${JSON.stringify(meta, null, 2)}\n`);
  return 'reset';
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quoteIdent = (s) => `"${String(s).replace(/"/g, '""')}"`;
const quoteLiteral = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * The statements that set the role's password. They are sent on stdin, so they are not in any argument list, and
 * they turn statement logging off for the session first so that a failure cannot put the password in the server log.
 */
export function alterRoleSql(user, password) {
  return [
    `SET log_statement = 'none';`,
    `SET log_min_error_statement = 'panic';`,
    `ALTER ROLE ${quoteIdent(user)} WITH PASSWORD ${quoteLiteral(password)};`,
    '',
  ].join('\n');
}

/** The full connection address without a password (a bare -d would drop pg0's host and port). */
export const pgUri = ({ user, port, database }) => `postgresql://${user}@127.0.0.1:${port}/${database}`;

/**
 * Run psql through pg0 against this instance. The password goes in PGPASSWORD and the SQL in `input` or as the
 * arguments given, never the password in argv. No shell: nothing here is split on spaces or seen by cmd.exe.
 */
export function pg0Psql(
  pg0,
  name,
  { user, port, database = 'postgres', password, args = [], input, timeout = 30_000 },
) {
  const r = spawnSync(
    pg0,
    [
      'psql',
      '--name',
      name,
      '--',
      '-w',
      '-d',
      pgUri({ user, port, database }),
      '-v',
      'ON_ERROR_STOP=1',
      ...args,
    ],
    {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      input,
      env: { ...process.env, PGPASSWORD: password, PGCONNECT_TIMEOUT: '5' },
    },
  );
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { ok: r.status === 0, out, denied: /password authentication failed/i.test(out) };
}

/** 'ok', 'denied' (the server answered and refused the password) or 'unreachable' (not up yet, or no instance). */
export function loginState(pg0, name, conn, password) {
  const r = pg0Psql(pg0, name, { ...conn, password, args: ['-tAc', 'SELECT 1'] });
  return r.ok ? 'ok' : r.denied ? 'denied' : 'unreachable';
}

/**
 * Make sure the role has the real password. Real already works: nothing to do. Only the throwaway works (a fresh
 * data folder, or a start that was cut off before this ran): set the real one over that login. Neither works: say so.
 * Returns 'already', 'set' or 'denied'. A server still starting counts as 'unreachable' and is waited for.
 */
export async function adoptPassword(pg0, name, conn, real, sleep = defaultSleep) {
  if (!real || real === BOOTSTRAP_PASSWORD)
    return loginState(pg0, name, conn, BOOTSTRAP_PASSWORD) === 'ok' ? 'already' : 'denied';
  for (let i = 0; i < 20; i++) {
    const withReal = loginState(pg0, name, conn, real);
    if (withReal === 'ok') return 'already';
    const withThrowaway = loginState(pg0, name, conn, BOOTSTRAP_PASSWORD);
    if (withThrowaway === 'ok') {
      const r = pg0Psql(pg0, name, {
        ...conn,
        password: BOOTSTRAP_PASSWORD,
        args: ['-f', '-'],
        input: alterRoleSql(conn.user, real),
      });
      if (!r.ok) throw new Error(`Could not set the database password:\n${redactPassword(r.out, real)}`);
      return loginState(pg0, name, conn, real) === 'ok' ? 'set' : 'denied';
    }
    if (withReal === 'denied' && withThrowaway === 'denied') return 'denied';
    await sleep(500);
  }
  return 'denied';
}

/** Whatever psql printed, with the password taken out, so an error can be shown. */
export const redactPassword = (text, password) =>
  password ? String(text).split(password).join('[password]') : String(text);

/* ---- An install made before GH1d: pg0's own superuser ------------------------------------------------------ */

/** Written in the data folder once pg0's superuser takes the throwaway (a fresh folder, or after the move below). */
export const SUPERUSER_MARK = '.ancile-pg0-superuser';

/** The folder of Postgres's own programs that pg0 installed (pg_ctl, psql), or null when there is none. */
export function pgBinDir(home = homedir()) {
  const root = join(home, '.pg0', 'installation');
  if (!existsSync(root)) return null;
  const versions = readdirSync(root).sort().reverse();
  for (const v of versions) {
    const bin = join(root, v, 'bin');
    if (existsSync(join(bin, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl'))) return bin;
  }
  return null;
}

/**
 * pg0 `start` logs in as its own superuser, `postgres`, with the password it is given, and stops the server when
 * that fails (GH1d handoff, finding 3). An install made before GH1d gave both roles the real password, so a start
 * with the throwaway is refused and Postgres stops. Once, before pg0 starts it: start Postgres with its own pg_ctl
 * (no password on any command line), log in as the profile's role with the real password, give `postgres` the
 * throwaway (as a fresh folder has it), stop, and mark the folder. The profile's role keeps the real password.
 * Returns 'moved', 'skipped' (nothing to do, or no pg_ctl) or 'denied' (the real password does not log in).
 */
export async function moveSuperuserToThrowaway({ dataDir, port, user, real, home, sleep = defaultSleep }) {
  const mark = join(dataDir, SUPERUSER_MARK);
  if (existsSync(mark) || !existsSync(join(dataDir, 'PG_VERSION'))) return 'skipped';
  if (!real || real === BOOTSTRAP_PASSWORD || user === 'postgres') {
    writeFileSync(mark, 'throwaway\n');
    return 'skipped';
  }
  const bin = pgBinDir(home);
  if (!bin) return 'skipped';
  const ext = process.platform === 'win32' ? '.exe' : '';
  const pgCtl = join(bin, `pg_ctl${ext}`);
  const psql = join(bin, `psql${ext}`);
  const ctl = (args) =>
    spawnSync(pgCtl, args, { encoding: 'utf8', timeout: 90_000, windowsHide: true, stdio: 'ignore' });
  const sql = (args, input) =>
    spawnSync(
      psql,
      ['-w', '-d', pgUri({ user, port, database: 'postgres' }), '-v', 'ON_ERROR_STOP=1', ...args],
      {
        encoding: 'utf8',
        timeout: 30_000,
        windowsHide: true,
        input,
        env: { ...process.env, PGPASSWORD: real, PGCONNECT_TIMEOUT: '5' },
      },
    );
  const started = ctl([
    'start',
    '-D',
    dataDir,
    '-w',
    '-t',
    '60',
    '-o',
    `-p ${port} -c listen_addresses=127.0.0.1`,
  ]);
  if (started.status !== 0) return 'skipped';
  try {
    let probe = sql(['-tAc', "SELECT count(*) FROM pg_roles WHERE rolname = 'postgres'"]);
    for (
      let i = 0;
      i < 20 && probe.status !== 0 && !/password authentication failed/i.test(`${probe.stderr}`);
      i++
    ) {
      await sleep(500);
      probe = sql(['-tAc', "SELECT count(*) FROM pg_roles WHERE rolname = 'postgres'"]);
    }
    if (probe.status !== 0)
      return /password authentication failed/i.test(`${probe.stderr}`) ? 'denied' : 'skipped';
    if (String(probe.stdout).trim() === '1') {
      const r = sql(['-f', '-'], alterRoleSql('postgres', BOOTSTRAP_PASSWORD));
      if (r.status !== 0) return 'skipped';
    }
    writeFileSync(mark, 'throwaway\n');
    return 'moved';
  } finally {
    ctl(['stop', '-D', dataDir, '-m', 'fast', '-w', '-t', '60']);
  }
}
