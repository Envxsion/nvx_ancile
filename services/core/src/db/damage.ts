/**
 * ------------------------------------------------------------------
 *  Title    |  A full disk and a damaged database page, in words
 *  Ref      |  0.2.0 row DR1 (edge cases) · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When Postgres says the disk is full (53100) or that a
 *           |  page is damaged (XX001, XX002), the person gets what
 *           |  happened and what to do, not "Something went wrong".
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

/** A full disk or a damaged page as an AncileError; null for every other error. */
export function classifyDbError(err: unknown): AncileError | null {
  const code = pgCode(err);
  if (code === '53100' || code === 'ENOSPC') return damageErrors.diskFull();
  if (code === 'XX001' || code === 'XX002') return damageErrors.damaged(lastTested);
  return null;
}
