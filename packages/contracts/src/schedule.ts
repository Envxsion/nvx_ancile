/**
 * ------------------------------------------------------------------
 *  Title    |  The time rule
 *  Ref      |  ROADMAP SD1 · services/core/src/automations/cron.ts
 *           |  · services/controller/src/rules/schedule.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One rule for "when does this run", used by automations,
 *           |  stale checks, backups and node schedules: a five-field
 *           |  schedule read in a named time zone, the next runs it
 *           |  gives, how it reads in words, and plain-words input
 *           |  ("weekdays at 9", "every 2 hours", "first Monday of the
 *           |  month") turned into the schedule by rules, not a model.
 *  How      |  Fields are *, a, a-b, a-b/n, *\/n and lists. The weekday
 *           |  field also takes a#n (the nth such weekday, a#L the last).
 *           |  When both day-of-month and weekday are restricted, either
 *           |  may match (classic cron). nextRun() walks the real clock
 *           |  and reads each minute in the zone with Intl, jumping whole
 *           |  hours and days that cannot match.
 *  Note     |  Daylight saving: a fixed time of day ("30 2 * * *") runs
 *           |  once. In the hour that repeats it runs the first time; in
 *           |  the hour that is skipped it runs when the clock jumps.
 *           |  Schedules that repeat (every 15 minutes, every 2 hours)
 *           |  follow the real clock and are never doubled or dropped.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- Reading a schedule --------------------------------------------------------- */

export interface ParsedSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  /** Weekdays, 0 = Sunday. */
  weekdays: Set<number>;
  /** a#n terms of the weekday field: the nth such weekday of the month (n 1..5, or 'L' for the last). */
  nth: { dow: number; n: number | 'L' }[];
  dayRestricted: boolean;
  weekdayRestricted: boolean;
  /** The hour field is a list or a range, not * or a step: a fixed time of day, run once through a clock change. */
  fixedHours: boolean;
  source: string;
}

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];
const NAMES = ['minute', 'hour', 'day of month', 'month', 'weekday'];

function field(text: string, i: number): { values: Set<number>; nth: ParsedSchedule['nth'] } {
  const [lo, hi] = RANGES[i] as [number, number];
  const name = NAMES[i] as string;
  const values = new Set<number>();
  const nth: ParsedSchedule['nth'] = [];
  for (const part of text.split(',')) {
    if (i === 4) {
      const m = /^([0-7])#([1-5]|[Ll])$/.exec(part);
      if (m) {
        nth.push({ dow: Number(m[1]) % 7, n: m[2]?.toUpperCase() === 'L' ? 'L' : Number(m[2]) });
        continue;
      }
    }
    const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`"${part}" is not a valid ${name} in a cron schedule`);
    const step = m[3] ? Number(m[3]) : 1;
    const start = m[1] === '*' ? lo : Number(m[1]);
    const end = m[1] === '*' ? hi : m[2] ? Number(m[2]) : m[3] ? hi : start;
    if (step < 1 || start < lo || end > hi || start > end)
      throw new Error(`"${part}" is out of range for ${name} (${lo}-${hi})`);
    for (let v = start; v <= end; v += step) values.add(i === 4 && v === 7 ? 0 : v);
  }
  return { values, nth };
}

/** Read a five-field schedule. Throws an Error that says what is wrong. */
export function parseSchedule(source: string): ParsedSchedule {
  const parts = source.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`A cron schedule has five fields; "${source}" has ${parts.length}`);
  type F = ReturnType<typeof field>;
  const [mi, h, d, mo, w] = parts.map((x, i) => field(x, i)) as [F, F, F, F, F];
  return {
    minutes: mi.values,
    hours: h.values,
    days: d.values,
    months: mo.values,
    weekdays: w.values,
    nth: w.nth,
    dayRestricted: parts[2] !== '*',
    weekdayRestricted: parts[4] !== '*',
    fixedHours: !/[*/]/.test(parts[1] as string),
    source,
  };
}

/* ---- Time zones ------------------------------------------------------------------- */

/** The zone this computer is set to. */
export function localZone(): string {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  dow: number;
  /** The wall clock as if it were UTC, in ms: differences of it are wall-clock time. */
  wall: number;
}

/** What the clock on the wall of `tz` reads at this instant. Throws RangeError for an unknown zone. */
export function wallAt(ms: number, tz: string): Wall {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    formatters.set(tz, f);
  }
  const p = f.formatToParts(ms);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  const y = Number(get('year'));
  const mo = Number(get('month'));
  const d = Number(get('day'));
  const h = Number(get('hour')) % 24;
  const mi = Number(get('minute'));
  return { y, mo, d, h, mi, dow: WEEKDAY[get('weekday')] ?? 0, wall: Date.UTC(y, mo - 1, d, h, mi) };
}

/** How far the zone is from UTC at this instant, in minutes. */
export function offsetMinutes(ms: number, tz: string): number {
  return Math.round((wallAt(ms, tz).wall - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/** "UTC+11", "UTC-3:30". */
export function offsetLabel(ms: number, tz: string): string {
  const o = offsetMinutes(ms, tz);
  const a = Math.abs(o);
  return `UTC${o < 0 ? '-' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
}

/** "Australia/Melbourne (UTC+11)". */
export function zoneLabel(tz: string, at: Date = new Date()): string {
  return `${tz.replace(/_/g, ' ')} (${offsetLabel(at.getTime(), tz)})`;
}

/* ---- The next run ------------------------------------------------------------------ */

const MIN = 60_000;

export interface RunOptions {
  /** Only on these weekdays (0 = Sunday), on top of the schedule (the node schedules' day list). */
  weekdays?: readonly number[] | undefined;
}

function daysIn(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function dayMatches(s: ParsedSchedule, w: Pick<Wall, 'y' | 'mo' | 'd' | 'dow'>): boolean {
  const dom = s.days.has(w.d);
  const nth = s.nth.some(
    (t) => t.dow === w.dow && (t.n === 'L' ? w.d + 7 > daysIn(w.y, w.mo) : Math.ceil(w.d / 7) === t.n),
  );
  const dow = s.weekdays.has(w.dow) || nth;
  if (s.dayRestricted && s.weekdayRestricted) return dom || dow;
  if (s.dayRestricted) return dom;
  if (s.weekdayRestricted) return dow;
  return true;
}

function fieldsMatch(s: ParsedSchedule, w: Wall, only?: ReadonlySet<number>): boolean {
  return (
    s.months.has(w.mo) &&
    dayMatches(s, w) &&
    (!only || only.has(w.dow)) &&
    s.hours.has(w.h) &&
    s.minutes.has(w.mi)
  );
}

/**
 * The first minute strictly after `after` that the schedule allows in `tz`, or null (none within
 * about four years). A fixed time of day runs once through a clock change; see the file note.
 */
export function nextRun(
  schedule: string | ParsedSchedule,
  tz: string,
  after: Date,
  opts: RunOptions = {},
): Date | null {
  const s = typeof schedule === 'string' ? parseSchedule(schedule) : schedule;
  const only = opts.weekdays ? new Set(opts.weekdays.map((d) => d % 7)) : undefined;
  let t = Math.floor(after.getTime() / MIN) * MIN + MIN;
  const limit = after.getTime() + 4 * 366 * 86_400_000;
  while (t <= limit) {
    const w = wallAt(t, tz);
    if (s.fixedHours) {
      // The clock just jumped forward: a fixed time inside the skipped stretch runs now, once.
      const before = wallAt(t - MIN, tz);
      if (w.wall - before.wall > MIN) {
        for (let k = before.wall + MIN; k < w.wall; k += MIN) {
          const d = new Date(k);
          const skipped: Wall = {
            y: d.getUTCFullYear(),
            mo: d.getUTCMonth() + 1,
            d: d.getUTCDate(),
            h: d.getUTCHours(),
            mi: d.getUTCMinutes(),
            dow: d.getUTCDay(),
            wall: k,
          };
          if (fieldsMatch(s, skipped, only)) return new Date(t);
        }
      }
    }
    const sinceMidnight = w.h * 60 + w.mi;
    if (!s.months.has(w.mo) || !dayMatches(s, w) || (only && !only.has(w.dow))) {
      t += Math.max(1, 24 * 60 - sinceMidnight) * MIN;
      continue;
    }
    if (!s.hours.has(w.h)) {
      t += (60 - w.mi) * MIN;
      continue;
    }
    if (!s.minutes.has(w.mi)) {
      t += MIN;
      continue;
    }
    // The hour that repeats: a fixed time already ran in the first pass.
    if (s.fixedHours && w.wall - wallAt(t - 60 * MIN, tz).wall < 60 * MIN) {
      t += MIN;
      continue;
    }
    return new Date(t);
  }
  return null;
}

/** The next `n` runs after `after`. */
export function nextRuns(
  schedule: string | ParsedSchedule,
  tz: string,
  after: Date,
  n: number,
  opts: RunOptions = {},
): Date[] {
  const s = typeof schedule === 'string' ? parseSchedule(schedule) : schedule;
  const out: Date[] = [];
  let at = after;
  while (out.length < n) {
    const next = nextRun(s, tz, at, opts);
    if (!next) break;
    out.push(next);
    at = next;
  }
  return out;
}

/** Every run in (since, until], at most `limit` of them. */
export function runsBetween(
  schedule: string | ParsedSchedule,
  tz: string,
  since: Date,
  until: Date,
  opts: RunOptions & { limit?: number } = {},
): Date[] {
  const s = typeof schedule === 'string' ? parseSchedule(schedule) : schedule;
  const out: Date[] = [];
  let at = since;
  const limit = opts.limit ?? 2_000;
  while (out.length < limit) {
    const next = nextRun(s, tz, at, opts);
    if (!next || next.getTime() > until.getTime()) break;
    out.push(next);
    at = next;
  }
  return out;
}

/** The shortest gap allowed between two runs of a schedule set by a person. */
export const MIN_INTERVAL_MINUTES = 5;

/**
 * Why a schedule cannot be used, in a sentence, or null: it must read, come round within four years,
 * and not run more often than every MIN_INTERVAL_MINUTES.
 */
export function scheduleProblem(
  source: string,
  opts: { tz?: string; now?: Date; minGapMinutes?: number } = {},
): string | null {
  const tz = opts.tz ?? localZone();
  const gap = opts.minGapMinutes ?? MIN_INTERVAL_MINUTES;
  let s: ParsedSchedule;
  try {
    s = parseSchedule(source);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  const first = nextRun(s, tz, opts.now ?? new Date());
  if (!first) return `"${source}" never comes round (check the day and month)`;
  let prev = first;
  for (let i = 0; i < 300; i++) {
    const next = nextRun(s, tz, prev);
    if (!next || next.getTime() - first.getTime() > 86_400_000 * 8) break;
    if (next.getTime() - prev.getTime() < gap * MIN)
      return `"${source}" runs more often than every ${gap} minutes`;
    prev = next;
  }
  return null;
}

/* ---- In words ------------------------------------------------------------------------ */

export type Clock = '12h' | '24h';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (n: number) => String(n).padStart(2, '0');

/** "09:00" on a 24-hour clock, "9:00 am" on a 12-hour one. */
export function timeWords(h: number, m: number, clock: Clock = '24h'): string {
  if (clock === '24h') return `${two(h)}:${two(m)}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${two(m)} ${h < 12 ? 'am' : 'pm'}`;
}

function dayList(w: string): string | null {
  if (w === '1-5') return 'weekday';
  if (w === '0,6' || w === '6,0') return 'Saturday and Sunday';
  if (!/^[0-7](,[0-7])*$/.test(w)) return null;
  const days = [...new Set(w.split(',').map((d) => Number(d) % 7))].sort(
    (a, b) => ((a + 6) % 7) - ((b + 6) % 7),
  );
  const names = days.map((d) => DAY_NAMES[d] as string);
  return names.length === 1 ? (names[0] as string) : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

const ORDINAL_WORD = ['', 'first', 'second', 'third', 'fourth', 'fifth'];

function ordinal(n: number): string {
  const v = n % 100;
  const suffix =
    v >= 11 && v <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th';
  return `${n}${suffix}`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function andList(items: string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** A schedule in plain words for the common shapes; the schedule text otherwise. */
export function describeCron(source: string, opts: { clock?: Clock } = {}): string {
  const clock = opts.clock ?? '24h';
  const parts = source.trim().split(/\s+/);
  if (parts.length !== 5) return source;
  const [mi, h, d, mo, w] = parts as [string, string, string, string, string];
  const every = /^\*\/(\d+)$/;
  const num = /^\d+$/;
  const hours = h.split(',');
  const times =
    num.test(mi) && hours.every((x) => num.test(x))
      ? andList(hours.map((x) => timeWords(Number(x), Number(mi), clock)))
      : null;
  if (d === '*' && mo === '*' && w === '*') {
    if (h === '*' && every.test(mi)) return `Every ${every.exec(mi)?.[1]} minutes`;
    if (h === '*' && num.test(mi)) return mi === '0' ? 'Every hour' : `Every hour at :${two(Number(mi))}`;
    if (every.test(h) && num.test(mi)) {
      const n = every.exec(h)?.[1];
      return `Every ${n} hours${mi === '0' ? '' : ` at :${two(Number(mi))}`}`;
    }
    if (times) return `Every day at ${times}`;
  }
  if (d === '*' && mo === '*' && times) {
    const nth = /^([0-7])#([1-5]|[Ll])$/.exec(w);
    if (nth) {
      const which = nth[2]?.toUpperCase() === 'L' ? 'last' : ORDINAL_WORD[Number(nth[2])];
      return `On the ${which} ${DAY_NAMES[Number(nth[1]) % 7]} of every month at ${times}`;
    }
    const days = dayList(w);
    if (days) return `Every ${days} at ${times}`;
  }
  if (w === '*' && times && /^\d+(,\d+)*$/.test(d)) {
    const ds = andList(d.split(',').map((x) => ordinal(Number(x))));
    if (mo === '*') return `On the ${ds} of every month at ${times}`;
    if (num.test(mo) && Number(mo) >= 1 && Number(mo) <= 12)
      return `On the ${ds} of ${MONTH_NAMES[Number(mo) - 1]} at ${times}`;
  }
  return source;
}

/* ---- Plain words in ------------------------------------------------------------------- */

export type PhraseResult = { ok: true; cron: string } | { ok: false; hint: string };

const EXAMPLES = 'Try "weekdays at 9", "every 2 hours" or "first Monday of the month at 9".';
const DAY_WORDS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};
const MONTH_WORDS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
const NTH_WORDS: Record<string, number | 'L'> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  last: 'L',
};

const no = (hint: string): PhraseResult => ({ ok: false, hint });

/** One time of day: "9", "9am", "9:30", "5:45 pm", "17:45", "noon", "midnight". */
function oneTime(text: string): { h: number; m: number } | string {
  const t = text.trim();
  if (t === 'noon' || t === 'midday') return { h: 12, m: 0 };
  if (t === 'midnight') return { h: 0, m: 0 };
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(t);
  if (!m) return `"${t}" is not a time of day. Write it like 9, 9:30, 5pm or 17:45.`;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59) return `"${t}" is not a time of day: minutes go up to 59.`;
  if (m[3]) {
    if (h < 1 || h > 12) return `"${t}" is not a time of day: with am or pm the hour is 1 to 12.`;
    h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
  } else if (h > 23) return `"${t}" is not a time of day: hours go up to 23.`;
  return { h, m: min };
}

/** A list of times ("9 and 17:00", "8:30, 12:30"): the same minute each, the hours differ. */
function timeList(text: string): { hours: number[]; minute: number } | string {
  const items = text
    .split(/\s*(?:,|&|\band\b)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!items.length) return 'Add a time, for example "at 9".';
  const read = items.map(oneTime);
  for (const r of read) if (typeof r === 'string') return r;
  const ok = read as { h: number; m: number }[];
  const minute = (ok[0] as { m: number }).m;
  if (ok.some((r) => r.m !== minute))
    return 'Times in one schedule need the same minutes, such as "9:00 and 17:00". Make two schedules for the others.';
  return { hours: [...new Set(ok.map((r) => r.h))].sort((a, b) => a - b), minute };
}

function dayNames(text: string): number[] | null {
  const word = (w: string) => DAY_WORDS[w] ?? DAY_WORDS[w.replace(/s$/, '')];
  const range = /^([a-z]+)\s*(?:to|through|thru|-)\s*([a-z]+)$/.exec(text);
  if (range) {
    const a = word(range[1] as string);
    const b = word(range[2] as string);
    if (a === undefined || b === undefined) return null;
    const out: number[] = [];
    for (let d = a; ; d = (d + 1) % 7) {
      out.push(d);
      if (d === b || out.length > 7) break;
    }
    return out;
  }
  const items = text.split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean);
  if (!items.length) return null;
  const out: number[] = [];
  for (const it of items) {
    const v = word(it.trim());
    if (v === undefined) return null;
    out.push(v);
  }
  return out;
}

const dowField = (days: number[]) => {
  const s = [...new Set(days)].sort((a, b) => a - b);
  return s.length === 7 ? '*' : s.join(',');
};

/**
 * Turn plain words into a five-field schedule, by rules. A phrase it cannot read comes back with a
 * hint that says what to write instead. A schedule typed as five fields passes through unchanged.
 */
export function parsePhrase(input: string): PhraseResult {
  let text = input
    .toLowerCase()
    .replace(/[.!]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return no(`Say when it runs. ${EXAMPLES}`);
  if (/^[\d*/,\-#lL]+( [\d*/,\-#lL]+){4}$/.test(text))
    return { ok: true, cron: input.trim().replace(/\s+/g, ' ') };

  text = text
    .replace(/\bo'clock\b/g, '')
    .replace(/\bmins?\b/g, 'minutes')
    .replace(/\bhrs?\b/g, 'hours')
    .replace(/\bevery\s+day\b/g, 'daily')
    .replace(/\beveryday\b/g, 'daily')
    .replace(/\beach\b/g, 'every')
    .replace(/\s+/g, ' ')
    .trim();

  if (/\bseconds\b|\bevery (?:\d+ )?second\b(?! (?:mon|tue|wed|thu|fri|sat|sun))/.test(text))
    return no('Schedules run at most every 5 minutes. Try "every 5 minutes".');
  if (/\b(twice|three times|thrice|\d+ times) (a|per|each) /.test(text))
    return no('Say the times instead, for example "daily at 9 and 17".');
  if (/\b(fortnight|every other|biweekly|bi-weekly|every \d+ weeks?|every week\b(?! ?(on|at)))/.test(text))
    return no('Weekly gaps are not supported. Try "first Monday of the month at 9" or "every Monday at 9".');
  if (/\b(weekly)$/.test(text)) return no('Say the day and time, for example "every Monday at 9".');
  if (/\b(sometimes|whenever|randomly|occasionally|soon|now|once)\b/.test(text))
    return no(`That has no set time. ${EXAMPLES}`);

  // "every N minutes", "every 2 hours", "hourly [at :15]", "every minute".
  let m = /^every (\d+) minutes?$/.exec(text);
  if (m) {
    const n = Number(m[1]);
    if (n < MIN_INTERVAL_MINUTES) return no(`Leave at least ${MIN_INTERVAL_MINUTES} minutes between runs.`);
    if (n > 59) return no('Minutes go up to 59. For longer gaps say hours, for example "every 2 hours".');
    return { ok: true, cron: `*/${n} * * * *` };
  }
  if (/^every minute$/.test(text)) return no(`Leave at least ${MIN_INTERVAL_MINUTES} minutes between runs.`);
  m =
    /^(?:every (?:(\d+) )?hours?|hourly)(?: (?:at|on the) (?::(\d{2})|(\d{1,2}) past(?: the hour)?|(\d{1,2}) minutes? past))?$/.exec(
      text,
    );
  if (m) {
    const n = m[1] ? Number(m[1]) : 1;
    const minute = Number(m[2] ?? m[3] ?? m[4] ?? 0);
    if (n < 1) return no('Pick one hour or more between runs.');
    if (n > 23)
      return no('Hours between runs go up to 23. For a day or more say "daily at 9" or "weekdays at 9".');
    if (minute > 59) return no('Minutes go up to 59.');
    return { ok: true, cron: n === 1 ? `${minute} * * * *` : `${minute} */${n} * * *` };
  }

  // Everything else needs a time of day: split it from the end.
  let body = text;
  let timeText = '';
  const at = / at (.+)$/.exec(body) ?? /^at (.+)$/.exec(body);
  if (at) {
    timeText = at[1] as string;
    body = body.slice(0, at.index).trim();
  } else {
    const tail = / (\d{1,2}(?::\d{2})? ?(?:am|pm)|\d{1,2}:\d{2}|noon|midnight)$/.exec(body);
    if (tail) {
      timeText = tail[1] as string;
      body = body.slice(0, tail.index).trim();
    }
  }
  body = body.replace(/^(every|on|the)\s+/, '').replace(/^(the)\s+/, '');

  const needTime = () => no('Add a time, for example "at 9" or "at 5:30pm".');
  const withTime = (build: (hours: string, minute: number) => string): PhraseResult => {
    if (!timeText) return needTime();
    const t = timeList(timeText);
    if (typeof t === 'string') return no(t);
    return { ok: true, cron: build(t.hours.join(','), t.minute) };
  };

  if (body === '' && timeText) return withTime((h, mi) => `${mi} ${h} * * *`);
  if (body === 'daily') return withTime((h, mi) => `${mi} ${h} * * *`);
  if (
    /^(weekdays?|workdays?|work days?|business days?|monday (to|through|thru) friday|mon-fri|mon to fri)$/.test(
      body,
    )
  )
    return withTime((h, mi) => `${mi} ${h} * * 1-5`);
  if (/^(weekends?)$/.test(body)) return withTime((h, mi) => `${mi} ${h} * * 0,6`);

  if (/^last day( of (the|every) month)?$/.test(body))
    return no('"Last day" is not supported, because months end on different days. Pick a day from 1 to 28.');

  // "first monday of the month", "last friday of every month".
  m =
    /^(first|second|third|fourth|fifth|last|1st|2nd|3rd|4th|5th) ([a-z]+?)s?(?: of (?:the|every|any) month)?$/.exec(
      body,
    );
  if (m) {
    const which = m[1] as string;
    const day = DAY_WORDS[m[2] as string];
    if (which === 'fifth' || which === '5th')
      return no('Some months have no fifth one. Say "last" instead, for example "last Friday of the month".');
    if (day === undefined) return no(`"${m[2]}" is not a day of the week. ${EXAMPLES}`);
    const n = NTH_WORDS[which] as number | 'L';
    return withTime((h, mi) => `${mi} ${h} * * ${day}#${n}`);
  }

  // "the 1st and 15th of every month", "monthly on the 15th", "every month on the 1st".
  m =
    /^(?:monthly|month)(?: on)?(?: the)? ?(.*)$/.exec(body) ??
    /^((?:\d{1,2}(?:st|nd|rd|th)?(?:,| and |&|\s)*)+) of (?:every|any|the) month$/.exec(body);
  if (m) {
    const list = (m[1] ?? '').trim();
    if (!list) return no('Say which day, for example "monthly on the 1st at 9".');
    const nums = [...list.matchAll(/(\d{1,2})(?:st|nd|rd|th)?/g)].map((x) => Number(x[1]));
    if (!nums.length) return no('Say which day, for example "monthly on the 1st at 9".');
    if (nums.some((n) => n < 1 || n > 31)) return no('A day of the month is 1 to 31.');
    return withTime((h, mi) => `${mi} ${h} ${[...new Set(nums)].sort((a, b) => a - b).join(',')} * *`);
  }

  // "25 december", "1st of january", "december 25th".
  m =
    /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)$/.exec(body) ??
    /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?$/.exec(body);
  if (m) {
    const [a, b] = [m[1] as string, m[2] as string];
    const dayText = /^\d/.test(a) ? a : b;
    const monthText = /^\d/.test(a) ? b : a;
    const month = MONTH_WORDS[monthText];
    if (month !== undefined) {
      const day = Number(dayText);
      if (day < 1 || day > daysIn(2024, month))
        return no(`${MONTH_NAMES[month - 1]} never has a ${ordinal(day)}.`);
      return withTime((h, mi) => `${mi} ${h} ${day} ${month} *`);
    }
  }

  // Days of the week: "monday", "mon, wed and fri", "mondays", "monday to wednesday".
  const days = body ? dayNames(body) : null;
  if (days?.length) return withTime((h, mi) => `${mi} ${h} * * ${dowField(days)}`);

  return no(`That is not a schedule NVX Ancile can read. ${EXAMPLES}`);
}

/* ---- Coming up (the next 24 hours) ----------------------------------------------------- */

export const ComingUpSource = z.enum(['automation', 'stale_check', 'backup', 'node_schedule']);
export type ComingUpSource = z.infer<typeof ComingUpSource>;

export const ComingUpItem = z.object({
  id: z.string(),
  source: ComingUpSource,
  title: z.string(),
  /** The schedule in words. */
  words: z.string(),
  /** The first run in the window (ISO), and up to three more. */
  at: z.string(),
  later: z.array(z.string()).max(3),
  /** How many runs fall in the window in all. */
  count: z.number().int().min(1),
  /** The zone the schedule is read in. */
  zone: z.string(),
  /** Where to change it. */
  href: z.string().nullable(),
  /** A note worth a line: held while the window is hidden, or off. */
  note: z.string().nullable(),
});
export type ComingUpItem = z.infer<typeof ComingUpItem>;

export const ComingUp = z.object({
  /** The server's zone: automations, stale checks and backups are read in it. */
  zone: z.string(),
  from: z.string(),
  until: z.string(),
  items: z.array(ComingUpItem),
  /** A source that could not be read; the rest of the list is still true. */
  unknown: z.array(z.object({ source: ComingUpSource, reason: z.string() })),
});
export type ComingUp = z.infer<typeof ComingUp>;
