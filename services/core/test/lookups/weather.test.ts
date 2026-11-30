/**
 * ------------------------------------------------------------------
 *  Title    |  K5: the weather in the bar, on recorded replies
 *  Ref      |  K5 · lookups/weather.ts, lookups/weatherViews.ts, wiring/k5.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A place is found and drawn with no model; a place not
 *           |  found and a service that is down give one plain line;
 *           |  the answer is cached ten minutes; a private notebook and
 *           |  the setting `lookups.online` both stop it before any
 *           |  call; the bar's real answer path emits the cards first
 *           |  and never reaches a model.
 *  How      |  Recorded Open-Meteo replies (below) through a fake
 *           |  fetch. The cards go through the real checker and the
 *           |  real view registry. Nothing touches the network.
 * ------------------------------------------------------------------
 */

import { checkSurface, KeystoneAnswerEvent, matchView, type Surface } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { keystoneAnswers } from '../../src/keystone/answer';
import { KeystoneSurfaces } from '../../src/keystone/surfaceAnswer';
import { LookupError, WEATHER_CACHE_MS, WeatherLookup } from '../../src/lookups/weather';
import { openWeather, WEATHER_DECL, WEATHER_DEFS, weatherRunners } from '../../src/lookups/weatherViews';
import { registryActions } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { ViewRegistry } from '../../src/surfaces/views/registry';

/** A recorded geocoder reply for "Melbourne" (trimmed to the fields we read). */
const GEO = {
  results: [
    {
      id: 2158177,
      name: 'Melbourne',
      latitude: -37.814,
      longitude: 144.96332,
      country: 'Australia',
      country_code: 'AU',
      admin1: 'Victoria',
    },
    {
      id: 4163971,
      name: 'Melbourne',
      latitude: 28.08363,
      longitude: -80.60811,
      country: 'United States',
      country_code: 'US',
      admin1: 'Florida',
    },
  ],
};
const hourly = (from: number) => ({
  time: Array.from({ length: 48 }, (_, i) =>
    `2026-11-25T${String(i % 24).padStart(2, '0')}:00`.replace(
      /^2026-11-25/,
      i < 24 ? '2026-11-25' : '2026-11-26',
    ),
  ),
  temperature_2m: Array.from({ length: 48 }, (_, i) => from + Math.round(5 * Math.sin(i / 4))),
});
/** A recorded forecast reply for Melbourne at 2 pm local. */
const FORECAST = {
  timezone: 'Australia/Melbourne',
  current: {
    time: '2026-11-25T14:00',
    temperature_2m: 19.4,
    apparent_temperature: 17.1,
    weather_code: 2,
    wind_speed_10m: 14.2,
    wind_direction_10m: 225,
  },
  hourly: hourly(17),
  daily: {
    time: ['2026-11-25', '2026-11-26'],
    temperature_2m_max: [22.3, 24],
    temperature_2m_min: [11.2, 12],
    precipitation_probability_max: [20, 40],
  },
};

/** The real in-memory store makes the real stored shape, so the stream's events parse as they would in Core. */
const mem = new MemorySurfaceStore();
const keep = (call: { kind: string; spec: unknown }): Promise<Surface> =>
  mem.create({
    workspaceId: 'wsp_x',
    threadId: null,
    notebookId: null,
    runId: null,
    callId: null,
    kind: call.kind as Surface['kind'],
    spec: call.spec as Record<string, unknown>,
    source: 'ancile',
    private: false,
    tainted: false,
    wait: false,
    deadline: null,
  });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function lookup(handler: (url: string) => Response, clock = { t: 1_000_000 }) {
  const urls: string[] = [];
  const weather = new WeatherLookup({
    fetchImpl: (async (u: string | URL | Request) => {
      urls.push(String(u));
      return handler(String(u));
    }) as typeof fetch,
    now: () => clock.t,
    timeoutMs: 500,
  });
  return { weather, urls, clock };
}

const ok = (url: string) => (url.includes('geocoding') ? json(GEO) : json(FORECAST));

describe('the weather lookup', () => {
  it('finds the place and reads now, today, the next 12 hours and the rain chance (metric)', async () => {
    const { weather, urls } = lookup(ok);
    const w = await weather.lookup('Melbourne');
    expect(w.place).toBe('Melbourne, Victoria, Australia');
    expect(w.now).toEqual({
      temp: 19.4,
      feelsLike: 17.1,
      conditions: 'Partly cloudy',
      windKmh: 14,
      windFrom: 'SW',
    });
    expect(w.today).toEqual({ high: 22.3, low: 11.2, rainChance: 0.2 });
    expect(w.hours).toHaveLength(12);
    expect(w.hours[0]?.at).toBe('2026-11-25T14:00');
    // Only the place name goes to the geocoder; the forecast asks for metric.
    expect(urls[0]).toContain('name=Melbourne');
    expect(urls[1]).toContain('temperature_unit=celsius');
    expect(urls[1]).toContain('wind_speed_unit=kmh');
  });

  it('takes the country after a comma ("Melbourne, United States")', async () => {
    const { weather } = lookup(ok);
    expect((await weather.lookup('Melbourne, United States')).place).toBe(
      'Melbourne, Florida, United States',
    );
  });

  it('keeps an answer for ten minutes for each place, and asks again after', async () => {
    const { weather, urls, clock } = lookup(ok);
    await weather.lookup('Melbourne');
    await weather.lookup('melbourne');
    expect(urls).toHaveLength(2);
    clock.t += WEATHER_CACHE_MS + 1;
    await weather.lookup('Melbourne');
    expect(urls).toHaveLength(4);
  });

  it('says a place was not found in one plain line', async () => {
    const { weather } = lookup(() => json({ generationtime_ms: 0.2 }));
    const err = await weather.lookup('Qwxzyland').catch((e) => e);
    expect(err).toBeInstanceOf(LookupError);
    expect(err.kind).toBe('not_found');
    expect(err.say).toContain('Qwxzyland');
  });

  it('says the service is down, after one retry, and never throws anything else', async () => {
    let calls = 0;
    const { weather } = lookup(() => {
      calls++;
      return json({ error: true }, 503);
    });
    const err = await weather.lookup('Melbourne').catch((e) => e);
    expect(err).toBeInstanceOf(LookupError);
    expect(err.kind).toBe('down');
    expect(calls).toBe(2);
    const odd = lookup((u) => (u.includes('geocoding') ? json(GEO) : json({ current: {} })));
    expect(await odd.weather.lookup('Melbourne').catch((e) => e.kind)).toBe('down');
  });
});

describe('the weather as cards', () => {
  const registry = new ViewRegistry();
  for (const d of WEATHER_DEFS) registry.register(d, async () => ({ shape: 'figures', items: [] }));
  const stored: Surface[] = [];
  const deps = (w: WeatherLookup, gate: 'ok' | 'off' | 'private') => ({
    weather: w,
    gate: async () => gate,
    check: (call: unknown) =>
      checkSurface(call, { actions: registryActions, earlier: [], views: registry.lookup }),
    store: async (call: { kind: string; spec: unknown }) => {
      const s = await keep(call);
      stored.push(s);
      return s;
    },
  });
  const req = {
    view: 'lookup.weather',
    params: { place: 'Melbourne' },
    scope: { notebookId: null, threadId: null },
    private: false,
  };

  it('draws figures and a chart of the hours, both accepted by the real checker, with the line that says no model', async () => {
    stored.length = 0;
    const out = await openWeather(deps(lookup(ok).weather, 'ok'), req);
    expect(out && 'surface' in out).toBe(true);
    if (!out || !('surface' in out)) return;
    expect(out.surface.kind).toBe('figures');
    expect(out.more?.[0]?.kind).toBe('chart');
    expect(out.line).toContain('From Open-Meteo. No model asked.');
    expect(out.line).toContain('Partly cloudy');
  });

  it('says why, in one line, when the place is not found or the service is down', async () => {
    const missing = await openWeather(deps(lookup(() => json({})).weather, 'ok'), {
      ...req,
      params: { place: 'Qwxzyland' },
    });
    expect(missing).toMatchObject({ say: expect.stringContaining('Qwxzyland') });
    const dead = await openWeather(deps(lookup(() => json({}, 500)).weather, 'ok'), req);
    expect(dead).toMatchObject({ say: expect.stringContaining('did not answer') });
  });

  it('makes no call at all in a private notebook or with the setting off', async () => {
    const l = lookup(ok);
    expect(await openWeather(deps(l.weather, 'private'), req)).toMatchObject({
      say: expect.stringContaining('private'),
    });
    expect(await openWeather(deps(l.weather, 'off'), req)).toMatchObject({
      say: expect.stringContaining('off'),
    });
    expect(l.urls).toHaveLength(0);
  });

  it('the registry runner (a surface drawing its own data) is refused behind the same gate', async () => {
    const l = lookup(ok);
    const run = weatherRunners(l.weather, async () => 'private')['lookup.weather'];
    await expect(
      run?.({ place: 'Melbourne' }, { notebookId: 'nb', threadId: null } as never, {}),
    ).rejects.toMatchObject({ code: 'surface.lookup_private' });
    expect(l.urls).toHaveLength(0);
    const open = weatherRunners(l.weather, async () => 'ok')['lookup.weather_hours'];
    const data = await open?.({ place: 'Melbourne' }, { notebookId: null, threadId: null } as never, {});
    expect(data).toMatchObject({ shape: 'series' });
  });
});

describe('the bar, through the real answer path', () => {
  it('draws the cards first with zero tokens and never reaches a model; says matches the words people type', async () => {
    const surfaces = new KeystoneSurfaces();
    const registry = new ViewRegistry();
    for (const d of WEATHER_DEFS) registry.register(d, async () => ({ shape: 'figures', items: [] }));
    const l = lookup(ok);
    surfaces.bindViews({
      list: () => [WEATHER_DECL],
      open: (r) =>
        openWeather(
          {
            weather: l.weather,
            gate: async () => 'ok',
            check: (call) =>
              checkSurface(call, { actions: registryActions, earlier: [], views: registry.lookup }),
            store: async (call) => keep(call),
          },
          r,
        ),
    });
    const refuse = () => {
      throw new Error('a model was asked');
    };
    const answers = keystoneAnswers({
      workspaceId: 'wsp_x',
      registry: { chain: refuse, tierOf: refuse } as never,
      gateway: { stream: refuse } as never,
      threads: {} as never,
      isPrivate: async () => false,
      search: { passages: refuse, messages: refuse } as never,
      readNotebook: async () => null,
      readThread: async () => null,
      surfaces,
    });
    const ctl = new AbortController();
    const prepared = await answers.prepare(
      { question: "what's the weather in melbourne?", read: { notebook: false, thread: false } },
      ctl.signal,
    );
    const events: unknown[] = [];
    for await (const e of answers.run(prepared, ctl.signal)) events.push(KeystoneAnswerEvent.parse(e));
    const types = (events as { type: string }[]).map((e) => e.type);
    expect(types).toEqual(['surface_open', 'surface_open', 'surface_done', 'surface_done', 'done']);
    expect(events[0]).toMatchObject({ view: 'lookup.weather', rung: 1 });
    expect((events[0] as { line: string }).line).toContain('No model asked.');
    expect(events[1]).toMatchObject({ also: true });
    expect(events.at(-1)).toMatchObject({ input_tokens: 0, output_tokens: 0, cost_usd: 0 });

    // A place that is not there is one plain line, and still no model.
    const none = lookup(() => json({}));
    const noneAnswers = keystoneAnswers({
      workspaceId: 'wsp_x',
      registry: { chain: refuse, tierOf: refuse } as never,
      gateway: { stream: refuse } as never,
      threads: {} as never,
      isPrivate: async () => false,
      search: { passages: refuse, messages: refuse } as never,
      readNotebook: async () => null,
      readThread: async () => null,
      surfaces: (() => {
        const s = new KeystoneSurfaces();
        s.bindViews({
          list: () => [WEATHER_DECL],
          open: (r) =>
            openWeather(
              {
                weather: none.weather,
                gate: async () => 'ok',
                check: () => ({ ok: false }) as never,
                store: refuse as never,
              },
              r,
            ),
        });
        return s;
      })(),
    });
    const p2 = await noneAnswers.prepare(
      { question: 'weather in Qwxzyland', read: { notebook: false, thread: false } },
      ctl.signal,
    );
    const ev2: { type: string; text?: string }[] = [];
    for await (const e of noneAnswers.run(p2, ctl.signal)) ev2.push(e as never);
    expect(ev2.map((e) => e.type)).toEqual(['delta', 'done']);
    expect(ev2[0]?.text).toContain('Qwxzyland');
  });

  it('the four example phrases each name the weather, and look-alikes do not', () => {
    const m = (t: string) => matchView(t, [WEATHER_DECL])?.params.place ?? null;
    expect(m('weather in Melbourne')).toBe('Melbourne');
    expect(m("what's the weather in melbourne")).toBe('Melbourne');
    expect(m('weather melbourne')).toBe('Melbourne');
    expect(m('is it raining in Sydney?')).toBe('Sydney');
    expect(m('forecast for Paris, France')).toBe('Paris, France');
    expect(m('weather in stoke on trent today')).toBe('Stoke on Trent');
    expect(m('weather in Melbourne tomorrow')).toBeNull();
    expect(m('what is the weather')).toBeNull();
    expect(m('weather here')).toBeNull();
    expect(m('how does weather affect my model choice in a notebook')).toBeNull();
  });
});
