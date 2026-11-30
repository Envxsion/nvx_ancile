/**
 * ------------------------------------------------------------------
 *  Title    |  The time rule
 *  Ref      |  packages/contracts/src/schedule.ts · ROADMAP SD1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Prove the one schedule rule: next runs, the clock
 *           |  changes (no run skipped, none doubled), the words both
 *           |  ways, and the phrases it must refuse with a hint.
 *  How      |  Pure functions with fixed dates. Zones are named, so the
 *           |  result does not depend on the computer's own zone.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import {
  describeCron,
  nextRun,
  nextRuns,
  offsetLabel,
  parsePhrase,
  parseSchedule,
  runsBetween,
  scheduleProblem,
  timeWords,
  wallAt,
  zoneLabel,
} from '../src/schedule';

const NY = 'America/New_York';
const MEL = 'Australia/Melbourne';
const z = (s: string) => new Date(s);
/** "2026-03-08 03:00" on the wall of the zone. */
const wall = (d: Date | null, tz: string) => {
  if (!d) return null;
  const w = wallAt(d.getTime(), tz);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.y}-${p(w.mo)}-${p(w.d)} ${p(w.h)}:${p(w.mi)}`;
};

describe('the next run', () => {
  it('reads each minute in the named zone', () => {
    const from = z('2026-10-08T00:17:30Z');
    expect(wall(nextRun('0 9 * * *', MEL, from), MEL)).toBe('2026-10-09 09:00');
    expect(wall(nextRun('0 9 * * *', NY, from), NY)).toBe('2026-10-08 09:00');
    expect(nextRun('0 9 * * *', MEL, from)?.toISOString()).toBe('2026-10-08T22:00:00.000Z');
  });

  it('takes the nth weekday of the month, and the last', () => {
    const runs = nextRuns('0 9 * * 1#1', MEL, z('2026-10-01T00:00:00Z'), 3).map((d) => wall(d, MEL));
    expect(runs).toEqual(['2026-10-05 09:00', '2026-11-02 09:00', '2026-12-07 09:00']);
    const last = nextRuns('0 9 * * 5#L', MEL, z('2026-10-01T00:00:00Z'), 2).map((d) => wall(d, MEL));
    expect(last).toEqual(['2026-10-30 09:00', '2026-11-27 09:00']);
  });

  it('matches either day field when both are restricted, and the weekday filter narrows it', () => {
    expect(wall(nextRun('0 0 13 * 5', MEL, z('2026-10-07T23:00:00Z')), MEL)).toBe('2026-10-09 00:00');
    // every day at 9, but only Tuesday and Thursday (the node schedules' day list)
    const runs = nextRuns('0 9 * * *', MEL, z('2026-10-05T00:00:00Z'), 3, { weekdays: [2, 4] }).map((d) =>
      wall(d, MEL),
    );
    expect(runs).toEqual(['2026-10-06 09:00', '2026-10-08 09:00', '2026-10-13 09:00']);
  });

  it('says why a schedule cannot be used', () => {
    const now = z('2026-10-08T10:00:00Z');
    expect(scheduleProblem('0 9 * * 1-5', { tz: MEL, now })).toBeNull();
    expect(scheduleProblem('*/5 * * * *', { tz: MEL, now })).toBeNull();
    expect(scheduleProblem('0 25 * * *', { tz: MEL, now })).toMatch(/out of range/);
    expect(scheduleProblem('0 9 31 2 *', { tz: MEL, now })).toMatch(/never comes round/);
    expect(scheduleProblem('* * * * *', { tz: MEL, now })).toMatch(/more often than every 5 minutes/);
    expect(scheduleProblem('x * * * *', { tz: MEL, now })).toMatch(/not a valid/);
    expect(() => parseSchedule('* * *')).toThrow(/five fields/);
  });
});

describe('through a clock change', () => {
  it('runs a fixed time once on the day the clock jumps forward, at the jump', () => {
    // New York, 8 March 2026: 02:00 became 03:00. "30 2 * * *" has no 02:30 that day.
    const runs = runsBetween('30 2 * * *', NY, z('2026-03-06T12:00:00Z'), z('2026-03-11T12:00:00Z'), {
      limit: 20,
    });
    expect(runs.map((d) => wall(d, NY))).toEqual([
      '2026-03-07 02:30',
      '2026-03-08 03:00', // the jump: runs once, as the clock arrives
      '2026-03-09 02:30',
      '2026-03-10 02:30',
      '2026-03-11 02:30',
    ]);
  });

  it('runs a fixed time once on the day the clock falls back', () => {
    // New York, 1 November 2026: 02:00 became 01:00, so 01:30 happens twice.
    const runs = runsBetween('30 1 * * *', NY, z('2026-10-30T12:00:00Z'), z('2026-11-03T12:00:00Z'));
    expect(runs.map((d) => d.toISOString())).toEqual([
      '2026-10-31T05:30:00.000Z',
      '2026-11-01T05:30:00.000Z', // the first 01:30 (EDT); the second (06:30Z) is skipped
      '2026-11-02T06:30:00.000Z',
      '2026-11-03T06:30:00.000Z',
    ]);
  });

  it('keeps every run of an hourly schedule: 23 in the short day and 25 in the long one', () => {
    const short = runsBetween('0 * * * *', NY, z('2026-03-08T05:00:00Z'), z('2026-03-09T04:00:00Z'));
    expect(short).toHaveLength(23);
    const long = runsBetween('0 * * * *', NY, z('2026-11-01T04:00:00Z'), z('2026-11-02T05:00:00Z'));
    expect(long).toHaveLength(25);
    for (const runs of [short, long])
      for (let i = 1; i < runs.length; i++)
        expect((runs[i] as Date).getTime() - (runs[i - 1] as Date).getTime()).toBe(3_600_000);
  });

  it('gives a repeating schedule an even rhythm across both changes: nothing skipped, nothing doubled', () => {
    for (const [from, to] of [
      ['2026-03-07T20:00:00Z', '2026-03-08T20:00:00Z'],
      ['2026-10-31T20:00:00Z', '2026-11-01T20:00:00Z'],
      ['2026-10-03T00:00:00Z', '2026-10-05T00:00:00Z'], // Melbourne, springing forward
      ['2026-04-03T20:00:00Z', '2026-04-05T20:00:00Z'], // Melbourne, falling back
    ] as const) {
      const tz = from.startsWith('2026-10-03') || from.startsWith('2026-04') ? MEL : NY;
      const runs = runsBetween('*/15 * * * *', tz, z(from), z(to));
      for (let i = 1; i < runs.length; i++)
        expect((runs[i] as Date).getTime() - (runs[i - 1] as Date).getTime()).toBe(15 * 60_000);
      expect(runs).toHaveLength((z(to).getTime() - z(from).getTime()) / (15 * 60_000));
    }
  });

  it('keeps a daily 9 am at 9 am on the wall across both changes (Melbourne)', () => {
    const runs = nextRuns('0 9 * * *', MEL, z('2026-09-30T20:00:00Z'), 6).map((d) => wall(d, MEL));
    expect(runs).toEqual([
      '2026-10-01 09:00',
      '2026-10-02 09:00',
      '2026-10-03 09:00',
      '2026-10-04 09:00', // the clock jumped forward at 02:00 that morning
      '2026-10-05 09:00',
      '2026-10-06 09:00',
    ]);
    const gaps = nextRuns('0 9 * * *', MEL, z('2026-04-02T00:00:00Z'), 5).map((d) => d.getTime());
    const hours = gaps.slice(1).map((t, i) => (t - (gaps[i] as number)) / 3_600_000);
    expect(hours).toEqual([24, 25, 24, 24]); // the one long day, 5 April, when the clock fell back
  });

  it('labels zones', () => {
    expect(offsetLabel(z('2026-10-08T00:00:00Z').getTime(), MEL)).toBe('UTC+11');
    expect(zoneLabel(NY, z('2026-01-08T00:00:00Z'))).toBe('America/New York (UTC-5)');
    expect(offsetLabel(z('2026-10-08T00:00:00Z').getTime(), 'Asia/Kolkata')).toBe('UTC+5:30');
  });
});

describe('in words', () => {
  it('says a schedule on a 24-hour or a 12-hour clock', () => {
    expect(describeCron('*/15 * * * *')).toBe('Every 15 minutes');
    expect(describeCron('0 * * * *')).toBe('Every hour');
    expect(describeCron('0 3 * * *')).toBe('Every day at 03:00');
    expect(describeCron('0 3 * * *', { clock: '12h' })).toBe('Every day at 3:00 am');
    expect(describeCron('0 9,17 * * *', { clock: '12h' })).toBe('Every day at 9:00 am and 5:00 pm');
    expect(describeCron('0 9 * * 1-5')).toBe('Every weekday at 09:00');
    expect(describeCron('30 18 * * 4,1')).toBe('Every Monday and Thursday at 18:30');
    expect(describeCron('0 9 * * 1#1')).toBe('On the first Monday of every month at 09:00');
    expect(describeCron('0 9 * * 5#L')).toBe('On the last Friday of every month at 09:00');
    expect(describeCron('0 9 1,15 * *')).toBe('On the 1st and 15th of every month at 09:00');
    expect(describeCron('0 9 25 12 *')).toBe('On the 25th of December at 09:00');
    expect(describeCron('0 */6 * * *')).toBe('Every 6 hours');
    expect(describeCron('1-5 4 * 2 *')).toBe('1-5 4 * 2 *');
    expect(timeWords(0, 5, '12h')).toBe('12:05 am');
    expect(timeWords(12, 0, '12h')).toBe('12:00 pm');
  });
});

describe('plain words in', () => {
  const good: [string, string][] = [
    ['weekdays at 9', '0 9 * * 1-5'],
    ['Weekdays at 9am', '0 9 * * 1-5'],
    ['every weekday at 17:30', '30 17 * * 1-5'],
    ['every 2 hours', '0 */2 * * *'],
    ['every hour', '0 * * * *'],
    ['hourly', '0 * * * *'],
    ['hourly at :15', '15 * * * *'],
    ['every 3 hrs', '0 */3 * * *'],
    ['every 15 minutes', '*/15 * * * *'],
    ['every 5 mins', '*/5 * * * *'],
    ['daily at 9', '0 9 * * *'],
    ['every day at 7:45 pm', '45 19 * * *'],
    ['at noon', '0 12 * * *'],
    ['daily at midnight', '0 0 * * *'],
    ['daily at 9 and 17', '0 9,17 * * *'],
    ['every monday at 8', '0 8 * * 1'],
    ['Mondays at 8:30am', '30 8 * * 1'],
    ['mon, wed and fri at 7', '0 7 * * 1,3,5'],
    ['monday to wednesday at 6pm', '0 18 * * 1,2,3'],
    ['saturdays at 10', '0 10 * * 6'],
    ['weekends at 10', '0 10 * * 0,6'],
    ['first monday of the month at 9', '0 9 * * 1#1'],
    ['the second Tuesday of every month at 14:00', '0 14 * * 2#2'],
    ['last friday of the month at 5pm', '0 17 * * 5#L'],
    ['monthly on the 15th at 8', '0 8 15 * *'],
    ['on the 1st and 15th of every month at 9', '0 9 1,15 * *'],
    ['every month on the 1st at 6am', '0 6 1 * *'],
    ['on 25 december at 9', '0 9 25 12 *'],
    ['1st of january at 8', '0 8 1 1 *'],
    ['0 9 * * 1-5', '0 9 * * 1-5'],
  ];
  it.each(good)('reads "%s"', (phrase, cron) => {
    expect(parsePhrase(phrase)).toEqual({ ok: true, cron });
  });

  const refused: [string, RegExp][] = [
    ['', /Say when it runs/],
    ['every minute', /at least 5 minutes/],
    ['every 2 minutes', /at least 5 minutes/],
    ['every 30 seconds', /at most every 5 minutes/],
    ['every 90 minutes', /Minutes go up to 59/],
    ['every 25 hours', /go up to 23/],
    ['daily', /Add a time/],
    ['weekdays', /Add a time/],
    ['every monday', /Add a time/],
    ['daily at 25:00', /hours go up to 23/],
    ['daily at 9:75', /minutes go up to 59/],
    ['daily at 13pm', /hour is 1 to 12/],
    ['daily at 9:00 and 17:30', /same minutes/],
    ['twice a day', /Say the times/],
    ['every fortnight', /Weekly gaps are not supported/],
    ['every 2 weeks', /Weekly gaps are not supported/],
    ['sometimes', /no set time/],
    ['whenever I feel like it', /no set time/],
    ['fifth friday of the month at 9', /Say "last"/],
    ['on 30 february at 9', /February never has a 30th/],
    ['monthly at 9', /Say which day/],
    ['last day of the month at 9', /Pick a day from 1 to 28/],
    ['funday at 9', /not a schedule/],
    ['hourly at :75', /Minutes go up to 59/],
    ['the 40th of every month at 9', /1 to 31/],
  ];
  it.each(refused)('refuses "%s" with a hint', (phrase, hint) => {
    const r = parsePhrase(phrase);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.hint).toMatch(hint);
  });

  it('only gives schedules the rest of the rule can use', () => {
    for (const [phrase] of good) {
      const r = parsePhrase(phrase);
      if (r.ok) expect(scheduleProblem(r.cron, { tz: MEL, now: z('2026-10-08T00:00:00Z') })).toBeNull();
    }
  });
});
