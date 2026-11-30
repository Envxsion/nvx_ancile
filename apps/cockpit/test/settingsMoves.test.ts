/**
 * SK1: what a person already set arrives where it lives now, unchanged. A settings file from 0.1 (the first
 * export format) and a browser that last ran 0.2 before the one-home pass both load into the same rows, with
 * their own choices kept and the new rows at their defaults.
 */
import { DEFAULT_PREFERENCES, keepDevicePrefs, Preferences, withoutDevicePrefs } from '@nvx/contracts/prefs';
import { entryForPref, migrateValue } from '@nvx/contracts/settings-registry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migratePrefs } from '../src/state/prefs';

/** A 0.1 export: the theme was one word, performance had two words, and the layout carried a dead rail key. */
const FILE_0_1 = {
  version: 1,
  appearance: { theme: 'dark', accent: 'iris', zoom: 1.1, grain: true },
  layout: { rail: true, density: 'compact', railWidth: 260 },
  reading: { size: 17, citations: 'hover' },
  composer: { send: 'mod-enter' },
  notifications: { dnd: true },
  advanced: { performance: 'lite', hints: false },
};

describe('a settings file from 0.1', () => {
  const parsed = Preferences.parse(FILE_0_1);

  it('keeps every choice the file made', () => {
    expect(parsed.appearance.accent).toBe('iris');
    expect(parsed.appearance.grain).toBe(true);
    expect(parsed.layout.density).toBe('compact');
    expect(parsed.reading.size).toBe(17);
    expect(parsed.reading.citations).toBe('hover');
    expect(parsed.composer.send).toBe('mod-enter');
    expect(parsed.notifications.dnd).toBe(true);
    expect(parsed.advanced.hints).toBe(false);
  });

  it('turns the one theme word into the World, and the old Effects word into the new one', () => {
    expect(parsed.appearance.world).toBe('night');
    expect('theme' in parsed.appearance).toBe(false);
    expect(parsed.advanced.performance).toBe('performance');
    // Core reads the same old word the same way.
    expect(migrateValue('advanced.performance', 'lite')).toBe('performance');
  });

  it('drops the dead rail key and gives the rows the file never knew their defaults', () => {
    expect('rail' in parsed.layout).toBe(false);
    expect(parsed.appearance.schedule).toEqual(DEFAULT_PREFERENCES.appearance.schedule);
    expect(parsed.reading.width).toBe(DEFAULT_PREFERENCES.reading.width);
    expect(parsed.accessibility).toEqual(DEFAULT_PREFERENCES.accessibility);
  });

  it('never brings device-only settings: this device keeps its own', () => {
    const mine = Preferences.parse({
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, zoom: 0.9 },
      layout: { ...DEFAULT_PREFERENCES.layout, railWidth: 300 },
    });
    const merged = keepDevicePrefs(parsed, mine);
    expect(merged.appearance.zoom).toBe(0.9);
    expect(merged.layout.railWidth).toBe(300);
    expect(merged.appearance.accent).toBe('iris');
    // And what it exports carries none of them.
    expect(withoutDevicePrefs(parsed).appearance).not.toHaveProperty('zoom');
  });

  it('puts every value it brings in a row that exists', () => {
    for (const [group, values] of Object.entries(parsed)) {
      if (group === 'version' || typeof values !== 'object' || values === null) continue;
      for (const key of Object.keys(values as Record<string, unknown>)) {
        const path = `${group}.${key}`;
        // A few preferences are one row of several leaves (the schedule, the status bar lamps).
        const row =
          entryForPref(path) ??
          entryForPref(
            `${path}.${Object.keys((values as unknown as Record<string, Record<string, unknown>>)[key] ?? {})[0]}`,
          );
        expect(row, path).toBeDefined();
      }
    }
  });
});

describe('a browser that last ran 0.2 before the one-home pass', () => {
  beforeEach(() => {
    localStorage.setItem('ancile.copyFormat', 'markdown');
    localStorage.setItem('nvx.ancile.teamwork', 'panel');
  });
  afterEach(() => localStorage.clear());

  const STORED_V3 = {
    prefs: {
      appearance: { theme: 'light', grain: true, accent: 'jade' },
      reading: { size: 16 },
      advanced: { performance: 'full' },
    },
    changedAt: 1_700_000_000_000,
  };

  it('brings its saved values forward once, and keeps what was chosen', () => {
    const next = migratePrefs(structuredClone(STORED_V3), 3) as {
      prefs: Record<string, Record<string, unknown>>;
    };
    const parsed = Preferences.parse(next.prefs);
    expect(parsed.appearance.world).toBe('day');
    expect(parsed.appearance.grain).toBe(true);
    expect(parsed.appearance.accent).toBe('jade');
    expect(parsed.reading.size).toBe(16);
    expect(parsed.advanced.performance).toBe('beautiful');
  });

  it('takes the hidden copy format and teamwork display into their rows when they were not set', () => {
    const old = { prefs: { reading: { size: 16 } } };
    const next = migratePrefs(structuredClone(old), 2) as { prefs: { reading: Record<string, unknown> } };
    expect(next.prefs.reading.copyFormat).toBe('markdown');
    expect(next.prefs.reading.teamwork).toBe('panel');
    expect(next.prefs.reading.size).toBe(16);
  });

  it('leaves a copy that is already current exactly as it is', () => {
    const current = { prefs: Preferences.parse({ appearance: { world: 'night' } }), changedAt: 5 };
    expect(migratePrefs(structuredClone(current), 4)).toEqual(current);
  });

  it('has the new rows at their defaults: no job choice is invented', () => {
    const parsed = Preferences.parse(
      (migratePrefs(structuredClone(STORED_V3), 3) as { prefs: unknown }).prefs,
    );
    // The job choices live in Core, not in Preferences; nothing here can name one.
    expect(JSON.stringify(parsed)).not.toMatch(/jobs?\./);
  });
});
