/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tool: dates and time zones
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "time in tokyo", "3pm sydney in london", "today + 3
 *           |  weeks", "in 10 days", "days until 25 dec", "next friday",
 *           |  "2026-12-25 - 2026-11-07" answered in place.
 *  How      |  The browser's own time-zone data (Intl) and a short list
 *           |  of cities and abbreviations; an IANA name ("Europe/Paris")
 *           |  works too. A time in a zone is turned into an instant by
 *           |  asking Intl for the zone's offset at that moment, twice,
 *           |  so a clock change is honoured. Times are said in the
 *           |  12-hour clock with am and pm.
 *  Note     |  Nothing is looked up: no place is sent anywhere.
 * ------------------------------------------------------------------
 */

import type { ToolAnswer } from './types';

const CITIES: Readonly<Record<string, string>> = {
  utc: 'UTC',
  gmt: 'UTC',
  zulu: 'UTC',
  london: 'Europe/London',
  uk: 'Europe/London',
  bst: 'Europe/London',
  dublin: 'Europe/Dublin',
  paris: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  madrid: 'Europe/Madrid',
  rome: 'Europe/Rome',
  amsterdam: 'Europe/Amsterdam',
  stockholm: 'Europe/Stockholm',
  zurich: 'Europe/Zurich',
  cet: 'Europe/Paris',
  athens: 'Europe/Athens',
  istanbul: 'Europe/Istanbul',
  moscow: 'Europe/Moscow',
  kyiv: 'Europe/Kyiv',
  dubai: 'Asia/Dubai',
  mumbai: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata',
  bengaluru: 'Asia/Kolkata',
  pune: 'Asia/Kolkata',
  india: 'Asia/Kolkata',
  ist: 'Asia/Kolkata',
  singapore: 'Asia/Singapore',
  'hong kong': 'Asia/Hong_Kong',
  shanghai: 'Asia/Shanghai',
  beijing: 'Asia/Shanghai',
  taipei: 'Asia/Taipei',
  seoul: 'Asia/Seoul',
  tokyo: 'Asia/Tokyo',
  jst: 'Asia/Tokyo',
  jakarta: 'Asia/Jakarta',
  bangkok: 'Asia/Bangkok',
  manila: 'Asia/Manila',
  sydney: 'Australia/Sydney',
  melbourne: 'Australia/Melbourne',
  canberra: 'Australia/Sydney',
  brisbane: 'Australia/Brisbane',
  adelaide: 'Australia/Adelaide',
  perth: 'Australia/Perth',
  hobart: 'Australia/Hobart',
  darwin: 'Australia/Darwin',
  aest: 'Australia/Brisbane',
  aedt: 'Australia/Sydney',
  auckland: 'Pacific/Auckland',
  wellington: 'Pacific/Auckland',
  nzt: 'Pacific/Auckland',
  'new york': 'America/New_York',
  nyc: 'America/New_York',
  boston: 'America/New_York',
  est: 'America/New_York',
  edt: 'America/New_York',
  toronto: 'America/Toronto',
  chicago: 'America/Chicago',
  cst: 'America/Chicago',
  denver: 'America/Denver',
  mst: 'America/Denver',
  'los angeles': 'America/Los_Angeles',
  la: 'America/Los_Angeles',
  'san francisco': 'America/Los_Angeles',
  sf: 'America/Los_Angeles',
  seattle: 'America/Los_Angeles',
  vancouver: 'America/Vancouver',
  pst: 'America/Los_Angeles',
  pdt: 'America/Los_Angeles',
  'mexico city': 'America/Mexico_City',
  'sao paulo': 'America/Sao_Paulo',
  'buenos aires': 'America/Argentina/Buenos_Aires',
  johannesburg: 'Africa/Johannesburg',
  cairo: 'Africa/Cairo',
  lagos: 'Africa/Lagos',
  nairobi: 'Africa/Nairobi',
};

/** An IANA zone for a city, an abbreviation or an IANA name, or null. */
export function zoneOf(raw: string, own?: string): string | null {
  const w = raw.trim().toLowerCase().replace(/^the /, '');
  if (w === 'here' || w === 'local' || w === 'my time' || w === 'mine') return own ?? null;
  const city = CITIES[w];
  if (city) return city;
  if (/^[a-z]+\/[a-z_]+(\/[a-z_]+)?$/i.test(raw.trim())) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: raw.trim() });
      return raw.trim();
    } catch {
      return null;
    }
  }
  return null;
}

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const placeName = (raw: string, zone: string) =>
  CITIES[raw.trim().toLowerCase()] && raw.trim().length > 3
    ? title(raw.trim())
    : (zone.split('/').pop()?.replace(/_/g, ' ') ?? zone);

/** The zone's offset from UTC at an instant, in minutes. */
export function offsetMinutes(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The wall date and time in a zone at an instant. */
function wall(zone: string, at: Date) {
  const shifted = new Date(at.getTime() + offsetMinutes(zone, at) * 60_000);
  return {
    y: shifted.getUTCFullYear(),
    mo: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
    h: shifted.getUTCHours(),
    mi: shifted.getUTCMinutes(),
  };
}

/** The instant a wall time in a zone falls on. */
export function instantOf(zone: string, y: number, mo: number, d: number, h: number, mi: number): Date {
  const guess = Date.UTC(y, mo, d, h, mi);
  const first = guess - offsetMinutes(zone, new Date(guess)) * 60_000;
  return new Date(guess - offsetMinutes(zone, new Date(first)) * 60_000);
}

/** "3:42 pm" in a zone. */
export function clock(at: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(at)
    .replace(/\s?([ap])\.?m\.?/i, ' $1m')
    .toLowerCase();
}

/** "Saturday 7 November 2026" in a zone. */
export function longDate(at: Date, zone = 'UTC'): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
    .format(at)
    .replace(',', '');
}

function gap(minutes: number): string {
  if (minutes === 0) return 'the same time as you';
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  const words = `${h ? `${h} hour${h === 1 ? '' : 's'}` : ''}${h && m ? ' ' : ''}${m ? `${m} minutes` : ''}`;
  return `${words} ${minutes > 0 ? 'ahead of' : 'behind'} you`;
}

function readClock(raw: string): { h: number; mi: number } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(raw.trim().toLowerCase());
  if (!m) return null;
  let h = Number(m[1]);
  const mi = m[2] ? Number(m[2]) : 0;
  if (!m[2] && !m[3]) return null;
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || mi > 59) return null;
  return { h, mi };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_MS = 86_400_000;

/** Midnight UTC of the person's own calendar day, so day sums never cross a clock change. */
const today = (now: Date, zone: string) => {
  const w = wall(zone, now);
  return Date.UTC(w.y, w.mo, w.d);
};

/** A calendar day (as midnight UTC) from words, or null. */
export function readDate(raw: string, now: Date, zone: string): number | null {
  const t = raw
    .trim()
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/, '$1');
  const base = today(now, zone);
  const year = new Date(base).getUTCFullYear();
  if (t === 'today' || t === 'now') return base;
  if (t === 'tomorrow') return base + DAY_MS;
  if (t === 'yesterday') return base - DAY_MS;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const future = (mo: number, d: number, y?: number) => {
    const at = Date.UTC(y ?? year, mo, d);
    return y !== undefined || at >= base ? at : Date.UTC(year + 1, mo, d);
  };
  m = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(t);
  if (m) {
    const mo = MONTHS.indexOf((m[2] as string).slice(0, 3));
    if (mo >= 0) return future(mo, Number(m[1]), m[3] ? Number(m[3]) : undefined);
  }
  m = /^([a-z]+) (\d{1,2})(?:,? (\d{4}))?$/.exec(t);
  if (m) {
    const mo = MONTHS.indexOf((m[1] as string).slice(0, 3));
    if (mo >= 0) return future(mo, Number(m[2]), m[3] ? Number(m[3]) : undefined);
  }
  if (/^christmas( day)?$/.test(t)) return future(11, 25);
  if (/^new year'?s?( day)?$/.test(t)) return Date.UTC(year + 1, 0, 1);
  m = /^(next |this |last )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/.exec(t);
  if (m) {
    const want = WEEKDAYS.indexOf(m[2] as string);
    const dow = new Date(base).getUTCDay();
    if (m[1] === 'last ') return base - ((dow - want + 7) % 7 || 7) * DAY_MS;
    let ahead = (want - dow + 7) % 7;
    if (ahead === 0 || m[1] === 'next ') ahead = ahead || 7;
    return base + ahead * DAY_MS;
  }
  return null;
}

function addTo(day: number, n: number, unit: string): number {
  const d = new Date(day);
  if (unit.startsWith('day')) return day + n * DAY_MS;
  if (unit.startsWith('week')) return day + n * 7 * DAY_MS;
  if (unit.startsWith('month')) return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate());
  return Date.UTC(d.getUTCFullYear() + n, d.getUTCMonth(), d.getUTCDate());
}

const days = (n: number) => `${n.toLocaleString('en-GB')} day${Math.abs(n) === 1 ? '' : 's'}`;
const dateWords = (day: number) => longDate(new Date(day));

export function time(query: string, now: Date, zone: string): ToolAnswer | null {
  const q = query.trim().toLowerCase().replace(/\?$/, '');

  // "time in tokyo", "what time is it in new york", "now in utc".
  let m =
    /^(?:what(?: is|'s|s)? the time|what time is it|the time|time|now|current time)(?: now)? in (.+)$/.exec(
      q,
    );
  if (m) {
    const z = zoneOf(m[1] as string, zone);
    if (!z) return null;
    const there = offsetMinutes(z, now) - offsetMinutes(zone, now);
    return {
      tool: 'time',
      title: `${clock(now, z)} in ${placeName(m[1] as string, z)}`,
      detail: `${longDate(now, z)}, ${gap(there)}`,
      copy: clock(now, z),
    };
  }

  // "3pm sydney in london", "15:00 utc to tokyo", "3pm in tokyo" (from your own time).
  m = /^(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+(?:(?:in )?([a-z /_]+?)\s+)?(?:in|to)\s+([a-z /_]+)$/.exec(q);
  if (m) {
    const c = readClock(m[1] as string);
    const fromZone = m[2] ? zoneOf(m[2], zone) : zone;
    const toZone = zoneOf(m[3] as string, zone);
    if (c && fromZone && toZone) {
      const w = wall(fromZone, now);
      const at = instantOf(fromZone, w.y, w.mo, w.d, c.h, c.mi);
      const fromName = m[2] ? placeName(m[2], fromZone) : 'your time';
      const toDay =
        wall(toZone, at).d !== w.d ? ` (${longDate(at, toZone).split(' ').slice(0, 3).join(' ')})` : '';
      return {
        tool: 'time',
        title: `${clock(at, toZone)} in ${placeName(m[3] as string, toZone)}${toDay}`,
        detail: `${clock(at, fromZone)} ${m[2] ? 'in ' : ''}${fromName}`,
        copy: clock(at, toZone),
      };
    }
  }

  // "today + 3 weeks", "2026-12-25 - 10 days".
  m = /^(.+?)\s*([+-])\s*(\d+)\s*(days?|weeks?|months?|years?)$/.exec(q);
  if (m) {
    const start = readDate(m[1] as string, now, zone);
    if (start !== null) {
      const n = Number(m[3]) * (m[2] === '-' ? -1 : 1);
      const at = addTo(start, n, m[4] as string);
      return {
        tool: 'time',
        title: dateWords(at),
        detail: `${m[1]} ${m[2]} ${m[3]} ${m[4]}`,
        copy: new Date(at).toISOString().slice(0, 10),
      };
    }
  }

  // "in 10 days", "3 weeks from now", "2 months ago".
  m =
    /^(?:in (\d+) (days?|weeks?|months?|years?)|(\d+) (days?|weeks?|months?|years?) (from now|from today|ago))$/.exec(
      q,
    );
  if (m) {
    const n = Number(m[1] ?? m[3]) * (m[5] === 'ago' ? -1 : 1);
    const unit = (m[2] ?? m[4]) as string;
    const at = addTo(today(now, zone), n, unit);
    return { tool: 'time', title: dateWords(at), detail: q, copy: new Date(at).toISOString().slice(0, 10) };
  }

  // "days until 25 dec", "how many days until christmas".
  m = /^(?:how many )?(days|weeks) (?:until|till|til|to|before) (.+)$/.exec(q);
  if (m) {
    const at = readDate(m[2] as string, now, zone);
    if (at !== null) {
      const n = Math.round((at - today(now, zone)) / DAY_MS);
      const weeks = m[1] === 'weeks';
      return {
        tool: 'time',
        title: weeks ? `${(n / 7).toFixed(1).replace(/\.0$/, '')} weeks` : days(n),
        detail: `Until ${dateWords(at)}`,
        copy: String(weeks ? Number((n / 7).toFixed(1)) : n),
      };
    }
  }

  // "2026-12-25 - 2026-11-07", "between 1 jan and 25 dec".
  m =
    /^(?:days )?(?:between )?(\d{4}-\d{1,2}-\d{1,2}|\d{1,2} [a-z]+(?: \d{4})?)\s*(?:-|and|to|minus)\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2} [a-z]+(?: \d{4})?)$/.exec(
      q,
    );
  if (m) {
    const a = readDate(m[1] as string, now, zone);
    const b = readDate(m[2] as string, now, zone);
    if (a !== null && b !== null) {
      const n = Math.round(Math.abs(a - b) / DAY_MS);
      return {
        tool: 'time',
        title: days(n),
        detail: `Between ${dateWords(Math.min(a, b))} and ${dateWords(Math.max(a, b))}`,
        copy: String(n),
      };
    }
  }

  // "next friday", "what day is 25 dec".
  m =
    /^(?:what day is |when is )?((?:next |this |last )?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|\d{4}-\d{1,2}-\d{1,2}|\d{1,2} [a-z]+ \d{4}|christmas|tomorrow|yesterday)$/.exec(
      q,
    );
  if (m && (/^(what day|when)/.test(q) || /^(next|this|last) /.test(q) || /^\d{4}-/.test(q))) {
    const at = readDate(m[1] as string, now, zone);
    if (at !== null) {
      const n = Math.round((at - today(now, zone)) / DAY_MS);
      return {
        tool: 'time',
        title: dateWords(at),
        detail: n === 0 ? 'Today' : n > 0 ? `In ${days(n)}` : `${days(-n)} ago`,
        copy: new Date(at).toISOString().slice(0, 10),
      };
    }
  }
  return null;
}
