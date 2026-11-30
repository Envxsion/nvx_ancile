/**
 * ------------------------------------------------------------------
 *  Title    |  What the choice comes to
 *  Ref      |  ST1 §13 (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few pure functions between the preferences (the
 *           |  world, the schedule, the themes, the length, the place)
 *           |  and what the page does: the plan the first paint reads,
 *           |  the day the light follows, and the words for a time in
 *           |  the person's own clock format.
 *  How      |  Small on purpose: this file is in the first download.
 *           |  Nothing here reads the page or a store.
 * ------------------------------------------------------------------
 */

import type { ThemeChoice, WorldPlan } from '@nvx/aperture';
import type { AppearancePrefs } from '@nvx/contracts/prefs';
import type { Mode } from './phases';

/** Minutes after local midnight. */
export const minuteOfDay = (d: Date = new Date()): number => d.getHours() * 60 + d.getMinutes();

export const dateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Which sun a plan was worked out for: the person's place, or the time zone's own city. */
export const placeKey = (a: Pick<AppearancePrefs, 'place'>): string =>
  a.place ? `${a.place.lat},${a.place.lon}` : 'zone';

/** The old one-word choice, as a view of the new rows (the desktop window's first paint, telemetry, the title bar). */
export function themeWord(a: Pick<AppearancePrefs, 'world'>): ThemeChoice {
  if (a.world === 'day') return 'light';
  if (a.world === 'night') return 'dark';
  return 'system';
}

/** What the light cycle is told: the mode, what the schedule follows, the day in hours, the window length, the two themes. */
export interface EngineConfig {
  mode: Mode;
  by: 'system' | 'times' | 'sun';
  /** The light's day, in hours: from sunrise-ish to sunset-ish. */
  s: number;
  e: number;
  /** Transition length in minutes. */
  tr: number;
  dayLook: string;
  nightLook: string;
}

/** The sun's day, in minutes after local midnight. */
export interface DayWindow {
  from: number;
  to: number;
}

/**
 * What the choice comes to: the mode, the two themes, and the day's window. For set times that is the times;
 * for the sun, and for the light of one theme or of the system, it is sunrise and sunset when they are known.
 */
export function worldPlan(a: AppearancePrefs, sun: DayWindow | null): WorldPlan {
  const useSun = a.schedule.by !== 'times' && sun;
  return {
    v: 1,
    mode: a.world === 'schedule' ? 'two' : a.world,
    by: a.schedule.by,
    from: useSun ? sun.from : a.schedule.from,
    to: useSun ? sun.to : a.schedule.to,
    day: a.themes.day,
    night: a.themes.night,
  };
}

const wrap24 = (t: number) => ((t % 24) + 24) % 24;

/** Day must be at least 4 hours and at most 20, so the phases keep their order. */
export function clampDay(s: number, e: number): { s: number; e: number } {
  const from = wrap24(s);
  let d = wrap24(e - from);
  if (d < 4) d = 4;
  if (d > 20) d = 20;
  return { s: from, e: wrap24(from + d) };
}

/** The light cycle's own settings for a plan: the day in hours, and the length of the window. */
export function engineConfig(plan: WorldPlan, transition: number): EngineConfig {
  const { s, e } = clampDay(plan.from / 60, plan.to / 60);
  return {
    mode: plan.mode,
    by: plan.by,
    s,
    e,
    tr: transition,
    dayLook: plan.day,
    nightLook: plan.night,
  };
}

/** A time of day in the person's own clock format: "7:00 am" on a 12-hour clock, "07:00" on a 24-hour one. */
export function clockWords(minutes: number, locale?: string): string {
  const d = new Date(2000, 0, 1, Math.floor(minutes / 60) % 24, minutes % 60);
  const twelve = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12;
  return d.toLocaleTimeString(locale, { hour: twelve ? 'numeric' : '2-digit', minute: '2-digit' });
}

/** "Day from 7:00 am to 6:30 pm", or what the schedule follows. */
export function scheduleWords(s: AppearancePrefs['schedule'], locale?: string): string {
  if (s.by === 'sun') return 'Follow the sun';
  if (s.by === 'system') return 'Follow the system';
  return `Day from ${clockWords(s.from, locale)} to ${clockWords(s.to, locale)}`;
}
