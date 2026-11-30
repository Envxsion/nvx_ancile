/**
 * ------------------------------------------------------------------
 *  Title    |  The guard's errors
 *  Ref      |  docs/errors.md (This computer's guards) · 0.2.0 row C2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What a person reads when memory or disk is short: what
 *           |  happened, and what to do. Kept apart from the guard so
 *           |  system/disk.ts can raise them without a cycle.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const memoryCriticalAsk = () =>
  new AncileError({
    code: 'guard.memory_critical',
    title: 'Memory is very low. Start anyway?',
    hint: 'Free some memory by closing other programs, or press Start anyway above the message box: it sends this once. Nothing was started.',
    status: 409,
    errorClass: 'capacity',
    context: { ask: true },
  });

export const memoryWaiting = (what: string) =>
  new AncileError({
    code: 'guard.memory_waiting',
    title: `Memory is low, so ${what} waits`,
    hint: 'It is not lost. Free some memory, or try again in a minute: it can start once memory is free.',
    status: 503,
    retryable: true,
    errorClass: 'capacity',
  });

export const diskPaused = (what: string, drive: string) =>
  new AncileError({
    code: 'guard.disk_paused',
    title: `Disk space is very low on ${drive}, so ${what} waits`,
    hint: `Free some space on ${drive} (empty the bin, remove large downloads), then try again. Nothing was changed.`,
    status: 507,
    errorClass: 'capacity',
    context: { drive },
  });
