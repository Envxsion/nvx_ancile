import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql as drizzleSql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connect, type Database } from '../../src/db/client';
import { classifyDbError, setDatabasePort } from '../../src/db/damage';

// PG1: when Postgres dies under the desktop app and the supervisor starts it again, Core's pool must
// come back by itself: the same handle, its LISTEN included, with no restart of Core.
//
// This test owns a throwaway Postgres (its own data folder, port 5494 unless ANCILE_TEST_PG_PORT says
// another) and kills it the way an antivirus or the out-of-memory killer does. It needs the Postgres
// programs: ANCILE_TEST_PG_BIN names their folder, or a pg0 install under ~/.pg0 is used. Without
// them it skips and says why.

const run = promisify(execFile);
const PORT = Number(process.env.ANCILE_TEST_PG_PORT ?? 5494);

/**
 * A Postgres program that leaves a daemon behind (pg_ctl start). With pipes the daemon would keep them open
 * and the call would never finish, so its output goes nowhere and the call ends when the program does.
 */
function runDetached(program: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: 'ignore', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${program} ${args[0]} ended with ${code}`)),
    );
  });
}

function pgBin(): string | null {
  const fromEnv = process.env.ANCILE_TEST_PG_BIN;
  const tool = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
  if (fromEnv) return existsSync(join(fromEnv, tool)) ? fromEnv : null;
  const root = join(homedir(), '.pg0', 'installation');
  if (!existsSync(root)) return null;
  for (const v of readdirSync(root).sort().reverse()) {
    const bin = join(root, v, 'bin');
    if (existsSync(join(bin, tool))) return bin;
  }
  return null;
}

const BIN = pgBin();
const exe = (n: string) => join(BIN as string, process.platform === 'win32' ? `${n}.exe` : n);

describe.skipIf(!BIN)('Core and a Postgres that dies and is started again (PG1)', () => {
  let dir: string;
  let data: string;
  let db: Database;
  const url = `postgres://ancile@127.0.0.1:${PORT}/postgres`;

  const start = () =>
    runDetached(exe('pg_ctl'), [
      'start',
      '-w',
      '-t',
      '60',
      '-D',
      data,
      '-l',
      join(dir, 'pg.log'),
      '-o',
      `-p ${PORT} -c listen_addresses=127.0.0.1 -c fsync=off`,
    ]);
  /** The way an antivirus or the out-of-memory killer ends it: no clean shutdown, no checkpoint. */
  const crash = () => runDetached(exe('pg_ctl'), ['stop', '-w', '-m', 'immediate', '-D', data]);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-pg1-'));
    data = join(dir, 'data');
    await run(exe('initdb'), ['-D', data, '-U', 'ancile', '--auth=trust', '-E', 'UTF8']);
    await start();
    db = await connect(url, { attempts: 3 });
  }, 120_000);

  afterAll(async () => {
    await db?.close().catch(() => undefined);
    await crash().catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }, 60_000);

  it('answers queries again on the same pool, and the second pool too, once Postgres is back', async () => {
    expect((await db.sql`select 1 as n`)[0]?.n).toBe(1);
    await db.db.execute(drizzleSql`select 1`);

    await crash();
    // While it is down a query fails (it does not hang): that is what the person's pages would see.
    const down = await db.sql`select 1`.then(
      () => null,
      (e: unknown) => e,
    );
    expect(down).toBeTruthy();
    // ...and Core says so in words, not "Something went wrong inside Ancile".
    setDatabasePort(url);
    expect(classifyDbError(down)).toMatchObject({ code: 'system.database_unreachable', retryable: true });

    await start();
    // The next queries, on the same handles, work. No new connect(), no restart of Core.
    await vi.waitFor(async () => expect((await db.sql`select 2 as n`)[0]?.n).toBe(2), {
      timeout: 20_000,
      interval: 250,
    });
    await vi.waitFor(async () => void (await db.db.execute(drizzleSql`select 2`)), {
      timeout: 20_000,
      interval: 250,
    });
  }, 120_000);

  it('hears NOTIFY again after Postgres is back: LISTEN is set up again by itself', async () => {
    const heard: string[] = [];
    let listening = 0;
    await db.sql.listen(
      'pg1_test',
      (payload) => heard.push(payload),
      () => {
        listening++;
      },
    );
    expect(listening).toBe(1);
    await db.sql.notify('pg1_test', 'before');
    await vi.waitFor(() => expect(heard).toContain('before'), { timeout: 10_000 });

    await crash();
    await start();

    // The listener asks again on its own (the onlisten callback runs again, which is how the outbox relay
    // knows to look at what it missed).
    await vi.waitFor(() => expect(listening).toBeGreaterThanOrEqual(2), { timeout: 30_000, interval: 250 });
    await vi.waitFor(
      async () => {
        await db.sql.notify('pg1_test', 'after');
        expect(heard).toContain('after');
      },
      { timeout: 20_000, interval: 500 },
    );
  }, 120_000);
});
