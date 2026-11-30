/**
 * ------------------------------------------------------------------
 *  Title    |  Sunrise and sunset
 *  Ref      |  ST1 §13 "follow the sun" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When the sun rises and sets on a day at a place, in
 *           |  minutes after local midnight, without asking where you
 *           |  are: no geolocation prompt and no lookup, only a
 *           |  latitude and longitude and the clock's own offset.
 *  How      |  The Almanac for Computers method (Astronomical
 *           |  Almanac, 1990): the sun's position from the day of the
 *           |  year, then the hour angle at 90.833 degrees, the
 *           |  zenith that counts the sun's disc and the air's
 *           |  refraction as the horizon. Good to a minute or two,
 *           |  which is far finer than a theme change needs.
 *  Note     |  In the polar summer and winter the sun does not cross
 *           |  the horizon: both times are null and the caller keeps
 *           |  the times it had.
 * ------------------------------------------------------------------
 */

const RAD = Math.PI / 180;
const ZENITH = 90.833;

export interface SunTimes {
  /** Minutes after local midnight, or null where the sun does not rise or set. */
  rise: number | null;
  set: number | null;
}

const dayOfYear = (y: number, m: number, d: number): number =>
  Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86_400_000);

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** One event: `rising` true for sunrise. Returns local minutes after midnight, or null. */
function event(n: number, lat: number, lon: number, tzMin: number, rising: boolean): number | null {
  const lngHour = lon / 15;
  const t = n + ((rising ? 6 : 18) - lngHour) / 24;
  const M = 0.9856 * t - 3.289;
  const L = mod(M + 1.916 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 282.634, 360);
  let RA = mod(Math.atan(0.91764 * Math.tan(L * RAD)) / RAD, 360);
  RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90;
  RA /= 15;
  const sinDec = 0.39782 * Math.sin(L * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(ZENITH * RAD) - sinDec * Math.sin(lat * RAD)) / (cosDec * Math.cos(lat * RAD));
  if (cosH > 1 || cosH < -1) return null;
  const H = (rising ? 360 - Math.acos(cosH) / RAD : Math.acos(cosH) / RAD) / 15;
  const T = H + RA - 0.06571 * t - 6.622;
  const ut = mod(T - lngHour, 24);
  return mod(Math.round((ut * 60 + tzMin) * 10) / 10, 1440);
}

/**
 * Sunrise and sunset on a calendar day. `tzMin` is the clock's offset from UTC that day, in minutes east
 * (Melbourne in summer: 660), so daylight saving is in the answer.
 */
export function sunTimes(y: number, m: number, d: number, lat: number, lon: number, tzMin: number): SunTimes {
  const n = dayOfYear(y, m, d);
  return { rise: event(n, lat, lon, tzMin, true), set: event(n, lat, lon, tzMin, false) };
}

/** The clock's offset from UTC on this local date, in minutes east, daylight saving included. */
export const offsetOn = (date: Date): number =>
  -new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTimezoneOffset();

/** The sun times for a date in this window's own clock. */
export function sunToday(lat: number, lon: number, date: Date = new Date()): SunTimes {
  return sunTimes(date.getFullYear(), date.getMonth() + 1, date.getDate(), lat, lon, offsetOn(date));
}
