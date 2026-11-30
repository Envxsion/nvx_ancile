/**
 * ------------------------------------------------------------------
 *  Title    |  Whether saving works
 *  Ref      |  0.2.0 row DR1 (disk full)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the disk is full a save fails. Say so once, in
 *           |  words, and say when it works again, instead of logging
 *           |  the same failure every few seconds.
 *  How      |  A tiny shared flag. The partial saver (conductor/
 *           |  partial.ts) sets it on a full disk and clears it on its
 *           |  next success; GET /system/recovery reports it.
 *  Note     |  Reads and writes of the flag are synchronous and carry
 *           |  no content.
 * ------------------------------------------------------------------
 */

import { isDiskFull } from '../conductor/partial';
import { logFor } from '../obs/logger';

const log = logFor('save-health');

let diskFull = false;

export const saveHealth = {
  diskFull: () => diskFull,
  /** A write failed. Only a full disk is remembered: other failures are logged by their owner. */
  failed(err: unknown): void {
    if (isDiskFull(err)) {
      if (!diskFull) log.error('the disk is full: saving is paused until there is space');
      diskFull = true;
    } else log.warn({ err }, 'a partial answer could not be saved');
  },
  recovered(): void {
    if (diskFull) log.info('there is space again: saving has resumed');
    diskFull = false;
  },
  /** For tests. */
  reset(): void {
    diskFull = false;
  },
};
