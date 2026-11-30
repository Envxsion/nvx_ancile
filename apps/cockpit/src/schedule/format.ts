/**
 * ------------------------------------------------------------------
 *  Title    |  Schedule times in words
 *  Ref      |  packages/contracts/src/schedule.ts · SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say when something runs in the person's own clock
 *           |  format (12-hour or 24-hour, as their computer is set),
 *           |  in the zone the schedule is read in, and say so when
 *           |  that is not the zone this computer is in.
 *  How      |  Pure functions over Intl. The locale is passed in so
 *           |  tests and the gallery read the same on every machine.
 * ------------------------------------------------------------------
 */

import { type Clock, localZone, zoneLabel } from '@nvx/contracts';

/** The clock this computer uses: a 12-hour clock gives "9:00 am", a 24-hour one "09:00". */
export function clockOf(locale?: string): Clock {
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 ? '12h' : '24h';
  } catch {
    return '24h';
  }
}

/** "Mon 9 Nov, 9:00 am" in `zone`; "Today" and "Tomorrow" are left to the caller, which knows its list. */
export function whenWords(d: Date, zone: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: clockOf(locale) === '24h' ? '2-digit' : 'numeric',
    minute: '2-digit',
    timeZone: zone,
  }).format(d);
}

/** Just the time of day in `zone`: "9:00 am" or "09:00". */
export function timeOnly(d: Date, zone: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: clockOf(locale) === '24h' ? '2-digit' : 'numeric',
    minute: '2-digit',
    timeZone: zone,
  }).format(d);
}

/** "Australia/Melbourne" as a name to read: "Melbourne". */
export function placeName(zone: string): string {
  return (zone.split('/').pop() ?? zone).replace(/_/g, ' ');
}

export interface ZoneNote {
  /** True when the schedule's zone is not this computer's. */
  differs: boolean;
  /** The zone this computer is in. */
  here: string;
  /** "Read in Melbourne time (UTC+11)." */
  line: string;
  /** Said only when the zones differ: where this computer is, so both are on the screen. */
  other: string | null;
}

/** What to say about the zone a schedule is read in, beside the zone this computer is in (SD1: both shown). */
export function zoneNote(zone: string, at: Date, here: string = localZone()): ZoneNote {
  const differs = here !== zone;
  return {
    differs,
    here,
    line: `Read in ${zoneLabel(zone, at)}.`,
    other: differs ? `This computer is in ${zoneLabel(here, at)}.` : null,
  };
}
