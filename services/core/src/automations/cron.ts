/**
 * ------------------------------------------------------------------
 *  Title    |  Cron
 *  Ref      |  config/automations.yaml · packages/contracts/src/schedule.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The five-field schedules the automations use, read in
 *           |  the server's local time: when is the next run, how to
 *           |  say the schedule in words, and whether a schedule set
 *           |  from Admin can be used at all.
 *  How      |  The rule itself is the contracts' time rule (SD1), so
 *           |  automations, stale checks, backups and node schedules
 *           |  read a schedule the same way, through daylight saving
 *           |  changes too. This file keeps Core's names for it and
 *           |  reads the server's zone.
 * ------------------------------------------------------------------
 */

import {
  describeCron,
  localZone,
  MIN_INTERVAL_MINUTES,
  nextRun as nextRunIn,
  type ParsedSchedule,
  parseSchedule,
  scheduleProblem as scheduleProblemIn,
} from '@nvx/contracts';

export type Cron = ParsedSchedule;
export { MIN_INTERVAL_MINUTES };

export const parseCron = parseSchedule;

/** The first minute strictly after `after` that the schedule allows (null if none within ~4 years). */
export function nextRun(c: Cron, after: Date, tz: string = localZone()): Date | null {
  return nextRunIn(c, tz, after);
}

/**
 * Why a schedule cannot be used, in a sentence, or null when it is fine:
 * it must parse, run at least once in the next four years, and not run
 * more often than every MIN_INTERVAL_MINUTES.
 */
export function scheduleProblem(source: string, now = new Date(), tz: string = localZone()): string | null {
  return scheduleProblemIn(source, { now, tz });
}

/** A schedule in plain words, for the common shapes; the cron text otherwise. */
export const cronWords = (source: string): string => describeCron(source);
