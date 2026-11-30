/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups: the weather, from Open-Meteo, with no model
 *  Ref      |  K5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find a place by name and read its weather: now, today's
 *           |  high and low, the next 12 hours and the rain chance.
 *           |  Metric (degrees Celsius, km/h). Open-Meteo needs no key.
 *  How      |  Two calls through resilience (`guarded`): a timeout, one
 *           |  retry for what is worth retrying, and a breaker so a
 *           |  service that is down is not hammered. The result is kept
 *           |  for ten minutes for each place, so a second question or
 *           |  the surface drawing its own data makes no call. Only the
 *           |  place name goes to the geocoder, and the place's own
 *           |  coordinates to the forecast; nothing about the person.
 *  Note     |  Tests give `fetchImpl` recorded replies: they never touch
 *           |  the network. Errors are `LookupError`s with a plain line
 *           |  the bar can say as it is.
 * ------------------------------------------------------------------
 */

import { CircuitBreaker, guarded } from '@nvx/resilience';

export const WEATHER_CACHE_MS = 10 * 60_000;
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';

export interface WeatherPoint {
  /** The place's local time, `2026-11-25T14:00`. */
  at: string;
  temp: number;
}

export interface Weather {
  /** How the place is named: "Melbourne, Victoria, Australia". */
  place: string;
  now: { temp: number; feelsLike: number; conditions: string; windKmh: number; windFrom: string };
  today: { high: number; low: number; rainChance: number };
  /** The next 12 hours, this hour first. */
  hours: WeatherPoint[];
  /** The place's local time of the reading. */
  asOf: string;
}

/** Why a lookup said no, in words the bar can show as they are. */
export class LookupError extends Error {
  constructor(
    readonly kind: 'not_found' | 'down' | 'off' | 'private',
    readonly say: string,
  ) {
    super(say);
    this.name = 'LookupError';
  }
}

export interface WeatherDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  breaker?: CircuitBreaker;
  timeoutMs?: number;
}

const WMO: Record<number, string> = {
  0: 'Clear',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Freezing fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  56: 'Freezing drizzle',
  57: 'Freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers',
  81: 'Showers',
  82: 'Heavy showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Thunderstorm with hail',
};

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export const compass = (deg: number): string =>
  COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8] as string;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const r1 = (n: number) => Math.round(n * 10) / 10;

const down = () =>
  new LookupError(
    'down',
    'The weather service did not answer. Nothing was sent to a model. Try again in a minute.',
  );

/** What the geocoder found for "Melbourne" or "Paris, France": the place the rest of the words point at, or the first. */
export function pickPlace(
  results: unknown[],
  typed: string,
): { name: string; lat: number; lon: number } | null {
  const want = typed
    .split(',')
    .slice(1)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const places = results.map(rec).filter((r) => num(r.latitude) !== null && num(r.longitude) !== null);
  const fits = (r: Record<string, unknown>) =>
    want.every((w) =>
      [r.country, r.country_code, r.admin1].some(
        (f) => typeof f === 'string' && f.toLowerCase().startsWith(w),
      ),
    );
  const hit = (want.length ? places.find(fits) : undefined) ?? (want.length ? undefined : places[0]);
  if (!hit) return null;
  const name = [hit.name, hit.admin1, hit.country]
    .filter((p): p is string => typeof p === 'string' && p !== '')
    .filter((p, i, all) => all.indexOf(p) === i)
    .join(', ');
  return { name, lat: hit.latitude as number, lon: hit.longitude as number };
}

/** The ways a place may be read: as typed, then (with no comma) each split of its words into a name and a region. */
export function placeReadings(place: string): string[] {
  const typed = place.trim().replace(/\s+/g, ' ');
  if (!typed || typed.includes(',')) return [typed];
  const words = typed.split(' ');
  const out = [typed];
  for (let i = words.length - 1; i >= 1 && out.length < 4; i--)
    out.push(`${words.slice(0, i).join(' ')}, ${words.slice(i).join(' ')}`);
  return out;
}

/** Open-Meteo's forecast, read into ours. Null when the reply is not the shape we know. */
export function readForecast(place: string, raw: unknown): Weather | null {
  const d = rec(raw);
  const cur = rec(d.current);
  const hourly = rec(d.hourly);
  const daily = rec(d.daily);
  const temp = num(cur.temperature_2m);
  const feels = num(cur.apparent_temperature);
  const wind = num(cur.wind_speed_10m);
  const at = typeof cur.time === 'string' ? cur.time : null;
  const high = num(list(daily.temperature_2m_max)[0]);
  const low = num(list(daily.temperature_2m_min)[0]);
  const times = list(hourly.time);
  const temps = list(hourly.temperature_2m);
  if (temp === null || feels === null || wind === null || !at || high === null || low === null) return null;
  const from = Math.max(
    0,
    times.findIndex((t) => typeof t === 'string' && t >= `${at.slice(0, 13)}:00`),
  );
  const hours: WeatherPoint[] = [];
  for (let i = from; i < times.length && hours.length < 12; i++) {
    const t = times[i];
    const v = num(temps[i]);
    if (typeof t === 'string' && v !== null) hours.push({ at: t, temp: r1(v) });
  }
  if (hours.length < 5) return null;
  const code = num(cur.weather_code);
  const rain = num(list(daily.precipitation_probability_max)[0]);
  return {
    place,
    now: {
      temp: r1(temp),
      feelsLike: r1(feels),
      conditions: (code !== null && WMO[code]) || 'Conditions unknown',
      windKmh: Math.round(wind),
      windFrom: num(cur.wind_direction_10m) === null ? '' : compass(cur.wind_direction_10m as number),
    },
    today: {
      high: r1(high),
      low: r1(low),
      rainChance: rain === null ? 0 : Math.min(1, Math.max(0, rain / 100)),
    },
    hours,
    asOf: at,
  };
}

/** The weather lookup. One instance holds the cache and the breaker. */
export class WeatherLookup {
  private readonly cache = new Map<string, { at: number; value: Weather }>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly breaker: CircuitBreaker;
  private readonly timeoutMs: number;

  constructor(d: WeatherDeps = {}) {
    this.fetchImpl = d.fetchImpl ?? ((i, o) => fetch(i, o));
    this.now = d.now ?? Date.now;
    this.breaker = d.breaker ?? new CircuitBreaker();
    this.timeoutMs = d.timeoutMs ?? 3000;
  }

  private get<T>(url: string, signal?: AbortSignal): Promise<T> {
    return guarded(
      {
        key: 'open-meteo',
        breaker: this.breaker,
        timeoutMs: this.timeoutMs,
        retry: { maxAttempts: 2, baseMs: 150, capMs: 400 },
        ...(signal && { signal }),
      },
      async (sig) => {
        const res = await this.fetchImpl(url, {
          headers: { accept: 'application/json', 'user-agent': 'NVX-Ancile' },
          redirect: 'error',
          signal: sig,
        });
        if (!res.ok) throw Object.assign(new Error(`open-meteo ${res.status}`), { status: res.status });
        return (await res.json()) as T;
      },
    );
  }

  /** The weather for a place, from the cache when it is under ten minutes old. Throws a `LookupError` only. */
  async lookup(place: string, signal?: AbortSignal): Promise<Weather> {
    const key = place.trim().toLowerCase().replace(/\s+/g, ' ');
    const kept = this.cache.get(key);
    if (kept && this.now() - kept.at < WEATHER_CACHE_MS) return kept.value;
    const name = place.split(',')[0]?.trim() ?? '';
    if (!name) throw new LookupError('not_found', 'Say which place, like “weather in Melbourne”.');
    try {
      // The geocoder takes a name, not a sentence: "Hobart Tasmania" is tried as written, then as "Hobart, Tasmania"
      // (the trailing words as the region), so any place a person or a model writes is found without a list of places.
      let spot: ReturnType<typeof pickPlace> = null;
      for (const typed of placeReadings(place)) {
        const found = await this.get<unknown>(
          `${GEOCODE}?${new URLSearchParams({
            name: typed.split(',')[0]?.trim() ?? typed,
            count: '10',
            language: 'en',
            format: 'json',
          })}`,
          signal,
        );
        spot = pickPlace(list(rec(found).results), typed);
        if (spot) break;
      }
      if (!spot)
        throw new LookupError(
          'not_found',
          `I could not find a place called “${place}”. Check the spelling, or add the country, like “weather in Paris, France”.`,
        );
      const fc = await this.get<unknown>(
        `${FORECAST}?${new URLSearchParams({
          latitude: String(spot.lat),
          longitude: String(spot.lon),
          current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m',
          hourly: 'temperature_2m',
          daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
          timezone: 'auto',
          forecast_days: '2',
          wind_speed_unit: 'kmh',
          temperature_unit: 'celsius',
        })}`,
        signal,
      );
      const value = readForecast(spot.name, fc);
      if (!value) throw down();
      this.cache.set(key, { at: this.now(), value });
      if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value as string);
      return value;
    } catch (err) {
      if (err instanceof LookupError) throw err;
      throw down();
    }
  }
}
