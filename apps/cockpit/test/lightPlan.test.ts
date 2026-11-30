/**
 * ------------------------------------------------------------------
 *  Title    |  What the choice comes to, and the first paint
 *  Ref      |  ST1 §13 (ST1e) · ST1e A1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The world, the schedule and the themes come to one plan;
 *           |  the times read in the person's clock format; and the
 *           |  inline boot script (which cannot import anything) makes
 *           |  the same choice as the TypeScript at every minute of the
 *           |  day, in every kind of schedule.
 * ------------------------------------------------------------------
 */
import { BOOT_SCRIPT, LIGHT_KEY, sideOf, WORLD_KEY, type WorldPlan } from '@nvx/aperture';
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clampDay, clockWords, engineConfig, scheduleWords, themeWord, worldPlan } from '../src/light/plan';
import { migratePrefs } from '../src/state/prefs';

const appearance = (patch: object) => Preferences.parse({ appearance: patch }).appearance;

describe('the plan', () => {
  it('is Day and night by the system for a new person, with Day from 7:00 am to 6:30 pm kept for later', () => {
    const p = worldPlan(DEFAULT_PREFERENCES.appearance, null);
    expect(p).toEqual({ v: 1, mode: 'two', by: 'system', from: 420, to: 1110, day: 'lime', night: 'basalt' });
  });

  it('is the set times for a schedule of times, whatever the sun is', () => {
    const a = appearance({ world: 'schedule', schedule: { by: 'times', from: 360, to: 1200 } });
    expect(worldPlan(a, { from: 400, to: 1000 })).toMatchObject({
      mode: 'two',
      by: 'times',
      from: 360,
      to: 1200,
    });
  });

  it('is sunrise and sunset for the sun, and for the light of the system, when they are known', () => {
    const sun = { from: 368, to: 1192 };
    for (const by of ['sun', 'system'] as const) {
      const a = appearance({ world: 'schedule', schedule: { by, from: 420, to: 1110 } });
      expect(worldPlan(a, sun)).toMatchObject({ by, from: 368, to: 1192 });
      // Until they are known the schedule's own times stand in.
      expect(worldPlan(a, null)).toMatchObject({ by, from: 420, to: 1110 });
    }
  });

  it('keeps one theme as one mode, with its light still following the clock', () => {
    expect(worldPlan(appearance({ world: 'day' }), null).mode).toBe('day');
    expect(worldPlan(appearance({ world: 'night' }), null).mode).toBe('night');
  });

  it('is a view of the old one-word choice for the places that still want one', () => {
    expect(themeWord({ world: 'day' })).toBe('light');
    expect(themeWord({ world: 'night' })).toBe('dark');
    expect(themeWord({ world: 'schedule' })).toBe('system');
  });

  it('gives the light cycle a day of four to twenty hours and the transition as chosen', () => {
    const plan = worldPlan(
      appearance({ world: 'schedule', schedule: { by: 'times', from: 420, to: 430 } }),
      null,
    );
    const cfg = engineConfig(plan, 75);
    expect(cfg).toMatchObject({ mode: 'two', s: 7, tr: 75, dayLook: 'lime', nightLook: 'basalt' });
    expect(cfg.e).toBeCloseTo(11, 6);
    expect(clampDay(7, 18.5)).toEqual({ s: 7, e: 18.5 });
  });
});

describe('a day is between four and twenty hours', () => {
  it('stretches a short one and trims a long one, and keeps the start', () => {
    expect(clampDay(7, 9)).toEqual({ s: 7, e: 11 });
    expect(clampDay(7, 7)).toEqual({ s: 7, e: 11 });
    expect(clampDay(2, 23.5)).toEqual({ s: 2, e: 22 });
    expect(clampDay(7, 18.5)).toEqual({ s: 7, e: 18.5 });
    expect(clampDay(22, 6)).toEqual({ s: 22, e: 6 });
  });
});

describe('times in the person’s own clock format', () => {
  it('says 7:00 am and 6:30 pm on a 12-hour clock', () => {
    expect(clockWords(420, 'en-AU').replace(/\s/g, ' ')).toBe('7:00 am');
    expect(clockWords(1110, 'en-AU').replace(/\s/g, ' ')).toBe('6:30 pm');
    expect(clockWords(0, 'en-AU').replace(/\s/g, ' ')).toBe('12:00 am');
  });

  it('says 07:00 and 18:30 on a 24-hour clock', () => {
    expect(clockWords(420, 'en-GB')).toBe('07:00');
    expect(clockWords(1110, 'en-GB')).toBe('18:30');
  });

  it('writes the schedule as the row says it', () => {
    expect(scheduleWords({ by: 'times', from: 420, to: 1110 }, 'en-AU').replace(/\s/g, ' ')).toBe(
      'Day from 7:00 am to 6:30 pm',
    );
    expect(scheduleWords({ by: 'sun', from: 420, to: 1110 })).toBe('Follow the sun');
    expect(scheduleWords({ by: 'system', from: 420, to: 1110 })).toBe('Follow the system');
  });
});

describe('the boot script decides as the TypeScript does', () => {
  // A stand-in for the page: just what the script touches.
  function run(store: Record<string, string>, minute: number, systemLight: boolean) {
    const attrs: Record<string, string> = {};
    const vars: Record<string, string> = {};
    const root = {
      dataset: attrs,
      style: { setProperty: (k: string, v: string) => (vars[k] = v) },
    };
    const date = new Date(2026, 9, 27, Math.floor(minute / 60), minute % 60);
    const RealDate = Date;
    const fake = class extends RealDate {
      constructor(...a: unknown[]) {
        // With no argument it is the moment the test chose; with one, it is that moment.
        super(a.length ? (a[0] as number) : date.getTime());
      }
      static override now() {
        return date.getTime();
      }
    };
    new Function('document', 'localStorage', 'matchMedia', 'Date', BOOT_SCRIPT)(
      { documentElement: root },
      { getItem: (k: string) => store[k] ?? null },
      () => ({ matches: systemLight }),
      fake,
    );
    return { attrs, vars };
  }
  const plan = (over: Partial<WorldPlan>): WorldPlan => ({
    v: 1,
    mode: 'two',
    by: 'times',
    from: 420,
    to: 1110,
    day: 'lime',
    night: 'basalt',
    ...over,
  });

  for (const over of [
    { by: 'times' as const },
    { by: 'times' as const, from: 1320, to: 300 },
    { by: 'sun' as const, from: 368, to: 1192 },
    { by: 'system' as const },
    { mode: 'day' as const },
    { mode: 'night' as const },
  ])
    it(`agrees at every quarter hour for ${JSON.stringify(over)}`, () => {
      const p = plan(over);
      for (const light of [true, false])
        for (let m = 0; m < 1440; m += 15) {
          const { attrs } = run({ [WORLD_KEY]: JSON.stringify(p) }, m, light);
          const side = sideOf(p, m, light);
          expect(attrs.theme, `${JSON.stringify(over)} at ${m}`).toBe(side);
          expect(attrs.look).toBe(side === 'light' ? 'lime' : 'basalt');
        }
    });

  it('reads the old one-word choice when there is no plan yet, and the system for none', () => {
    expect(run({ 'nvx.ancile.theme': 'dark' }, 700, true).attrs.theme).toBe('dark');
    expect(run({ 'nvx.ancile.theme': 'light' }, 700, false).attrs.theme).toBe('light');
    expect(run({}, 700, true).attrs.theme).toBe('light');
    expect(run({}, 700, false).attrs.theme).toBe('dark');
    // A plan that cannot be read is no plan.
    expect(run({ [WORLD_KEY]: '{nope' }, 700, false).attrs.theme).toBe('dark');
  });

  describe('inside a handover', () => {
    // The script reads the clock it is given: 17:40, so two minutes ago is fresh and an hour ago is not.
    const AT = new Date(2026, 9, 27, 17, 38).getTime();
    let store: Record<string, string>;
    beforeEach(() => {
      store = { [WORLD_KEY]: JSON.stringify(plan({})) };
    });
    afterEach(() => {
      store = {};
    });

    it('replays the surfaces the light cycle had reached, for the same side, if they are fresh', () => {
      store[LIGHT_KEY] = JSON.stringify({ at: AT, side: 'light', vars: { '--surface': 'rgb(1 2 3)' } });
      expect(run(store, 17 * 60 + 40, true).vars['--surface']).toBe('rgb(1 2 3)');
    });

    it('does not replay them for the other side, or when they are old', () => {
      store[LIGHT_KEY] = JSON.stringify({ at: AT, side: 'dark', vars: { '--surface': 'rgb(1 2 3)' } });
      expect(run(store, 17 * 60 + 40, true).vars['--surface']).toBeUndefined();
      store[LIGHT_KEY] = JSON.stringify({ at: AT - 3_600_000, side: 'light', vars: { '--surface': 'x' } });
      expect(run(store, 17 * 60 + 40, true).vars['--surface']).toBeUndefined();
    });
  });
});

describe('a person’s stored theme word, through migratePrefs', () => {
  const stored = (theme: string, more: object = {}) => ({
    prefs: { appearance: { theme, zoom: 1.2, accent: 'jade', ...more }, layout: { density: 'compact' } },
    changedAt: 7,
  });
  const world = (s: unknown) => (s as { prefs: { appearance: Record<string, unknown> } }).prefs.appearance;

  it('turns light into the Day theme alone, dark into the Night theme alone, system into Day and night by the system', () => {
    expect(world(migratePrefs(stored('light'), 3))).toMatchObject({
      world: 'day',
      zoom: 1.2,
      accent: 'jade',
    });
    expect(world(migratePrefs(stored('dark'), 3))).toMatchObject({ world: 'night' });
    expect(world(migratePrefs(stored('system'), 2))).toMatchObject({
      world: 'schedule',
      schedule: { by: 'system' },
    });
  });

  it('drops the old word, keeps everything beside it, and leaves a current store alone', () => {
    const out = migratePrefs(stored('dark'), 3) as {
      prefs: { appearance: object; layout: object };
      changedAt: number;
    };
    expect('theme' in out.prefs.appearance).toBe(false);
    expect(out.prefs.layout).toEqual({ density: 'compact' });
    expect(out.changedAt).toBe(7);
    const now = stored('dark', { world: 'night' });
    expect(migratePrefs(now, 4)).toBe(now);
  });

  it('loses no value when a store has no theme, or one it does not know', () => {
    const none = { prefs: { appearance: { zoom: 1.1 } } };
    expect(migratePrefs(none, 3)).toBe(none);
    expect(world(migratePrefs(stored('sepia'), 3))).toMatchObject({ zoom: 1.2 });
  });
});
