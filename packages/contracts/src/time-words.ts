/**
 * ------------------------------------------------------------------
 *  Title    |  Time words: "last week", "past 3 days", "since Monday"
 *  Ref      |  K2a · K4 (DI3c) · spec DI3 §6.1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Read the time words in a line of text as dates, and give
 *           |  back the text without them. Keystone's grammar reads
 *           |  them to filter a find; its view match reads them to say
 *           |  how far back a chart should look. One reader, so the two
 *           |  can never disagree about what "this week" means.
 *  How      |  Pure. `readTime(text, now)` finds the first time phrase
 *           |  and returns a range of local calendar days (the days the
 *           |  person sees, not UTC's) and the rest of the text.
 *  Note     |  Moved here from the Cockpit's keystone/grammar.ts
 *           |  unchanged, so Core can match a question to a view with
 *           |  the same words the bar reads.
 * ------------------------------------------------------------------
 */

export interface TimeRange {
  from?: string;
  to?: string;
  /** "from last week", "older than a month". */
  words: string;
}

/** The local calendar day as YYYY-MM-DD (the day the person sees, not UTC's). */
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const NUM: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
};
const num = (s: string) => NUM[s] ?? Number(s);
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export const TIME_RE =
  /\b(today|yesterday|this week|last week|this month|last month|(?:in the )?(?:last|past) (\d+|a|an|one|two|three|four|five|six|seven|ten) (day|week|month|year)s?|older than (?:a |an |one )?(\d+ )?(day|week|month|year)s?|since (monday|tuesday|wednesday|thursday|friday|saturday|sunday|yesterday))\b/;

/** The time words in the text, as dates, and the text without them. */
export function readTime(text: string, now: Date): { range: TimeRange | null; rest: string } {
  const m = TIME_RE.exec(text);
  if (!m) return { range: null, rest: text };
  const all = m[0];
  const rest = `${text.slice(0, m.index)} ${text.slice(m.index + all.length)}`
    .replace(/\b(from|during|in|over)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let range: TimeRange;
  if (all === 'today') range = { from: iso(today), words: 'from today' };
  else if (all === 'yesterday')
    range = { from: iso(day(today, -1)), to: iso(day(today, -1)), words: 'from yesterday' };
  else if (all === 'this week') {
    const monday = day(today, -((today.getDay() + 6) % 7));
    range = { from: iso(monday), words: 'from this week' };
  } else if (all === 'last week') {
    const monday = day(today, -((today.getDay() + 6) % 7));
    range = { from: iso(day(monday, -7)), to: iso(day(monday, -1)), words: 'from last week' };
  } else if (all === 'this month') {
    range = { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), words: 'from this month' };
  } else if (all === 'last month') {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const last = new Date(today.getFullYear(), today.getMonth(), 0);
    range = { from: iso(first), to: iso(last), words: 'from last month' };
  } else if (m[2] && m[3]) {
    const n = num(m[2]);
    const days = n * (UNIT_DAYS[m[3]] ?? 1);
    range = { from: iso(day(today, -days)), words: `from the past ${n} ${m[3]}${n === 1 ? '' : 's'}` };
  } else if (m[5]) {
    const n = m[4] ? Number(m[4]) : 1;
    const days = n * (UNIT_DAYS[m[5]] ?? 1);
    range = { to: iso(day(today, -days)), words: `older than ${n === 1 ? `a ${m[5]}` : `${n} ${m[5]}s`}` };
  } else {
    const what = m[6] as string;
    const back = what === 'yesterday' ? 1 : (today.getDay() - WEEKDAYS.indexOf(what) + 7) % 7 || 7;
    range = { from: iso(day(today, -back)), words: `since ${what[0]?.toUpperCase()}${what.slice(1)}` };
  }
  return { range, rest };
}

/** Whole local calendar days from `from` (YYYY-MM-DD) to today, counting both ends: today alone is 1. */
export function daysBack(from: string, now: Date): number {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number];
  const start = new Date(y, m - 1, d).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(1, Math.round((today - start) / 86_400_000) + 1);
}
