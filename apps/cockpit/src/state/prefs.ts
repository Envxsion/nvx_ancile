/**
 * ------------------------------------------------------------------
 *  Title    |  Preferences
 *  Ref      |  DESIGN-UI.md §4 · contracts/prefs.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every setting in one store: read anywhere, changed from
 *           |  Settings or the palette, applied to the document at
 *           |  once, kept on this device and in Core so it follows you.
 *  How      |  Zustand, persisted to localStorage. Appearance and
 *           |  reading choices become a Look (aperture/prefs.ts) on
 *           |  <html>. Core holds the copy and the history of every
 *           |  change (settings/sync.ts: PUT /settings/everywhere,
 *           |  800 ms after the last change). Each change is recorded
 *           |  with its author and surface (settings/changeLog.ts), so
 *           |  it can be listed and undone. Device-only settings
 *           |  (DEVICE_PREFS: zoom, panel widths, effects, custom CSS)
 *           |  are only mirrored to Core as history and are never taken
 *           |  from another copy.
 *           |  Whether custom CSS was confirmed here (cssConsent) is
 *           |  this device's alone, outside the preferences.
 *  Note     |  Everything is parsed through the contract, so an old or
 *           |  hand-edited file can never leave a hole.
 * ------------------------------------------------------------------
 */

import { applyLook, getThemeChoice, type Look } from '@nvx/aperture';
import type { PrefGroup } from '@nvx/contracts';
import { DEFAULT_PREFERENCES, keepDevicePrefs, Preferences, readLegacyTheme } from '@nvx/contracts/prefs';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { safeMode } from '../app/userCss';
import {
  applyFidelity,
  autoMode,
  rememberFidelity,
  resolveMode,
  stepDown,
  stepsAvailable,
  useFidelity,
} from '../runtime/fidelity';
import { type ChangeMeta, noteChange } from '../settings/changeLog';
import { PREFS_KEY, PREFS_VERSION, safeStorage } from '../settings/lastGood';
import { noteSlowFrame } from '../settings/measure';
import { READ_W } from './measure';

type Group<G extends PrefGroup> = Preferences[G];

interface PrefsState {
  prefs: Preferences;
  /** When the prefs last changed here, for picking the newer copy. */
  changedAt: number;
  /** Steps the frame-time governor has eased Auto down (0 to 2): Beautiful to Balanced to Performance. */
  eased: number;
  /** Custom CSS was confirmed on this device (the first-time confirm). Never synced. */
  cssConsent: boolean;
  /** `meta` says who made the change and from where (settings/changeLog.ts); a change with none is yours, from Settings. */
  set: <G extends PrefGroup>(group: G, patch: Partial<Group<G>>, meta?: ChangeMeta) => void;
  reset: (group?: PrefGroup, key?: string, meta?: ChangeMeta) => void;
  replace: (next: unknown, meta?: ChangeMeta) => Preferences;
  setEased: (steps: number) => void;
  /** Confirm custom CSS on this device and apply it. */
  applyCss: (css: string) => void;
}

const READ_LH = { tight: 1.5, normal: 1.65, loose: 1.8 } as const;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const prefersMoreContrast = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-contrast: more)').matches;
const prefersReducedTransparency = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-transparency: reduce)').matches;

/**
 * Whether this window can blur what is behind an element. Every current
 * WebView2 and browser can; one that cannot would show glass as a flat
 * see-through tint, so it gets the solid material and Settings says why.
 */
export function backdropSupported(): boolean {
  const css = typeof CSS === 'undefined' ? undefined : CSS;
  if (!css || typeof css.supports !== 'function') return true;
  return css.supports('backdrop-filter', 'blur(1px)') || css.supports('-webkit-backdrop-filter', 'blur(1px)');
}

export function lookOf(p: Preferences, eased = 0): Look {
  const fid = resolveMode(p.advanced.performance, autoMode(), eased);
  const a = p.appearance;
  const x = p.accessibility;
  const motion = x.motion === 'system' ? (prefersReducedMotion() ? 'reduced' : 'full') : x.motion;
  return {
    // System reads the computer's "more contrast" setting; Standard and High are fixed choices (AC1).
    contrast: a.contrast === 'system' ? (prefersMoreContrast() ? 'high' : 'standard') : a.contrast,
    accent: a.accent,
    tint: a.tint,
    gilt: a.gilt,
    proStyle: a.proStyle,
    material: a.material === 'glass' && !backdropSupported() ? 'solid' : a.material,
    grain: a.grain,
    mark: a.mark,
    font: x.readableFont ? 'readable' : a.font,
    mono: a.mono,
    width: a.width,
    corners: a.corners,
    zoom: a.zoom,
    density: p.layout.density,
    motion,
    transparency: x.transparency === 'reduced' || prefersReducedTransparency() ? 'reduced' : 'full',
    focus: x.focus,
    links: x.underlineLinks ? 'underline' : 'plain',
    targets: x.largeTargets ? 'large' : 'standard',
    track: x.letterSpacing,
    vision: x.vision,
    readSize: p.reading.size,
    lineHeight: READ_LH[p.reading.lineHeight],
    readWidth: READ_W[p.reading.width],
    codeSize: p.reading.codeSize,
    fx: fid === 'performance' ? 'lite' : 'full',
    fid,
  };
}

/**
 * What sends changes to Core and takes Core's copy back (settings/sync.ts). Set once the app runs;
 * with none (a test, a stand-alone story) nothing leaves the window.
 */
export interface PrefsSync {
  changed: () => void;
  leaving: () => void;
}
let prefsSync: PrefsSync | null = null;
export function setPrefsSync(next: PrefsSync | null): void {
  prefsSync = next;
}
// A change made just before the tab closes still reaches Core (keepalive outlives the page),
// so another device never sees the older choice.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => prefsSync?.leaving());

/** Stored preferences from an older version of this store, brought up to date. Exported for tests. */
export function migratePrefs(persisted: unknown, from: number): unknown {
  type Stored = { prefs?: Record<string, Record<string, unknown> | undefined> };
  let p = persisted as Stored | undefined;
  if (from < 2 && p?.prefs?.appearance)
    p = { ...p, prefs: { ...p.prefs, appearance: { ...p.prefs.appearance, grain: false } } };
  // 3 (ST1): the copy format and the teamwork display were browser keys of their own, and they
  // are settings now. What was chosen is kept; layout.rail (dead) falls away when parsed.
  if (from < 3 && p?.prefs) {
    const legacy = (key: string) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    const reading = { ...(p.prefs.reading ?? {}) };
    const copy = legacy('ancile.copyFormat');
    const team = legacy('nvx.ancile.teamwork');
    if (copy && reading.copyFormat === undefined) reading.copyFormat = copy;
    if (team && reading.teamwork === undefined) reading.teamwork = team;
    if (copy || team) p = { ...p, prefs: { ...p.prefs, reading } };
  }
  // 4 (ST1e): the one word (system, dark, light) is the World and the Schedule: Day and night by the system,
  // the Night theme alone, the Day theme alone. Nothing chosen is lost; the old word falls away.
  if (from < 4 && p?.prefs?.appearance && 'theme' in p.prefs.appearance)
    p = {
      ...p,
      prefs: { ...p.prefs, appearance: readLegacyTheme(p.prefs.appearance) as Record<string, unknown> },
    };
  return p ?? persisted;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => ({
      prefs: DEFAULT_PREFERENCES,
      changedAt: 0,
      eased: 0,
      cssConsent: false,
      set: (group, patch, meta) => {
        const before = get().prefs;
        const prefs = Preferences.parse({ ...before, [group]: { ...before[group], ...patch } });
        const changedAt = Date.now();
        set({ prefs, changedAt });
        noteChange(before, prefs, meta);
        prefsSync?.changed();
      },
      reset: (group, key, meta) => {
        const cur = get().prefs;
        let next: Preferences;
        if (!group) next = DEFAULT_PREFERENCES;
        else if (!key) next = { ...cur, [group]: DEFAULT_PREFERENCES[group] };
        else
          next = {
            ...cur,
            [group]: { ...cur[group], [key]: (DEFAULT_PREFERENCES[group] as Record<string, unknown>)[key] },
          };
        const changedAt = Date.now();
        set({ prefs: next, changedAt });
        noteChange(cur, next, { via: 'settings', ...meta });
        prefsSync?.changed();
      },
      replace: (raw, meta) => {
        const before = get().prefs;
        const prefs = Preferences.parse(raw);
        const changedAt = Date.now();
        set({ prefs, changedAt });
        noteChange(before, prefs, meta);
        prefsSync?.changed();
        return prefs;
      },
      setEased: (steps) => set({ eased: Math.max(0, Math.min(2, Math.round(steps))) }),
      applyCss: (css) => {
        set({ cssConsent: true });
        get().set('advanced', { css });
      },
    }),
    {
      name: PREFS_KEY,
      // 2: film grain became Off by default. Version 1 stored it On for
      // everyone who never touched it, so it goes Off once; On again is a click.
      // 3: the hidden copy format and teamwork display became settings (ST1).
      // 4: the theme word became the World and the Schedule (ST1e).
      version: PREFS_VERSION,
      migrate: (persisted, from) => migratePrefs(persisted, from),
      // A copy that fails to load is replaced by the last good one (settings/lastGood.ts, ST1 §5.4).
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ prefs: s.prefs, changedAt: s.changedAt, cssConsent: s.cssConsent }),
      merge: (persisted, current) => {
        const p = persisted as { prefs?: unknown; changedAt?: number; cssConsent?: boolean } | undefined;
        // Before preferences existed the theme had its own key: carry it over once.
        const legacy = !p?.prefs ? { appearance: { theme: getThemeChoice() } } : {};
        const parsed = Preferences.safeParse(p?.prefs ?? legacy);
        return {
          ...current,
          prefs: parsed.success ? parsed.data : DEFAULT_PREFERENCES,
          changedAt: p?.changedAt ?? 0,
          cssConsent: p?.cssConsent === true,
        };
      },
    },
  ),
);

/**
 * Take Core's copy (from another device, or this one before a reload) when
 * it is newer, keeping this device's own settings. Exported for tests.
 */
export function adoptRemotePrefs(
  remote: { prefs?: unknown; changedAt?: number } | null | undefined,
): boolean {
  const s = usePrefs.getState();
  if (!remote?.prefs || (remote.changedAt ?? 0) <= s.changedAt) return false;
  const parsed = Preferences.safeParse(remote.prefs);
  if (!parsed.success) return false;
  usePrefs.setState({ prefs: keepDevicePrefs(parsed.data, s.prefs), changedAt: remote.changedAt ?? 0 });
  return true;
}

/** Read one group, re-rendering only when it changes. */
export function usePref<G extends PrefGroup>(group: G): Group<G> {
  return usePrefs((s) => s.prefs[group]);
}

/** Changed from its default? Drives the dot beside a setting. */
export function isChanged(group: PrefGroup, key: string, prefs: Preferences): boolean {
  const a = (prefs[group] as Record<string, unknown>)[key];
  const b = (DEFAULT_PREFERENCES[group] as Record<string, unknown>)[key];
  return JSON.stringify(a) !== JSON.stringify(b);
}

/**
 * Safe mode draws the default look. While "Find the cause" runs, safe/trial.ts lays the step's trial over
 * it (a copy of the defaults plus the changes on trial); the stored preferences are never touched.
 */
let safeDraw: ((p: Preferences) => Preferences) | null = null;
let redraw: (() => void) | null = null;
export function setSafeDraw(fn: ((p: Preferences) => Preferences) | null): void {
  safeDraw = fn;
  redraw?.();
}

/**
 * Keep the document in step with the store, the OS, and Core's copy.
 * Called once from the app shell. Returns a cleanup.
 */
export function startPrefs(): () => void {
  const apply = () => {
    const s = usePrefs.getState();
    // Safe mode draws the default look; what is stored is untouched (safe/trial.ts may lay a trial over it).
    const look = lookOf(safeMode() ? (safeDraw?.(s.prefs) ?? DEFAULT_PREFERENCES) : s.prefs, s.eased);
    applyLook(look);
    // The mode is drawn by the runtime, which lets a move under way finish first; the next start wears what Auto picked.
    if (look.fid) void applyFidelity(look.fid);
    rememberFidelity(resolveMode(s.prefs.advanced.performance, autoMode(), 0));
  };
  redraw = apply;
  apply();
  const unsub = usePrefs.subscribe((s, prev) => {
    if (s.prefs !== prev.prefs || s.eased !== prev.eased) apply();
  });
  // The machine was read, or changed (power, display): Auto may be on another mode now.
  const unsubFid = useFidelity.subscribe((s, prev) => {
    if (s.auto !== prev.auto) apply();
  });
  const mqs = [
    '(prefers-reduced-motion: reduce)',
    '(prefers-reduced-transparency: reduce)',
    '(prefers-contrast: more)',
  ].map((q) => window.matchMedia(q));
  for (const mq of mqs) mq.addEventListener('change', apply);

  return () => {
    redraw = null;
    unsub();
    unsubFid();
    for (const mq of mqs) mq.removeEventListener('change', apply);
  };
}

/**
 * The frame governor (FG1): while Effects is Auto, frames well over this
 * display's own frame time for two seconds running ease Auto down one step
 * (Beautiful to Balanced to Performance); every calm minute brings one step back.
 * It never changes the layout. "Slow" is measured against the
 * display, not a fixed 20 ms: on a 50 Hz or 48 Hz panel every frame takes
 * 20 ms or more, and the fixed line kept glass off on them for good.
 */
export function frameIsSlow(dt: number, frame: number): boolean {
  return dt > Math.max(20, frame * 1.5);
}

/** How long after the last sign of life (an input, a change to the page) frames are still watched. */
export const GOVERNOR_GRACE_MS = 600;
/** Frames this slow for this long turn effects down; this long without one turns them back up. */
const SLOW_FOR_MS = 2_000;
const CALM_FOR_MS = 60_000;

/** What the governor needs of the page: a clock, the display's frames, and whether anything is moving. */
export interface FrameHost {
  now(): number;
  requestFrame(cb: FrameRequestCallback): number;
  cancelFrame(id: number): void;
  visible(): boolean;
  /** Is a CSS animation, a transition or a script-run animation playing? */
  animating(): boolean;
}

/**
 * document.getAnimations() brings every pending style change up to date and walks every animation on the page,
 * so asking it on every frame while a thread drew (hundreds of elements arriving) cost a style pass per frame.
 * Whether something moves is a slow-changing fact: it is asked again after this long, not each frame.
 */
export const ANIMATING_CACHE_MS = 150;

/** `read`, asked again only once `ms` have passed on `now`'s clock; in between, the last answer. */
export function remembered<T>(ms: number, now: () => number, read: () => T): () => T {
  let at = Number.NEGATIVE_INFINITY;
  let last: T;
  return () => {
    const t = now();
    if (t - at >= ms) {
      at = t;
      last = read();
    }
    return last;
  };
}

const pageHost: FrameHost = {
  now: () => performance.now(),
  requestFrame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
  visible: () => document.visibilityState === 'visible',
  animating: remembered(
    ANIMATING_CACHE_MS,
    () => performance.now(),
    () =>
      typeof document.getAnimations === 'function' &&
      document.getAnimations().some((a) => a.playState === 'running'),
  ),
};

/** Signs that something is about to move or has: an animation or a transition, a hand on the page. */
const WAKE_ON = [
  'animationstart',
  'transitionrun',
  'pointerdown',
  'pointermove',
  'wheel',
  'keydown',
  // Scroll does not bubble: only the capture phase hears a scroll in any scroller.
  'scroll',
] as const;

/**
 * Watch frame times, but only while something moves. It used to ask for a frame sixty times a second for as
 * long as the window was open, which kept the page (and the compositor behind it) awake at rest. Now it asks
 * for frames while an animation plays or the page has just been touched or changed, and sleeps otherwise
 * (EF1 §1, FG1). It wakes in the very event that starts something (an animation, an input, a change to the
 * page), asking for a frame there and then, so the first frame is watched too. A hidden window sleeps, and so
 * does one whose Effects setting is not Auto, which has no use for the figures.
 *
 * While asleep no frame is slow, so the minute of calm that turns effects back on is counted across the sleep
 * and applied the moment the window wakes: before the first frame of whatever woke it.
 */
export function startFrameGovernor(host: FrameHost = pageHost): () => void {
  let pending = false;
  let id = 0;
  let last = host.now();
  let activeAt = last;
  let slowSince = 0;
  let lastSlowAt = 0;
  let stopped = false;
  // This display's frame time: the shortest interval seen lately, eased up slowly.
  let frame = 1000 / 60;
  const watching = () => usePrefs.getState().prefs.advanced.performance === 'auto';

  const schedule = () => {
    pending = true;
    id = host.requestFrame(tick);
  };
  const sleep = () => {
    if (pending) host.cancelFrame(id);
    pending = false;
  };

  const tick = (now: number) => {
    pending = false;
    if (stopped) return;
    const dt = now - last;
    last = now;
    if (dt > 4 && dt < 250) frame = dt < frame ? dt : frame + (dt - frame) * 0.002;
    const { eased, setEased } = usePrefs.getState();
    if (watching() && host.visible() && dt < 250) {
      // Is there a step left to give? Performance has none.
      const room = stepsAvailable(stepDown(autoMode(), eased)) > 0;
      if (frameIsSlow(dt, frame)) {
        // A measured fact for the one suggestion Settings may make (settings/measure.ts).
        if (room) noteSlowFrame();
        lastSlowAt = now;
        slowSince ||= now;
        if (room && now - slowSince > SLOW_FOR_MS) {
          setEased(eased + 1);
          // The next step needs its own two slow seconds.
          slowSince = now;
        }
      } else {
        slowSince = 0;
        // Room again: one step back up for every calm minute.
        if (eased > 0 && now - lastSlowAt > CALM_FOR_MS) {
          setEased(eased - 1);
          lastSlowAt = now;
        }
      }
    }
    // Keep watching while something moves or was just touched; otherwise sleep until the next sign of life.
    if (watching() && host.visible() && (host.animating() || now - activeAt < GOVERNOR_GRACE_MS)) schedule();
  };

  const wake = () => {
    const now = host.now();
    activeAt = now;
    if (pending || stopped || !watching() || !host.visible()) return;
    // Nothing was measured while asleep, so none of that time was slow: the calm minute is over, or it is not.
    const { eased, setEased } = usePrefs.getState();
    if (eased > 0 && lastSlowAt && now - lastSlowAt > CALM_FOR_MS) {
      setEased(eased - 1);
      lastSlowAt = now;
    }
    last = now;
    slowSince = 0;
    // In this very event: the first frame of whatever woke us is the next one.
    schedule();
  };

  const onVisibility = () => (host.visible() ? wake() : sleep());
  const opts = { capture: true, passive: true } as const;
  for (const type of WAKE_ON) document.addEventListener(type, wake, opts);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', wake);
  // A change to the page: a screen drawing, a toast, an animation run by script (which has no event of its own).
  // The light cycle's own layers (.lc, light/layers.ts) and the sky dial change once a minute by design: that is not a screen drawing.
  const inLight = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('.lc, .lc-dial') != null;
  const changes =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          if (records.some((r) => !inLight(r.target))) wake();
        })
      : null;
  changes?.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  // Effects back on Auto: start watching.
  const unsubscribe = usePrefs.subscribe((state, before) => {
    if (state.prefs.advanced.performance === before.prefs.advanced.performance) return;
    if (state.prefs.advanced.performance === 'auto') wake();
    else sleep();
  });

  if (watching() && host.visible()) schedule();

  return () => {
    stopped = true;
    sleep();
    for (const type of WAKE_ON) document.removeEventListener(type, wake, opts);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', wake);
    changes?.disconnect();
    unsubscribe();
  };
}
