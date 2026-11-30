/**
 * ------------------------------------------------------------------
 *  Title    |  The world on screen
 *  Ref      |  ST1 §13 (ST1e) · ST1e A1, A2, A6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which theme is on screen, and when it changes. The
 *           |  person's choice is one of three worlds: the Day theme
 *           |  all day, the Night theme all day (either way its light
 *           |  still follows the clock), or Day and night on a
 *           |  schedule that is set times, the sun, or the system.
 *  How      |  startWorld() reads the preferences, keeps a WorldPlan
 *           |  (aperture/theme.ts) for the first paint of the next
 *           |  start, and puts the right theme on <html>. The light
 *           |  cycle (engine.ts, a lazy chunk loaded when the page is
 *           |  idle) then owns the change: eased across a window, the
 *           |  flip made when nothing is held. Until it is in, or where
 *           |  it cannot run (forced colours, safe mode, no style
 *           |  sheet to read), the theme simply changes at the time,
 *           |  in one quiet fade, at an idle moment. One minute tick,
 *           |  the ambient clock's, serves both, and it sleeps while
 *           |  the window is hidden.
 *           |  Six of the eight themes are chunks of their own (TT1).
 *           |  A theme is put on the page before it is named on
 *           |  <html>: render() waits for the plan's two themes, so
 *           |  there is never a frame in the wrong colours, and a
 *           |  theme that will not load leaves the one on screen.
 *  Note     |  The sun is worked out from the person's place or the
 *           |  main city of their time zone: no geolocation prompt and
 *           |  no lookup. A place they set stays on this device.
 * ------------------------------------------------------------------
 */

import {
  fadeMsFor,
  isLookReady,
  loadLooks,
  lookIn,
  showWorld,
  sideOf,
  systemIsLight,
  WORLD_KEY,
  type WorldPlan,
} from '@nvx/aperture';
import type { AppearancePrefs } from '@nvx/contracts/prefs';
import { useProtected } from '../app/protected';
import { safeMode } from '../app/userCss';
import { ambientClock } from '../state/ambient';
import { usePrefs } from '../state/prefs';
import type { Engine, Preview } from './engine';
import { type DayWindow, dateKey, engineConfig, minuteOfDay, placeKey, worldPlan } from './plan';
import { type Rails, watchRails } from './rails';
import type { SunDay } from './runner';

export { clockWords, minuteOfDay, scheduleWords, themeWord } from './plan';

/** The sun's day as the page last worked it out, and what it was worked out for. */
interface SunMemo extends DayWindow {
  date: string;
  key: string;
}

const lazyRunner = () => import('./runner');

/** Today's sunrise and sunset for the choice, with where they were worked out. Lazy: it loads the places table. */
export async function sunFor(
  a: Pick<AppearancePrefs, 'place' | 'schedule'>,
  date: Date = new Date(),
): Promise<SunDay> {
  const { resolveSun } = await lazyRunner();
  return resolveSun(a.place, { from: a.schedule.from, to: a.schedule.to }, date);
}

let ensureEngine: (() => Promise<Engine | null>) | null = null;

/** Play 24 hours of the light in about 20 seconds. Null where the light cycle cannot run. */
export async function previewDay(): Promise<Preview | null> {
  const engine = ensureEngine ? await ensureEngine() : null;
  return engine?.ok ? engine.preview() : null;
}

function stored(): (WorldPlan & { sun?: SunMemo }) | null {
  try {
    const raw = JSON.parse(localStorage.getItem(WORLD_KEY) ?? 'null') as
      | (WorldPlan & { sun?: SunMemo })
      | null;
    return raw && raw.v === 1 ? raw : null;
  } catch {
    return null;
  }
}

type Reason = 'start' | 'tick' | 'choice' | 'system';

/** Keep the theme on <html> right for the choice and the time. Called once from the Runtime. Returns a cleanup. */
export function startWorld(): () => void {
  const root = document.documentElement;
  let a = usePrefs.getState().prefs.appearance;
  let sun: SunMemo | null = stored()?.sun ?? null;
  let engine: Engine | null = null;
  let loading: Promise<Engine | null> | null = null;
  let alive = true;

  /** What holds the light still besides a hand: an open approval, Presentation mode. */
  const outside = (): string | null => {
    if (useProtected.getState().open > 0) return 'approval';
    if (usePrefs.getState().prefs.layout.presentation) return 'presentation';
    return null;
  };
  const rails: Rails = watchRails({ outside });

  const plan = (): WorldPlan => worldPlan(a, sun && sun.key === placeKey(a) ? sun : null);

  const persist = () => {
    try {
      localStorage.setItem(WORLD_KEY, JSON.stringify({ ...plan(), ...(sun ? { sun } : {}) }));
    } catch {
      /* private mode: the first paint falls back to the stored word or the system */
    }
  };

  /** No light cycle: the theme changes at the time, in one quiet fade, and only at an idle moment. */
  const plain = (reason: Reason) => {
    const p = plan();
    const side = sideOf(p, minuteOfDay(), systemIsLight());
    const look = lookIn(p, side);
    if (root.dataset.theme === side && root.dataset.look === look) return;
    if (reason !== 'start' && reason !== 'choice' && (rails.busy() || !rails.idle())) return;
    showWorld(side, look, reason === 'start' ? 0 : fadeMsFor(root.dataset.motion));
  };

  /** The themes this plan wears. Both are needed: the light cycle reads the pair, and the clock may flip to either. */
  const looksOf = (): string[] => {
    const p = plan();
    return [p.day, p.night];
  };
  const ready = () => looksOf().every((id) => isLookReady(id));

  /**
   * Load the plan's themes, then run `then`. A theme that will not load leaves the one on screen; the next
   * change or minute tick asks again.
   */
  const whenReady = (then: () => void) => {
    if (ready()) return then();
    void loadLooks(looksOf()).then(
      () => {
        if (alive && ready()) then();
      },
      () => undefined,
    );
  };

  const render = (reason: Reason) => {
    if (!alive) return;
    persist();
    if (!ready()) return whenReady(() => render(reason === 'tick' ? 'choice' : reason));
    if (engine?.ok) engine.sync(reason);
    else plain(reason);
  };

  const configure = () =>
    whenReady(() => {
      if (engine) engine.configure(engineConfig(plan(), a.transition));
      render('choice');
    });

  /** Work out the sun for today, where the choice or the light needs it. */
  const refreshSun = async () => {
    const now = new Date();
    const key = placeKey(a);
    const times = () => a.schedule.by === 'times';
    if (times() || (sun && sun.date === dateKey(now) && sun.key === key)) return;
    const day = await sunFor(a, now);
    if (!alive || key !== placeKey(a) || times()) return;
    sun = { from: day.from, to: day.to, date: dateKey(now), key };
    configure();
  };

  const lightAllowed = () =>
    !safeMode() &&
    !window.matchMedia('(forced-colors: active)').matches &&
    typeof CSSStyleSheet !== 'undefined';

  const load = (): Promise<Engine | null> => {
    if (engine) return Promise.resolve(engine);
    if (!alive || !lightAllowed()) return Promise.resolve(null);
    loading ??= (async () => {
      try {
        const { createEngine } = await lazyRunner();
        // The light cycle reads both themes off the page, so both must be on it.
        await loadLooks(looksOf());
        if (!alive) return null;
        engine = createEngine(engineConfig(plan(), a.transition), { rails, systemLight: systemIsLight });
        render('start');
        return engine;
      } catch {
        // The light cycle could not start (a chunk that would not load): the plain theme carries on.
        engine = null;
        return null;
      } finally {
        loading = null;
      }
    })();
    return loading;
  };
  ensureEngine = load;

  render('start');
  void refreshSun();
  // Refresh the cached text of the themes in use (it can be older than this build); nothing waits for it.
  void loadLooks(looksOf()).catch(() => undefined);

  // The light cycle loads once the page is idle, so the first paint and the first interaction never wait for it.
  const idle =
    typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(() => void load(), { timeout: 3000 })
      : window.setTimeout(() => void load(), 600);

  const unsubPrefs = usePrefs.subscribe((s, prev) => {
    if (s.prefs.appearance === prev.prefs.appearance) return;
    const before = a;
    a = s.prefs.appearance;
    if (placeKey(before) !== placeKey(a) || before.schedule.by !== a.schedule.by) {
      // A different sun or a different rule: forget the sun we had and work it out again.
      if (sun && sun.key !== placeKey(a)) sun = null;
      void refreshSun();
    }
    configure();
  });

  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const onSystem = () => {
    if (a.world === 'schedule' && a.schedule.by === 'system') render('system');
  };
  mq.addEventListener('change', onSystem);

  // One minute tick for the light and for the schedule; it sleeps while the window is hidden, and says the time at once on return.
  let lastDay = dateKey(new Date());
  const unsubClock = ambientClock.subscribe(() => {
    const today = dateKey(new Date());
    if (today !== lastDay) {
      lastDay = today;
      void refreshSun();
    }
    render('tick');
  });

  return () => {
    alive = false;
    if (typeof window.requestIdleCallback === 'function') window.cancelIdleCallback(idle);
    else window.clearTimeout(idle);
    unsubPrefs();
    unsubClock();
    mq.removeEventListener('change', onSystem);
    rails.stop();
    engine?.stop();
    engine = null;
    ensureEngine = null;
  };
}
