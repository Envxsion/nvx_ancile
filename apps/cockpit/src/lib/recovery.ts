/**
 * ------------------------------------------------------------------
 *  Title    |  What was recovered, safe mode, the tested restore
 *  Ref      |  0.2.0 row DR1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's side of crash safety: ask Core what an
 *           |  unclean stop left (answers, drafts, runs), whether
 *           |  safe mode is offered, and how the last test restore of
 *           |  a backup went.
 *  How      |  useRecovery() reads GET /system/recovery once and keeps
 *           |  it; recoveryNotice() says whether the strip shows and
 *           |  what it is about (pure, so a test can hold it). The
 *           |  actions call Core and read again. The entry carries
 *           |  only this file: the strip and the Settings block load
 *           |  when they are needed.
 *  Note     |  Times are 12-hour (4:12 pm). Nothing here sends
 *           |  anything off this computer.
 * ------------------------------------------------------------------
 */

import type { Recovery, RestoreTestStatus } from '@nvx/contracts/recovery';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

export const RECOVERY_KEY = ['system', 'recovery'] as const;
export const RESTORE_TEST_KEY = ['system', 'backup-test'] as const;

/** Read once at start and again after an action: what a crash left does not change while the app runs. */
export function useRecovery() {
  return useQuery({
    queryKey: RECOVERY_KEY,
    queryFn: () => api.get<Recovery>('/system/recovery'),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

export interface RecoveryNotice {
  /** Draw the strip. */
  show: boolean;
  /** Safe mode is offered (two crashes in ten minutes). */
  safeOffered: boolean;
  /** Things to list: answers, drafts and runs. */
  items: number;
}

/**
 * Whether the strip shows. After an unclean stop with something to show, or when safe mode is offered; never
 * after Dismiss, never in safe mode (its banner already says so), and never from a clean stop.
 */
export function recoveryNotice(r: Recovery | undefined, inSafeMode: boolean): RecoveryNotice {
  if (!r || inSafeMode) return { show: false, safeOffered: false, items: 0 };
  const items = r.answers.length + r.drafts.length + r.runs.length;
  const safeOffered = r.safe_mode.offered && !r.dismissed;
  const listed = r.unclean && !r.dismissed && items > 0;
  return { show: safeOffered || listed || r.disk_full, safeOffered, items };
}

/**
 * Core started in safe mode (after "Start in safe mode"): this window follows, once, by opening as safe mode
 * does (?safe=1), so its look, extensions and custom CSS are off as well. Never loops: once the window is in
 * safe mode it stays where it is.
 */
export function useFollowCoreSafeMode(r: Recovery | undefined, inSafeMode: boolean): void {
  useEffect(() => {
    if (r?.safe_mode.active && !inSafeMode) location.replace('/?safe=1');
  }, [r?.safe_mode.active, inSafeMode]);
}

/** "4:12 pm" today; "Tue 4:10 pm" within the week; "4 Nov, 4:10 pm" otherwise. 12-hour, always. */
export function whenLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
  const days = Math.floor((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return time;
  if (days < 7) return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

const failed = (e: unknown, what: string) =>
  notify({
    level: 'error',
    title: e instanceof ApiCallError ? e.body.error.title : `${what} did not work`,
    body: e instanceof ApiCallError ? e.body.error.hint : 'Check that NVX Ancile is running, then try again.',
  });

export async function dismissRecovery(): Promise<void> {
  try {
    await api.post('/system/recovery/dismiss', {});
    await queryClient.invalidateQueries({ queryKey: RECOVERY_KEY });
  } catch (e) {
    failed(e, 'Dismissing');
  }
}

/** Safe mode on or off. A managed app starts again; the Cockpit then opens in (or out of) safe mode. */
export async function setSafeMode(on: boolean): Promise<boolean> {
  try {
    const r = await api.post<{ safe_mode: boolean; restarting: boolean }>('/system/safe-mode', { on });
    if (!r.restarting)
      notify({
        level: 'info',
        title: on ? 'Safe mode is on' : 'Safe mode is off',
        body: 'Restart NVX Ancile for it to take effect.',
      });
    return true;
  } catch (e) {
    failed(e, on ? 'Starting safe mode' : 'Starting normally');
    return false;
  }
}

/** The state of the last test restore, polled while a test runs. */
export function useRestoreTest() {
  return useQuery({
    queryKey: RESTORE_TEST_KEY,
    queryFn: () => api.get<RestoreTestStatus>('/system/backup-test'),
    refetchInterval: (q) => (q.state.data?.running ? 2_000 : false),
    staleTime: 30_000,
  });
}

export async function testRestoreNow(): Promise<void> {
  try {
    await api.post('/system/backup-test', {});
    await queryClient.invalidateQueries({ queryKey: RESTORE_TEST_KEY });
  } catch (e) {
    failed(e, 'The test');
  }
}

export async function cancelRestoreTest(): Promise<void> {
  try {
    await api.post('/system/backup-test/cancel', {});
    await queryClient.invalidateQueries({ queryKey: RESTORE_TEST_KEY });
  } catch (e) {
    failed(e, 'Cancelling');
  }
}

/** One sentence for Settings: when the last test ran and how it went. */
export function testedLine(s: RestoreTestStatus, now: Date = new Date()): string {
  if (s.running) return 'Testing the latest backup now.';
  if (s.paused) return `${s.paused} It runs when there is room.`;
  if (!s.newest_backup) return 'There is no backup to test yet. NVX Ancile takes one each week.';
  if (!s.last) return 'The latest backup has not been test-restored yet. It is tested within a week.';
  const when = whenLabel(s.last.at, now);
  return s.last.state === 'passed'
    ? `Last tested restore: ${when}, passed.`
    : `Last tested restore: ${when}, failed. ${s.last.failure?.hint ?? ''}`.trim();
}
