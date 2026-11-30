/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups: the weather as views and as a card in the bar
 *  Ref      |  K5 · DI3b views · DI3c rung 1 · CMP1 (compose, later)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Make `lookup.weather {place}` a view like Ancile's own
 *           |  (so a surface can name it and Core fills its data when
 *           |  it is drawn), tell Keystone which words name it, and
 *           |  open it for a question in the bar with no model.
 *  How      |  Two views over the same cached lookup: `lookup.weather`
 *           |  (figures: now with the next hours as its trend, high,
 *           |  low, rain chance) and `lookup.weather_hours` (a chart of
 *           |  the next 12 hours). `open` looks the place up first (the
 *           |  cache is warm for the surfaces that follow), refuses in a
 *           |  private notebook and when `lookups.online` is off, and
 *           |  turns a place not found or a service that is down into a
 *           |  plain line, never a crash.
 *  Note     |  THE SEAM: `toSurfaces` is the one function that says what
 *           |  is drawn. Today it is figures plus a chart. When CMP1's
 *           |  `compose` kind lands, return one compose card here and
 *           |  nothing else changes.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type CheckedSurface,
  type KeystoneViewDecl,
  type Surface,
  type SurfaceCheck,
  type ViewData,
  WEATHER,
  WEATHER_DEFS,
  WEATHER_HOURS,
} from '@nvx/contracts';
import type { ViewOpened, ViewOpenRequest, ViewSaid } from '../keystone/views';
import type { ViewRunner } from '../surfaces/views/registry';
import { LookupError, type Weather, type WeatherLookup } from './weather';

export const OPEN_METEO = 'Open-Meteo';
// The definitions are shared with the Cockpit, which checks and draws the same views (contracts/lookup-views.ts).
export { WEATHER, WEATHER_DEFS, WEATHER_HOURS };

/** What the lookup may do for a scope: `off` is the setting, `private` is the notebook. */
export type LookupGate = (scope: {
  notebookId: string | null;
  threadId: string | null;
}) => Promise<'ok' | 'off' | 'private'>;

const SAY = {
  off: 'Online lookups are off, so nothing was sent to look up the weather. Turn them on in Settings, Privacy, then ask again.',
  private:
    'This notebook is private, so nothing was sent to look up the weather. Ask from a notebook that is not private.',
} as const;

/** The data a view draws, from one reading. Pure. */
export function figuresOf(w: Weather): ViewData {
  return {
    shape: 'figures',
    items: [
      {
        id: 'now',
        label: 'Now (°C)',
        value: w.now.temp,
        format: 'number',
        trend: w.hours.map((h) => h.temp),
      },
      { id: 'high', label: 'High today (°C)', value: w.today.high, format: 'number' },
      { id: 'low', label: 'Low today (°C)', value: w.today.low, format: 'number' },
      { id: 'rain', label: 'Rain chance today', value: w.today.rainChance, format: 'percent' },
    ],
  };
}

export function hoursOf(w: Weather): ViewData {
  return {
    shape: 'series',
    x: { label: 'Hour', kind: 'time' },
    y: { label: 'Temperature (°C)', format: 'number' },
    series: [{ id: 'temp', label: 'Temperature', points: w.hours.map((h) => ({ x: h.at, y: h.temp })) }],
  };
}

const refused = (why: 'off' | 'private'): AncileError =>
  new AncileError({
    code: why === 'off' ? 'surface.lookup_off' : 'surface.lookup_private',
    title: why === 'off' ? 'Online lookups are off' : 'This notebook is private',
    hint: SAY[why],
    status: 403,
    errorClass: 'permanent',
  });

const lookupFailed = (e: LookupError): AncileError =>
  new AncileError({
    code: e.kind === 'not_found' ? 'surface.lookup_not_found' : 'surface.lookup_down',
    title: e.kind === 'not_found' ? 'That place was not found' : 'The weather service did not answer',
    hint: e.say,
    status: e.kind === 'not_found' ? 404 : 502,
    errorClass: e.kind === 'not_found' ? 'permanent' : 'transient',
  });

/** The registry's queries: the same cached lookup, behind the same privacy gate. */
export function weatherRunners(weather: WeatherLookup, gate: LookupGate): Record<string, ViewRunner> {
  const run =
    (draw: (w: Weather) => ViewData): ViewRunner =>
    async (q, ctx) => {
      const g = await gate({ notebookId: ctx.notebookId, threadId: ctx.threadId });
      if (g !== 'ok') throw refused(g);
      try {
        return draw(await weather.lookup(String(q.place), ctx.signal));
      } catch (err) {
        throw err instanceof LookupError ? lookupFailed(err) : err;
      }
    };
  return { [WEATHER]: run(figuresOf), [WEATHER_HOURS]: run(hoursOf) };
}

/** What Keystone reads to offer the row: the words that name the lookup, and where its data is from. */
export const WEATHER_DECL: KeystoneViewDecl = {
  id: WEATHER,
  title: 'Weather',
  from: OPEN_METEO,
  phrases: ['weather'],
  params: {
    defaults: {},
    label: 'Weather in {place}',
    capture: {
      param: 'place',
      words: 5,
      patterns: [
        'weather in {x}',
        'weather for {x}',
        'weather at {x}',
        'weather like in {x}',
        'weather forecast for {x}',
        'weather forecast in {x}',
        'forecast for {x}',
        'forecast in {x}',
        'is it raining in {x}',
        'is it snowing in {x}',
        'is it going to rain in {x}',
        'will it rain in {x}',
        'temperature in {x}',
        'how hot is it in {x}',
        'how cold is it in {x}',
        'weather {x}',
        '{x} weather',
      ],
    },
  },
};

/**
 * THE SEAM. What is drawn for a place: figures, then a chart of the hours. When `compose` lands, this returns one
 * card (heading, the figures as stats, the hours as an inline chart) and the rest of this file stays as it is.
 */
export function toSurfaces(place: string): { kind: string; spec: Record<string, unknown> }[] {
  return [
    { kind: 'figures', spec: { view: WEATHER, params: { place } } },
    { kind: 'chart', spec: { view: WEATHER_HOURS, params: { place }, question: 'trend' } },
  ];
}

/** The line under the card: conditions, then where it is from and that no model was asked. */
export function weatherLine(w: Weather, noModel = true): string {
  const wind = `wind ${w.now.windKmh} km/h${w.now.windFrom ? ` ${w.now.windFrom}` : ''}`;
  return `${w.place}: ${w.now.conditions}, feels like ${Math.round(w.now.feelsLike)}°C, ${wind}. From ${OPEN_METEO}.${noModel ? ' No model asked.' : ''}`;
}

export interface WeatherHostDeps {
  weather: WeatherLookup;
  gate: LookupGate;
  /** The checker every surface passes, with the view registry as its lookup. */
  check: (call: unknown) => SurfaceCheck;
  /** Store a checked surface (source ancile, in no thread). */
  store: (call: CheckedSurface, scope: ViewOpenRequest['scope']) => Promise<Surface>;
}

/** Open the weather for a question in the bar: the cards, or one plain line saying why not. Never throws. */
export async function openWeather(
  d: WeatherHostDeps,
  req: ViewOpenRequest,
): Promise<ViewOpened | ViewSaid | null> {
  const place = String(req.params.place ?? '').trim();
  if (!place) return null;
  const g = await d.gate(req.scope).catch(() => 'private' as const);
  if (g !== 'ok') return { say: SAY[g] };
  let w: Weather;
  try {
    w = await d.weather.lookup(place);
  } catch (err) {
    return {
      say: err instanceof LookupError ? err.say : 'The weather could not be read. Try again in a minute.',
    };
  }
  const made: Surface[] = [];
  for (const call of toSurfaces(place)) {
    const checked = d.check(call);
    if (!checked.ok) return null;
    made.push(await d.store(checked.call, req.scope));
  }
  const [first, ...more] = made;
  return first ? { surface: first, more, line: weatherLine(w, !req.byModel) } : null;
}
