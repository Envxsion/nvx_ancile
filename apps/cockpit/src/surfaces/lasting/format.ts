/**
 * ------------------------------------------------------------------
 *  Title    |  How a schedule card writes times and money
 *  Ref      |  roadmap DI1, GU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say a run's time the way the person reads it (12-hour,
 *           |  "Mon 30 Nov, 9:00 am", in the zone the schedule is read
 *           |  in) and what a run costs in plain words.
 *  How      |  Pure. Intl only; no clock is read here.
 * ------------------------------------------------------------------
 */

/** "Mon 30 Nov, 9:00 am", in the zone Core read the schedule in. */
export function runTime(iso: string, zone?: string): string {
  const d = new Date(iso);
  const tz = zone && validZone(zone) ? { timeZone: zone } : {};
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...tz });
  const time = d
    .toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, ...tz })
    .replace(/\s?([ap])m$/i, (_, m: string) => ` ${m.toLowerCase()}m`);
  return `${day.replace(',', '')}, ${time}`;
}

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** What one run is likely to cost, as a person says it. */
export function money(usd: number): string {
  if (usd < 0.005) return 'under 1 cent';
  if (usd < 1)
    return `${usd < 0.1 ? (usd * 100).toFixed(1).replace(/\.0$/, '') : Math.round(usd * 100)} cents`;
  return `$${usd.toFixed(2)}`;
}
