/**
 * ------------------------------------------------------------------
 *  Title    |  A full disk, a damaged page and a database that is
 *           |  not answering, in words
 *  Ref      |  0.2.0 row DR1 (edge cases) · PG1 · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When Postgres says the disk is full (53100) or that a
 *           |  page is damaged (XX001, XX002), or is not there to
 *           |  answer (the desktop app is starting it again, PG1), the
 *           |  person gets what happened and what to do, not
 *           |  "Something went wrong".
 *           |  A damaged page offers the last backup that was proved
 *           |  by a test restore, and says what would be lost: what
 *           |  was changed after it.
 *  How      |  classifyDbError(err) returns an AncileError or null;
 *           |  the shared error handler (obs/errors.ts) asks it for
 *           |  an error it does not know. setLastTested() is told by
 *           |  the test restore which backup last passed.
 *  Note     |  It only reads the error. It never starts a restore:
 *           |  that is a button the person presses (Settings, or the
 *           |  start-up screen), and a restore keeps a safety copy
 *           |  first (db/backup.ts).
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export interface LastTested {
  /** The backup's file name. */
  name: string;
  /** When the backup was taken (ISO): what changed after it would be lost. */
  createdAt: string;
}

let lastTested: LastTested | null = null;

export function setLastTested(t: LastTested | null): void {
  lastTested = t;
}

const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

export const damageErrors = {
  diskFull: () =>
    new AncileError({
      code: 'system.disk_full',
      title: 'The disk is full, so NVX Ancile cannot save',
      hint: 'Free some space (empty the Recycle Bin, remove large downloads). Nothing is half saved: it saves again once there is room.',
      status: 507,
      errorClass: 'capacity',
    }),
  unreachable: () =>
    new AncileError({
      code: 'system.database_unreachable',
      title: 'The database is not answering',
      hint: 'NVX Ancile starts it again by itself, so try again in a minute. If this stays, open Settings, Health: it says what the database is doing, and what to do if it cannot start.',
      status: 503,
      errorClass: 'transient',
      retryable: true,
    }),
  damaged: (last: LastTested | null) =>
    new AncileError({
      code: 'system.database_damaged',
      title: 'Part of the database is damaged',
      hint: last
        ? `Close NVX Ancile and restore the last tested backup (${when(last.createdAt)}) from the start-up screen. You would lose changes made after ${when(last.createdAt)}. Your files and the folder of backups are not touched.`
        : 'Close NVX Ancile and restore a backup from the start-up screen. Settings › Storage and history lists them. You would lose changes made after the backup you pick.',
      status: 503,
      errorClass: 'permanent',
      ...(last && { context: { backup: last.name, backup_at: last.createdAt } }),
    }),
};

/** Postgres's own code on an error from the driver, or null. */
const pgCode = (err: unknown): string | null => {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : null;
};

/** The port of Core's database, so a refused connection to it can be told from a refused one to anything else. */
let databasePort: number | null = null;

/** Note which port Core's database is on (from DATABASE_URL), once at start. */
export function setDatabasePort(url: string): void {
  try {
    const u = new URL(url);
    databasePort = u.port ? Number(u.port) : 5432;
  } catch {
    databasePort = null;
  }
}

/** What the driver says when the server is gone: its own connection codes, and Postgres's shutdown codes. */
const DATABASE_GONE = new Set([
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'CONNECTION_ENDED',
  'CONNECT_TIMEOUT',
  // admin_shutdown, crash_shutdown, cannot_connect_now (starting up or in recovery).
  '57P01',
  '57P02',
  '57P03',
]);

/** Is this "the database is not there to answer" (as opposed to a query that is wrong)? */
export function isDatabaseGone(err: unknown): boolean {
  const code = pgCode(err);
  if (code && DATABASE_GONE.has(code)) return true;
  const e = err as { code?: unknown; syscall?: unknown; port?: unknown } | null;
  // A refused connection, to the port Core's database is on.
  return (
    code === 'ECONNREFUSED' && e?.syscall === 'connect' && databasePort !== null && e.port === databasePort
  );
}

/** A full disk, a damaged page or a database that is not answering as an AncileError; null for every other error. */
export function classifyDbError(err: unknown): AncileError | null {
  const code = pgCode(err);
  if (code === '53100' || code === 'ENOSPC') return damageErrors.diskFull();
  if (code === 'XX001' || code === 'XX002') return damageErrors.damaged(lastTested);
  if (isDatabaseGone(err)) return damageErrors.unreachable();
  return null;
}
