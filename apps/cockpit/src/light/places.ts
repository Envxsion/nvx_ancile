/**
 * ------------------------------------------------------------------
 *  Title    |  Where the sun is worked out from
 *  Ref      |  ST1 §13 "follow the sun" (ST1e) · ST1e A2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A latitude and longitude for follow the sun, with no
 *           |  question asked and nothing looked up: the main city of
 *           |  your time zone unless you set a place yourself. This is
 *           |  also the list the city picker offers.
 *  How      |  placeFor() reads the time zone the browser reports, finds
 *           |  its city in the table (places-data.ts, from the tz
 *           |  database) and falls back to the zone's offset from UTC
 *           |  (a longitude, at a middling latitude) for a name the
 *           |  table lacks. A place the person set wins. The table is a
 *           |  lazy chunk: nothing here is in the first download.
 *  Note     |  Nothing in this file leaves the device or is stored by
 *           |  it. A set place is a device-only preference
 *           |  (appearance.place; contracts NEVER_SENT).
 * ------------------------------------------------------------------
 */

import { PLACES } from './places-data';

export interface Place {
  lat: number;
  lon: number;
  /** "Melbourne, Australia". */
  name: string;
  /** Where it came from: your time zone, a city you picked, or numbers you typed. */
  from: 'zone' | 'offset' | 'set';
}

export interface City {
  zone: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
}

let table: Map<string, City> | null = null;

/** Older names for zones the table lists under their current one (the `backward` file's common cases). */
const ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Dacca': 'Asia/Dhaka',
  'Asia/Thimbu': 'Asia/Thimphu',
  'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
  'Asia/Macao': 'Asia/Macau',
  'Asia/Istanbul': 'Europe/Istanbul',
  'Europe/Kiev': 'Europe/Kyiv',
  'Europe/Belfast': 'Europe/London',
  'Africa/Asmera': 'Africa/Asmara',
  'America/Godthab': 'America/Nuuk',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Pacific/Samoa': 'Pacific/Pago_Pago',
  'Australia/Canberra': 'Australia/Sydney',
  'Australia/ACT': 'Australia/Sydney',
  'Australia/NSW': 'Australia/Sydney',
  'Australia/Victoria': 'Australia/Melbourne',
  'Australia/Queensland': 'Australia/Brisbane',
  'Australia/West': 'Australia/Perth',
  'Australia/South': 'Australia/Adelaide',
  'Australia/North': 'Australia/Darwin',
  'Australia/Tasmania': 'Australia/Hobart',
  'US/Eastern': 'America/New_York',
  'US/Central': 'America/Chicago',
  'US/Mountain': 'America/Denver',
  'US/Pacific': 'America/Los_Angeles',
  'US/Alaska': 'America/Anchorage',
  'US/Hawaii': 'Pacific/Honolulu',
  'Canada/Eastern': 'America/Toronto',
  'Canada/Pacific': 'America/Vancouver',
  GB: 'Europe/London',
  'Etc/UTC': 'UTC',
  'Etc/GMT': 'UTC',
  GMT: 'UTC',
};

/** Every city the table lists, by zone. Built once. */
export function cities(): Map<string, City> {
  if (table) return table;
  table = new Map();
  for (const row of PLACES.split(';')) {
    const [zone, country, lat, lon] = row.split('|');
    if (!zone || !country) continue;
    const city = (zone.split('/').pop() ?? zone).replace(/_/g, ' ');
    table.set(zone, { zone, name: city, country, lat: Number(lat), lon: Number(lon) });
  }
  // The zone that has no city: Greenwich, the clock the world is set against.
  table.set('UTC', { zone: 'UTC', name: 'Greenwich', country: 'GB', lat: 51.48, lon: 0 });
  return table;
}

const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** "Melbourne, Australia". */
export const cityLabel = (c: City): string => `${c.name}, ${countryName(c.country)}`;

/** The browser's own time zone name, or null where it will not say. */
export function zoneName(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * A place for the sun. A place the person set wins; else the main city of the time zone; else, for a zone the
 * table lacks, a longitude from the zone's offset at a middling latitude (so it is roughly right, and says so).
 */
export function placeFor(set: { lat: number; lon: number; name?: string } | null, zone = zoneName()): Place {
  if (set)
    return {
      lat: set.lat,
      lon: set.lon,
      name: set.name ?? `${set.lat.toFixed(2)}, ${set.lon.toFixed(2)}`,
      from: 'set',
    };
  const all = cities();
  const key = zone ? (all.has(zone) ? zone : (ALIASES[zone] ?? zone)) : '';
  const hit = key ? all.get(key) : undefined;
  if (hit) return { lat: hit.lat, lon: hit.lon, name: cityLabel(hit), from: 'zone' };
  const offsetHours = -new Date().getTimezoneOffset() / 60;
  return {
    lat: 35,
    lon: Math.max(-180, Math.min(180, offsetHours * 15)),
    name: 'your time zone',
    from: 'offset',
  };
}

/** The picker's list: every city, A to Z by name. */
export function cityList(): City[] {
  return [...cities().values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

/** Cities whose name or country contains the text, for the picker's search. */
export function findCities(text: string, limit = 8): City[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const starts: City[] = [];
  const has: City[] = [];
  for (const c of cities().values()) {
    const n = c.name.toLowerCase();
    if (n.startsWith(q)) starts.push(c);
    else if (n.includes(q) || countryName(c.country).toLowerCase().includes(q)) has.push(c);
  }
  return [...starts, ...has].slice(0, limit);
}
