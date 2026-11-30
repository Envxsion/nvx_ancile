/**
 * ------------------------------------------------------------------
 *  Title    |  Follow the sun, without asking where you are
 *  Ref      |  ST1 §13 (ST1e) · ST1e A2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Sunrise and sunset come out right to a couple of
 *           |  minutes at well-known places and dates; the place is
 *           |  the main city of the time zone unless one is set; and
 *           |  nothing in the chain asks the browser where it is or
 *           |  makes a request.
 * ------------------------------------------------------------------
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { cities, cityLabel, findCities, placeFor } from '../src/light/places';
import { PLACES } from '../src/light/places-data';
import { sunTimes } from '../src/light/sun';
import { here } from './tokenCss';

const hm = (h: number, m: number) => h * 60 + m;

describe('sunrise and sunset', () => {
  // Known values (timeanddate.com), as minutes after local midnight, to within three minutes.
  const cases: [
    string,
    number,
    number,
    [number, number, number],
    number,
    [number, number],
    [number, number],
  ][] = [
    ['London, the June solstice', 51.5074, -0.1278, [2026, 6, 21], 60, [4, 43], [21, 21]],
    ['New York, the December solstice', 40.7128, -74.006, [2026, 12, 21], -300, [7, 17], [16, 32]],
    ['Sydney, the December solstice', -33.8688, 151.2093, [2026, 12, 21], 660, [5, 41], [20, 5]],
    // Quito: solar noon is 12:21 by the clock (13.9 minutes of longitude plus 7.4 of the equation of time), the day 12 h 08.
    ['Quito, the March equinox', -0.1807, -78.4678, [2026, 3, 20], -300, [6, 17], [18, 25]],
  ];
  for (const [name, lat, lon, [y, m, d], tz, rise, set] of cases)
    it(`is right to three minutes in ${name}`, () => {
      const got = sunTimes(y, m, d, lat, lon, tz);
      expect(Math.abs((got.rise ?? 0) - hm(...rise)), `sunrise ${got.rise}`).toBeLessThanOrEqual(3);
      expect(Math.abs((got.set ?? 0) - hm(...set)), `sunset ${got.set}`).toBeLessThanOrEqual(3);
    });

  it('gives Melbourne a long evening in late October, with daylight saving in the answer', () => {
    const got = sunTimes(2026, 10, 27, -37.8136, 144.9631, 660);
    expect(got.rise).toBeGreaterThan(hm(5, 50));
    expect(got.rise).toBeLessThan(hm(6, 25));
    expect(got.set).toBeGreaterThan(hm(19, 30));
    expect(got.set).toBeLessThan(hm(20, 10));
    // Without daylight saving the same sun is an hour earlier on the clock.
    const plain = sunTimes(2026, 10, 27, -37.8136, 144.9631, 600);
    expect(Math.round((got.rise ?? 0) - (plain.rise ?? 0))).toBe(60);
  });

  it('says so, with nulls, where the sun does not cross the horizon', () => {
    expect(sunTimes(2026, 12, 21, 69.65, 18.96, 60)).toEqual({ rise: null, set: null });
    expect(sunTimes(2026, 6, 21, 69.65, 18.96, 120)).toEqual({ rise: null, set: null });
  });

  it('keeps sunrise before sunset at ordinary places, every month', () => {
    for (let m = 1; m <= 12; m++) {
      const t = sunTimes(2026, m, 15, 48.85, 2.35, 60);
      expect(t.rise).not.toBeNull();
      expect(t.set).not.toBeNull();
      expect(t.rise as number).toBeLessThan(t.set as number);
    }
  });
});

describe('the place the sun is worked out from', () => {
  it('holds one main city for each time zone the tz database lists', () => {
    expect(cities().size).toBeGreaterThan(400);
    const mel = cities().get('Australia/Melbourne');
    expect(mel?.name).toBe('Melbourne');
    expect(mel?.lat).toBeCloseTo(-37.82, 1);
    expect(mel?.lon).toBeCloseTo(144.97, 1);
    expect(cityLabel(mel as NonNullable<typeof mel>)).toBe('Melbourne, Australia');
  });

  it('is the city of the time zone by default', () => {
    const p = placeFor(null, 'Europe/London');
    expect(p.from).toBe('zone');
    expect(p.name).toBe('London, United Kingdom');
    expect(p.lat).toBeCloseTo(51.51, 1);
  });

  it('knows an older name for a zone, and falls back to the offset for one it does not', () => {
    expect(placeFor(null, 'Asia/Calcutta').name).toContain('Kolkata');
    const lost = placeFor(null, 'Nowhere/Land');
    expect(lost.from).toBe('offset');
    expect(Math.abs(lost.lon)).toBeLessThanOrEqual(180);
  });

  it('prefers a place the person set, and uses it as given', () => {
    const p = placeFor({ lat: 35.68, lon: 139.69, name: 'Tokyo, Japan' }, 'Europe/London');
    expect(p).toEqual({ lat: 35.68, lon: 139.69, name: 'Tokyo, Japan', from: 'set' });
    expect(placeFor({ lat: 1, lon: 2 }, 'Europe/London').name).toBe('1.00, 2.00');
  });

  it('finds a city by what is typed, names that start with it first', () => {
    const found = findCities('mel');
    expect(found[0]?.name).toBe('Melbourne');
    expect(findCities('')).toEqual([]);
    expect(findCities('zzzzzz')).toEqual([]);
  });

  it('is generated data, plain text, with no network in it', () => {
    expect(PLACES.split(';').length).toBe(418);
    const src = readFileSync(here('../src/light/places.ts'), 'utf8');
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|navigator\.geolocation|WebSocket/);
  });
});

describe('no geolocation prompt and no lookup, anywhere in the light cycle', () => {
  it('never mentions geolocation or the network in its code', () => {
    const dir = here('../src/light/');
    const bad: string[] = [];
    for (const f of readdirSync(dir)) {
      if (!/\.tsx?$/.test(f) || f === 'places-data.ts') continue;
      const text = readFileSync(`${dir}/${f}`, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      if (
        /geolocation|getCurrentPosition|watchPosition|\bfetch\(|XMLHttpRequest|sendBeacon|api\.(get|put|post)/.test(
          text,
        )
      )
        bad.push(f);
    }
    expect(bad).toEqual([]);
  });

  it('does not call the geolocation API when the sun is worked out', () => {
    const geo = { getCurrentPosition: vi.fn(), watchPosition: vi.fn() };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    placeFor(null, 'Australia/Melbourne');
    sunTimes(2026, 10, 27, -37.8, 144.9, 660);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });
});
