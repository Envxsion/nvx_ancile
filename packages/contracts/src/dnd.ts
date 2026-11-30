/**
 * ------------------------------------------------------------------
 *  Title    |  Do not disturb
 *  Ref      |  NT2 (the Free part) · ST1a's row notifications.dnd
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the value of notifications.dnd can be, and the
 *           |  one answer to "is it on right now?" that the Cockpit
 *           |  (toasts, sound, browser notices) and Core (desktop
 *           |  notices) both ask. While it is on, everything but an
 *           |  approval is quiet: it still reaches the notification
 *           |  centre, and nothing pops up or sounds.
 *  How      |  `false` and `true` stay valid, so a saved setting from
 *           |  before this still reads (true means until you turn it
 *           |  off). The long form says the same and adds two more
 *           |  ways to stop: `until` (a moment, for "for 1 hour" and
 *           |  "until tomorrow") and `schedule` (hours of the day, on
 *           |  every day, that may cross midnight). The three can
 *           |  all be set; it is on while any of them says so.
 *  Note     |  Times are the computer's own clock, for the Cockpit
 *           |  and for Core alike (one person, one machine). Nothing
 *           |  here ticks: it is read when a notice arrives and when
 *           |  the centre draws.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** 24-hour clock time, "22:00". */
export const DndTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const DndSchedule = z.object({ from: DndTime, to: DndTime });
export type DndSchedule = z.infer<typeof DndSchedule>;

/** The long form is always written whole, so a value reads back exactly as it was set. */
export const DndTimed = z.object({
  /** On until you turn it off. */
  on: z.boolean(),
  /** On until this moment (ISO, with its offset). */
  until: z.string().datetime({ offset: true }).nullable(),
  /** On between these times, every day. */
  schedule: DndSchedule.nullable(),
  /** The schedule is set aside until this moment (Turn off, pressed while the schedule was keeping it on). */
  skip: z.string().datetime({ offset: true }).nullable(),
});
export type DndTimed = z.infer<typeof DndTimed>;

export const Dnd = z.union([z.boolean(), DndTimed]);
export type Dnd = z.infer<typeof Dnd>;

export const DND_OFF: DndTimed = { on: false, until: null, schedule: null, skip: null };

/** The long form of any value. */
export function dndOf(dnd: Dnd | undefined | null): DndTimed {
  if (dnd === true) return { ...DND_OFF, on: true };
  if (!dnd) return { ...DND_OFF };
  return { on: dnd.on, until: dnd.until, schedule: dnd.schedule, skip: dnd.skip };
}

const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Whether `at` falls inside the hours of a schedule. From equal to To is never on (an empty window). */
export function inSchedule(s: DndSchedule, at: Date): boolean {
  const now = at.getHours() * 60 + at.getMinutes();
  const from = minutes(s.from);
  const to = minutes(s.to);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** The next moment the schedule's window ends, when `at` is inside it. */
function scheduleEnd(s: DndSchedule, at: Date): Date {
  const end = new Date(at);
  end.setHours(Number(s.to.slice(0, 2)), Number(s.to.slice(3, 5)), 0, 0);
  if (end.getTime() <= at.getTime()) end.setDate(end.getDate() + 1);
  return end;
}

export type DndWhy = 'manual' | 'timer' | 'schedule';

export interface DndState {
  active: boolean;
  /** What is keeping it on, the one that lasts longest first. */
  why: DndWhy | null;
  /** When it stops by itself, if it does (a manual "until I turn it off" has none). */
  ends: Date | null;
}

/** Is it on at `now`, and until when. */
export function dndState(dnd: Dnd | undefined | null, now: Date = new Date()): DndState {
  const d = dndOf(dnd);
  if (d.on) return { active: true, why: 'manual', ends: null };
  const until = d.until ? new Date(d.until) : null;
  const timer = until && !Number.isNaN(until.getTime()) && until.getTime() > now.getTime() ? until : null;
  const skipped = d.skip ? new Date(d.skip).getTime() > now.getTime() : false;
  const sched = d.schedule && !skipped && inSchedule(d.schedule, now) ? scheduleEnd(d.schedule, now) : null;
  if (timer && sched)
    return timer > sched
      ? { active: true, why: 'timer', ends: timer }
      : { active: true, why: 'schedule', ends: sched };
  if (timer) return { active: true, why: 'timer', ends: timer };
  if (sched) return { active: true, why: 'schedule', ends: sched };
  return { active: false, why: null, ends: null };
}

export const dndActive = (dnd: Dnd | undefined | null, now: Date = new Date()): boolean =>
  dndState(dnd, now).active;

/** On for this many hours from now. The schedule and the manual switch are kept as they are. */
export function dndForHours(dnd: Dnd | undefined | null, hours: number, now: Date = new Date()): DndTimed {
  return { ...dndOf(dnd), on: false, until: new Date(now.getTime() + hours * 3_600_000).toISOString() };
}

/** The hour "until tomorrow" means: the next 8:00 on the clock, or the one after when that is under an hour away. */
export const TOMORROW_HOUR = 8;

export function nextMorning(now: Date = new Date()): Date {
  const at = new Date(now);
  at.setHours(TOMORROW_HOUR, 0, 0, 0);
  if (at.getTime() - now.getTime() < 3_600_000) at.setDate(at.getDate() + 1);
  return at;
}

export function dndUntilTomorrow(dnd: Dnd | undefined | null, now: Date = new Date()): DndTimed {
  return { ...dndOf(dnd), on: false, until: nextMorning(now).toISOString() };
}

/**
 * Turn it off now: the manual switch and any timer. The schedule is a standing choice and stays; if it is
 * what is keeping Do not disturb on at this moment, it is set aside until its hours end.
 */
export function dndStop(dnd: Dnd | undefined | null, now: Date = new Date()): DndTimed {
  const d = dndOf(dnd);
  const off = { ...d, on: false, until: null };
  const sched = d.schedule && inSchedule(d.schedule, now) ? scheduleEnd(d.schedule, now) : null;
  return { ...off, skip: sched ? sched.toISOString() : d.skip };
}
