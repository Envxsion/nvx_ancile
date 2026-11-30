/**
 * ------------------------------------------------------------------
 *  Title    |  The world on screen
 *  Ref      |  ST1 §13 (ST1e) · ST1e A1, D
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  startWorld() keeps <html> right for the choice and the
 *           |  time: a choice applies at once, the schedule's flip
 *           |  comes with the one minute tick, the system's change is
 *           |  followed, the plan the next first paint reads is kept,
 *           |  and it holds no timer of its own. In jsdom the light
 *           |  cycle cannot start (there is no style sheet to read a
 *           |  theme from), so this is the plain path every window
 *           |  without it takes: a quiet fade at an idle moment.
 * ------------------------------------------------------------------
 */
import { WORLD_KEY } from '@nvx/aperture';
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startWorld } from '../src/light/world';
import { usePrefs } from '../src/state/prefs';

const root = () => document.documentElement;

function mockSystem(light: boolean) {
  const listeners = new Set<() => void>();
  let now = light;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('prefers-color-scheme: light') ? now : false;
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
  return {
    set(v: boolean) {
      now = v;
      for (const l of [...listeners]) l();
    },
  };
}

const choose = (appearance: Partial<typeof DEFAULT_PREFERENCES.appearance>) =>
  usePrefs.setState((s) => ({
    prefs: { ...s.prefs, appearance: { ...s.prefs.appearance, ...appearance } },
  }));

let stop: () => void = () => undefined;
// The light cycle is a lazy chunk. Load it once, up front, so its import settles on a microtask in every
// test: a module that takes real time to load under a busy suite would otherwise land in the middle of
// the fake ten minutes and be counted as a timer at rest.
beforeAll(async () => {
  await import('../src/light/runner');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 9, 27, 12, 0, 30));
  // The ambient clock sleeps in a window that has been out of focus for half a minute; this one is in use.
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  for (const a of [...root().attributes]) if (a.name.startsWith('data-')) root().removeAttribute(a.name);
  root().dataset.theme = 'dark';
  root().dataset.look = 'basalt';
  root().dataset.motion = 'full';
  localStorage.clear();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a choice', () => {
  it('puts the Day theme all day on screen at once, and the Night theme', () => {
    mockSystem(false);
    choose({ world: 'day' });
    stop = startWorld();
    expect(root().dataset.theme).toBe('light');
    expect(root().dataset.look).toBe('lime');
    choose({ world: 'night' });
    expect(root().dataset.theme).toBe('dark');
    expect(root().dataset.look).toBe('basalt');
  });

  it('fades when a person changes it: a quiet 140 ms with Reduced motion, 520 ms otherwise', () => {
    mockSystem(true);
    choose({ world: 'day' });
    stop = startWorld();
    choose({ world: 'night' });
    expect(root().hasAttribute('data-theme-switching')).toBe(true);
    vi.advanceTimersByTime(521);
    expect(root().hasAttribute('data-theme-switching')).toBe(false);
    root().dataset.motion = 'reduced';
    choose({ world: 'day' });
    vi.advanceTimersByTime(141);
    expect(root().hasAttribute('data-theme-switching')).toBe(false);
  });

  it('keeps the plan the next first paint reads, with the times and the themes', () => {
    mockSystem(true);
    choose({ world: 'schedule', schedule: { by: 'times', from: 360, to: 1200 } });
    stop = startWorld();
    const plan = JSON.parse(localStorage.getItem(WORLD_KEY) ?? 'null');
    expect(plan).toMatchObject({
      v: 1,
      mode: 'two',
      by: 'times',
      from: 360,
      to: 1200,
      day: 'lime',
      night: 'basalt',
    });
    choose({ world: 'night' });
    expect(JSON.parse(localStorage.getItem(WORLD_KEY) ?? 'null')).toMatchObject({ mode: 'night' });
  });
});

describe('the schedule', () => {
  it('is Day at noon and Night in the evening, and changes with the minute tick after the flip time', () => {
    mockSystem(true);
    choose({ world: 'schedule', schedule: { by: 'times', from: 420, to: 1110 } });
    stop = startWorld();
    expect(root().dataset.theme).toBe('light');
    vi.setSystemTime(new Date(2026, 9, 27, 18, 29, 50));
    vi.advanceTimersByTime(60_000);
    expect(root().dataset.theme).toBe('dark');
    vi.setSystemTime(new Date(2026, 9, 28, 6, 59, 50));
    vi.advanceTimersByTime(60_000);
    expect(root().dataset.theme).toBe('light');
  });

  it('starts in the right theme when started in the evening', () => {
    mockSystem(true);
    vi.setSystemTime(new Date(2026, 9, 27, 21, 0, 0));
    choose({ world: 'schedule', schedule: { by: 'times', from: 420, to: 1110 } });
    stop = startWorld();
    expect(root().dataset.theme).toBe('dark');
  });

  it('follows the system, and its change when it comes', () => {
    const sys = mockSystem(true);
    stop = startWorld();
    expect(root().dataset.theme).toBe('light');
    sys.set(false);
    expect(root().dataset.theme).toBe('dark');
    sys.set(true);
    expect(root().dataset.theme).toBe('light');
  });

  it('does not follow the system when the choice is something else', () => {
    const sys = mockSystem(true);
    choose({ world: 'schedule', schedule: { by: 'times', from: 420, to: 1110 } });
    stop = startWorld();
    sys.set(false);
    expect(root().dataset.theme).toBe('light');
  });
});

describe('at rest', () => {
  it('holds one timer, the ambient clock’s, once the light has been asked for, and none once stopped', async () => {
    mockSystem(true);
    stop = startWorld();
    // The idle callback that loads the light cycle is a browser task; here it is a short timer, and it runs once.
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    stop = () => undefined;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('arms no timer shorter than a minute once it has settled, over ten minutes', async () => {
    mockSystem(true);
    stop = startWorld();
    await vi.advanceTimersByTimeAsync(1000);
    const delays: { d: number; at: string }[] = [];
    const real = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, d?: number, ...rest: unknown[]) => {
      delays.push({ d: d ?? 0, at: new Error().stack ?? '' });
      return real(fn, d, ...rest);
    }) as typeof setTimeout;
    try {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    } finally {
      globalThis.setTimeout = real;
    }
    expect(delays.length).toBeGreaterThanOrEqual(9);
    for (const { d, at } of delays) expect(d, at).toBeGreaterThanOrEqual(59_000);
    expect(vi.getTimerCount()).toBe(1);
  });
});
