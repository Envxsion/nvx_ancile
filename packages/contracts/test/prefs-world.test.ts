/**
 * ------------------------------------------------------------------
 *  Title    |  The world, the schedule and the themes
 *  Ref      |  ST1 §13 (ST1e) · spec ST1e
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Today's theme word (system, dark, light) is the new
 *           |  rows, with no lost value; a place for the sun never
 *           |  leaves the device; every row offers only what the
 *           |  schema accepts.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { DAY_LOOKS, LOOKS, NIGHT_LOOKS } from '../src/looks';
import {
  DEFAULT_PREFERENCES,
  DEVICE_PREFS,
  isDevicePref,
  NEVER_SENT,
  Preferences,
  readLegacyTheme,
  TRANSITIONS,
  withoutDevicePrefs,
} from '../src/prefs';
import { entryById, entryForPref, migrateValue, PREF_DEFAULTS } from '../src/settings-registry';

const appearance = (raw: unknown) => Preferences.parse({ appearance: raw }).appearance;

describe('the old theme word becomes the new rows', () => {
  it('reads light as the Day theme alone, dark as the Night theme alone, system as Day and night by the system', () => {
    expect(appearance({ theme: 'light' }).world).toBe('day');
    expect(appearance({ theme: 'dark' }).world).toBe('night');
    const sys = appearance({ theme: 'system' });
    expect(sys.world).toBe('schedule');
    expect(sys.schedule).toEqual({ by: 'system', from: 420, to: 1110 });
  });

  it('keeps every other appearance value beside it', () => {
    const a = appearance({ theme: 'dark', zoom: 1.2, accent: 'jade', contrast: 'high' });
    expect(a.world).toBe('night');
    expect(a.zoom).toBe(1.2);
    expect(a.accent).toBe('jade');
    expect(a.contrast).toBe('high');
  });

  it('keeps the new rows when a file has both, and drops the old word', () => {
    const a = appearance({
      theme: 'dark',
      world: 'schedule',
      schedule: { by: 'times', from: 360, to: 1200 },
    });
    expect(a.world).toBe('schedule');
    expect(a.schedule).toEqual({ by: 'times', from: 360, to: 1200 });
    expect('theme' in a).toBe(false);
  });

  it('is the default a new person gets: Day and night, following the system, Lime plaster and Basalt', () => {
    expect(DEFAULT_PREFERENCES.appearance.world).toBe('schedule');
    expect(DEFAULT_PREFERENCES.appearance.schedule.by).toBe('system');
    expect(DEFAULT_PREFERENCES.appearance.themes).toEqual({ day: 'lime', night: 'basalt' });
    expect(DEFAULT_PREFERENCES.appearance.transition).toBe(60);
    expect(DEFAULT_PREFERENCES.appearance.place).toBeNull();
    expect(PREF_DEFAULTS.appearance.schedule).toEqual({ by: 'system', from: 420, to: 1110 });
  });

  it('never throws on what it does not know', () => {
    expect(readLegacyTheme(undefined)).toBeUndefined();
    expect(readLegacyTheme(null)).toBeNull();
    expect(readLegacyTheme([])).toEqual([]);
    expect(appearance({ theme: 'sepia' }).world).toBe('schedule');
    expect(
      appearance({ world: 'noon', transition: 7, schedule: { by: 'moon', from: -4, to: 99_999 } }),
    ).toMatchObject({
      world: 'schedule',
      transition: 60,
      schedule: { by: 'system', from: 420, to: 1110 },
    });
  });
});

describe('the schedule, the themes, the length and the place', () => {
  it('takes a time of day in minutes, and only a theme that exists', () => {
    expect(appearance({ schedule: { by: 'times', from: 0, to: 1439 } }).schedule).toEqual({
      by: 'times',
      from: 0,
      to: 1439,
    });
    expect(appearance({ themes: { day: 'obsidian', night: 'basalt' } }).themes).toEqual({
      day: 'lime',
      night: 'basalt',
    });
  });

  it('offers the five lengths and nothing between', () => {
    for (const m of TRANSITIONS) expect(appearance({ transition: m }).transition).toBe(m);
    expect(appearance({ transition: 50 }).transition).toBe(60);
    expect(appearance({ transition: 120 }).transition).toBe(60);
  });

  it('lists a Day theme that is a day look and a Night theme that is a night look', () => {
    for (const id of DAY_LOOKS) expect(LOOKS.find((l) => l.id === id)?.world).toBe('day');
    for (const id of NIGHT_LOOKS) expect(LOOKS.find((l) => l.id === id)?.world).toBe('night');
  });

  it('keeps a place on this device and out of Core, even as history', () => {
    expect(isDevicePref('appearance', 'place')).toBe(true);
    expect((NEVER_SENT as readonly string[]).includes('appearance.place')).toBe(true);
    expect((DEVICE_PREFS.appearance as readonly string[]).includes('place')).toBe(true);
    const withPlace = appearance({ place: { lat: -37.81, lon: 144.96, name: 'Melbourne' } });
    expect(withPlace.place).toEqual({ lat: -37.81, lon: 144.96, name: 'Melbourne' });
    const sent = withoutDevicePrefs({ ...DEFAULT_PREFERENCES, appearance: withPlace });
    expect('place' in sent.appearance).toBe(false);
    expect('zoom' in sent.appearance).toBe(false);
    // The row says so too.
    const row = entryForPref('appearance.place');
    expect(row?.id).toBe('look.location');
    expect(row?.content).toBe(true);
    expect(row?.scope).toBe('device');
    expect(row?.risk).toBe('privacy');
  });

  it('refuses a place that is not on Earth', () => {
    expect(appearance({ place: { lat: 120, lon: 0 } }).place).toBeNull();
    expect(appearance({ place: { lat: 0, lon: 200 } }).place).toBeNull();
    expect(appearance({ place: 'Melbourne' }).place).toBeNull();
  });

  it('gives Look five essentials at most: the world, the schedule, the themes, effects and size', () => {
    const essentials = ['look.world', 'look.schedule', 'look.themes', 'look.effects', 'look.size'];
    for (const id of essentials) expect(entryById(id)?.level, id).toBe('essential');
    expect(entryById('look.transition')?.level).toBe('advanced');
    expect(entryById('look.location')?.level).toBe('advanced');
  });
});

describe('Effects is one system (FG1)', () => {
  const parse = (performance: unknown) =>
    Preferences.parse({ advanced: { performance } }).advanced.performance;

  it('folds the two older words into the three modes', () => {
    expect(parse('lite')).toBe('performance');
    expect(parse('full')).toBe('beautiful');
    expect(parse('auto')).toBe('auto');
  });

  it('accepts each mode and defaults to Auto', () => {
    for (const m of ['performance', 'balanced', 'beautiful']) expect(parse(m)).toBe(m);
    expect(DEFAULT_PREFERENCES.advanced.performance).toBe('auto');
  });

  it('migrates a saved word for Core and leaves anything else alone', () => {
    expect(migrateValue('advanced.performance', 'lite')).toBe('performance');
    expect(migrateValue('advanced.performance', 'full')).toBe('beautiful');
    expect(migrateValue('advanced.performance', 'balanced')).toBe('balanced');
    expect(migrateValue('look.size', 'lite')).toBe('lite');
  });

  it('offers Auto and the three modes in the one Effects row', () => {
    const e = entryById('look.effects');
    const values = e?.control.kind === 'choice' ? e.control.options.map((o) => o.value) : [];
    expect(values).toEqual(['auto', 'performance', 'balanced', 'beautiful']);
  });
});
