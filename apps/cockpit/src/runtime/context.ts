/**
 * ------------------------------------------------------------------
 *  Title    |  Context engine
 *  Ref      |  UR1 · DESIGN §13.10 · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One source of truth for what the person is using and
 *           |  where: the input in hand (touch, pen, trackpad, mouse,
 *           |  keyboard, all within one minute on a 2-in-1 laptop), what hit
 *           |  areas are sized for, the device class, the display
 *           |  setup as a key, orientation, the keyboard detached,
 *           |  large targets, density and the experience level. New
 *           |  code asks here; nothing guesses per file.
 *  How      |  Two snapshots. `live` is true now. `settled` is what
 *           |  the layout shows: it takes `live` at the next calm
 *           |  moment (no pointer down, nothing held, half a second
 *           |  without input), so a change of input never moves what
 *           |  is under the finger. Hit areas grow at once (they are
 *           |  drawn outside the layout); visible sizes follow when
 *           |  calm, with what was touched kept where it was. A new
 *           |  display or orientation settles at once unless a drag
 *           |  holds it. Back to fine sizes waits until touch has
 *           |  rested a while, so a hybrid does not flap.
 *           |  On <html>: data-input (fine|touch|pen, live), data-hit
 *           |  (fine|touch, the larger of live and settled),
 *           |  data-sized-for (fine|touch, settled) and data-device
 *           |  (settled). Every change is an `ancile:context` event
 *           |  on window and a call to each subscriber.
 *  Note     |  The browser cannot see every display, their scales or
 *           |  a detached keyboard; the desktop shell can, through
 *           |  setShellFacts. Without it the key is the current
 *           |  screen's size, and detach is read from the pointers.
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';
import { useHelp } from '../help/store';
import { usePrefs } from '../state/prefs';
import { devWarn } from './safe';

export type InputMode = 'fine' | 'touch' | 'pen';
export type HitMode = 'fine' | 'touch';
export type PointerKind = 'mouse' | 'trackpad' | 'touch' | 'pen' | 'keyboard';
export type DeviceClass = 'tablet' | 'laptop' | 'desktop' | 'ultrawide';
export type Orientation = 'landscape' | 'portrait';
export type Experience = 'beginner' | 'experienced';
export type Density = 'compact' | 'comfortable' | 'spacious';

export const DEVICE_CLASSES: readonly { name: DeviceClass; what: string }[] = [
  {
    name: 'tablet',
    what: 'Touch first. One main tile and a slide-over. A laptop with its keyboard detached is a tablet whatever its width.',
  },
  { name: 'laptop', what: 'Two tiles. Touch and trackpad on one machine.' },
  { name: 'desktop', what: 'Three tiles, more context on screen.' },
  { name: 'ultrawide', what: 'A calm centre column; tiles fill the sides; nothing stretches across.' },
];

/** A display, in CSS pixels at 100% browser zoom, and its scale (device pixels per CSS pixel). */
export interface Display {
  id?: string;
  w: number;
  h: number;
  scale: number;
  /** The diagonal, when the shell knows it. */
  inches?: number;
}

export interface DisplaySetup {
  /** Stable for a set of displays, whatever the window is on: layouts are kept under it. */
  key: string;
  displays: readonly Display[];
  /** The display the window is on. */
  current: Display;
  source: 'shell' | 'browser';
}

/**
 * What the desktop shell knows and the browser cannot.
 * TODO(phase-6): the desktop shell (Tauri) sends every display, its scale and inches, and slate mode, here.
 * TODO(phase-6): "every adaptation is visible and can be undone": a Settings line that says what the engine
 * sees, and lets the person pin an input mode or a device class.
 */
export interface ShellFacts {
  displays?: readonly Display[];
  /** The id of the display the window is on. */
  current?: string;
  /** The keyboard is detached (Windows slate mode). */
  detached?: boolean | null;
}

export interface ContextFacts {
  /** The input in hand now. Pen is its own mode; its targets follow the last of touch or fine. */
  input: InputMode;
  /** The last thing used, the keyboard included. */
  pointer: PointerKind;
  /** What hit areas and controls are sized for. */
  hit: HitMode;
  deviceClass: DeviceClass;
  orientation: Orientation;
  /** The keyboard is off a detachable; null when this is not known to be one. */
  detached: boolean | null;
  display: DisplaySetup;
  large: boolean;
  density: Density;
  experience: Experience;
  /** Everything used in the last minute, the most recent first. */
  recent: readonly PointerKind[];
}

export interface ContextSnapshot {
  live: ContextFacts;
  settled: ContextFacts;
}

/** Half a second without input, no pointer down and nothing held. */
export const CALM_MS = 500;
/** Sizes go back from touch to fine only when touch has rested this long. */
export const SHRINK_AFTER_MS = 8_000;
/** How long `recent` remembers. */
export const RECENT_MS = 60_000;
/** A mouse that moves this far counts as the mouse in hand (a nudge of the desk does not). */
const MOUSE_TRAVEL = 12;

// ---- Pure rules -------------------------------------------------------------

/** Detached keyboard first, then the shape and size of the current display. */
export function deviceClassOf(f: {
  detached: boolean | null;
  coarse: boolean;
  anyFine: boolean;
  /** A mouse or trackpad has been seen at work although the media query says there is none (a touch laptop's). */
  fineSeen?: boolean;
  display: Display;
}): DeviceClass {
  if (f.detached === true) return 'tablet';
  if (f.detached === null && f.coarse && !f.anyFine && !f.fineSeen) return 'tablet';
  const long = Math.max(f.display.w, f.display.h);
  const short = Math.max(1, Math.min(f.display.w, f.display.h));
  if (long / short >= 2.1) return 'ultrawide';
  if (f.display.inches !== undefined) return f.display.inches < 17 ? 'laptop' : 'desktop';
  return long >= 1800 ? 'desktop' : 'laptop';
}

/** The same key for the same displays, whatever order they come in and whichever the window is on. */
export function setupKey(displays: readonly Display[]): string {
  return displays
    .map((d) => `${Math.round(d.w * d.scale)}x${Math.round(d.h * d.scale)}@${d.scale}`)
    .sort()
    .join('+');
}

/** Pen follows the last of touch or fine. */
export function hitFor(input: InputMode, lastOfTwo: HitMode): HitMode {
  return input === 'pen' ? lastOfTwo : input;
}

/** A wheel that looks like a trackpad: pixel deltas that are fractional, sideways, or a pinch. */
export function isTrackpadWheel(e: Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'ctrlKey'>): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.ctrlKey) return true;
  return e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 16;
}

/** The pointer kind of an event's `pointerType`. */
export function kindOf(pointerType: string): PointerKind {
  return pointerType === 'touch' ? 'touch' : pointerType === 'pen' ? 'pen' : 'mouse';
}

/** Hover may open things for a mouse, and for a pen hovering above the screen (not touching it). */
export function hoverOpens(e: { pointerType: string; buttons?: number }): boolean {
  return e.pointerType === 'mouse' || (e.pointerType === 'pen' && (e.buttons ?? 0) === 0);
}

// ---- Keeping what was touched in place ---------------------------------------

function scrollerOf(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(s.overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * Run `change` (which may change sizes) and scroll so `anchor` stays where it was on screen. Used when sizes
 * settle after a change of input, and by anything that re-lays out under a person's hand.
 */
export function keepInPlace(anchor: Element | null, change: () => void): void {
  if (!anchor?.isConnected) {
    change();
    return;
  }
  const before = anchor.getBoundingClientRect().top;
  const fix = () => {
    if (!anchor.isConnected) return;
    const delta = anchor.getBoundingClientRect().top - before;
    if (Math.abs(delta) < 0.5) return;
    const scroller = scrollerOf(anchor);
    if (scroller) scroller.scrollTop += delta;
    else if (typeof window !== 'undefined') window.scrollBy(0, delta);
  };
  change();
  fix();
  // A component that re-renders for the change (React, after this task) is measured again before the frame paints.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fix);
}

// ---- The engine -------------------------------------------------------------

/** What the engine needs of the window: a stand-in in tests. */
export interface ContextHost {
  now(): number;
  matches(query: string): boolean;
  onMedia(query: string, cb: () => void): () => void;
  screen(): { w: number; h: number; extended: boolean };
  dpr(): number;
  touchPoints(): number;
  listen(type: string, cb: (e: Event) => void): () => void;
  setTimer(cb: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
  /** Where the attributes go; null writes none. */
  root(): HTMLElement | null;
  emit(detail: ContextChange): void;
}

export interface ContextChange extends ContextSnapshot {
  /** The facts that changed, in either snapshot. */
  changed: readonly (keyof ContextFacts)[];
}

export function browserHost(): ContextHost {
  const w = typeof window === 'undefined' ? null : window;
  const lists = new Map<string, MediaQueryList>();
  const mm = (q: string) => {
    if (!w?.matchMedia) return null;
    let m = lists.get(q);
    if (!m) {
      m = w.matchMedia(q);
      // The scale query is made again for each new scale; only the fixed ones are kept.
      if (!q.startsWith('(resolution')) lists.set(q, m);
    }
    return m;
  };
  return {
    now: () => (typeof performance === 'undefined' ? Date.now() : performance.now()),
    matches: (q) => mm(q)?.matches ?? false,
    onMedia: (q, cb) => {
      const m = mm(q);
      if (!m?.addEventListener) return () => undefined;
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    screen: () => ({
      w: w?.screen?.width || w?.innerWidth || 1280,
      h: w?.screen?.height || w?.innerHeight || 800,
      extended: Boolean((w?.screen as { isExtended?: boolean } | undefined)?.isExtended),
    }),
    dpr: () => w?.devicePixelRatio || 1,
    touchPoints: () => (typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0),
    listen: (type, cb) => {
      if (!w) return () => undefined;
      const opts = { capture: true, passive: true } as const;
      w.addEventListener(type, cb, opts);
      return () => w.removeEventListener(type, cb, opts);
    },
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    root: () => (typeof document === 'undefined' ? null : document.documentElement),
    emit: (detail) => w?.dispatchEvent(new CustomEvent('ancile:context', { detail })),
  };
}

const LAYOUT_FACTS: readonly (keyof ContextFacts)[] = ['deviceClass', 'orientation', 'detached', 'display'];
const PREF_FACTS: readonly (keyof ContextFacts)[] = ['large', 'density', 'experience'];

function sameFacts(a: ContextFacts, b: ContextFacts): (keyof ContextFacts)[] {
  const out: (keyof ContextFacts)[] = [];
  for (const k of Object.keys(a) as (keyof ContextFacts)[]) {
    const x = a[k];
    const y = b[k];
    const same =
      k === 'display'
        ? a.display.key === b.display.key &&
          setupKey([a.display.current]) === setupKey([b.display.current]) &&
          a.display.current.id === b.display.current.id
        : k === 'recent'
          ? a.recent.join() === b.recent.join()
          : x === y;
    if (!same) out.push(k);
  }
  return out;
}

export interface ContextEngine {
  /** Attach the listeners. Returns a cleanup. */
  start(): () => void;
  snapshot(): ContextSnapshot;
  subscribe(fn: (c: ContextChange) => void): () => void;
  /**
   * Keep the layout as it is (a drag, a resize in progress): `settled` waits until every hold is let go.
   * Returns the release.
   */
  hold(reason: string): () => void;
  setShellFacts(f: ShellFacts): void;
  setPrefs(p: { large?: boolean; density?: Density; experience?: Experience }): void;
  /** Record an input by hand (tests, and a shell that sees input the page does not). */
  noteInput(kind: PointerKind, target?: Element | null): void;
  /** What a layer opened now (a menu, a sheet) is sized for: it draws in the new size at once, as nothing moves. */
  layerHit(openedBy?: 'touch' | 'pointer' | 'keyboard' | 'button'): HitMode;
  /** Settle now if calm; for tests. */
  flush(): void;
}

export function createContextEngine(host: ContextHost = browserHost()): ContextEngine {
  const coarseAtStart = host.matches('(pointer: coarse)');
  let input: InputMode = coarseAtStart ? 'touch' : 'fine';
  let pointer: PointerKind = coarseAtStart ? 'touch' : 'mouse';
  let lastOfTwo: HitMode = coarseAtStart ? 'touch' : 'fine';
  let lastTouchAt = coarseAtStart ? host.now() : Number.NEGATIVE_INFINITY;
  let history: { kind: PointerKind; at: number }[] = [{ kind: pointer, at: host.now() }];
  let shell: ShellFacts = {};
  let prefs: { large: boolean; density: Density; experience: Experience } = {
    large: false,
    density: 'comfortable',
    experience: 'beginner',
  };
  const down = new Set<number>();
  const holds = new Set<symbol>();
  let lastActivity = Number.NEGATIVE_INFINITY;
  let lastTarget: WeakRef<Element> | null = null;
  let mouseTravel = 0;
  let fineSeen = false;
  let timer: unknown = null;
  const listeners = new Set<(c: ContextChange) => void>();

  const display = (): DisplaySetup => {
    if (shell.displays?.length) {
      const ds = shell.displays;
      const current = ds.find((d) => d.id === shell.current) ?? (ds[0] as Display);
      return { key: setupKey(ds), displays: ds, current, source: 'shell' };
    }
    const s = host.screen();
    // The scale is left out of the browser's key: devicePixelRatio moves with the browser's zoom.
    const current: Display = { w: s.w, h: s.h, scale: host.dpr() };
    return {
      key: `${s.w}x${s.h}${s.extended ? '+more' : ''}`,
      displays: [current],
      current,
      source: 'browser',
    };
  };

  const compute = (): ContextFacts => {
    const d = display();
    const anyFine = host.matches('(any-pointer: fine)');
    const coarse = host.matches('(pointer: coarse)');
    // The page cannot always see the trackpad (a touch laptop can report only the touch screen). A mouse or trackpad
    // seen at work, though the query says there is none, is a keyboard-and-trackpad machine: it keeps the desktop shell.
    const detached =
      shell.detached !== undefined ? shell.detached : host.touchPoints() > 0 ? !anyFine && !fineSeen : null;
    const now = host.now();
    const recent: PointerKind[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i] as { kind: PointerKind; at: number };
      if (now - h.at <= RECENT_MS && !recent.includes(h.kind)) recent.push(h.kind);
    }
    return {
      input,
      pointer,
      hit: hitFor(input, lastOfTwo),
      deviceClass: deviceClassOf({ detached, coarse, anyFine, fineSeen, display: d.current }),
      orientation: d.current.h > d.current.w ? 'portrait' : 'landscape',
      detached,
      display: d,
      large: prefs.large,
      density: prefs.density,
      experience: prefs.experience,
      recent,
    };
  };

  let live = compute();
  let settled = live;
  let snap: ContextSnapshot = { live, settled };

  const domHit = (): HitMode => (live.hit === 'touch' || settled.hit === 'touch' ? 'touch' : 'fine');
  const writeDom = () => {
    const root = host.root();
    if (!root) return;
    const set = (k: string, v: string) => {
      if (root.dataset[k] !== v) root.dataset[k] = v;
    };
    set('input', live.input);
    set('hit', domHit());
    set('sizedFor', settled.hit);
    set('device', settled.deviceClass);
  };

  const publish = (changed: (keyof ContextFacts)[]) => {
    if (!changed.length) return;
    snap = { live, settled };
    writeDom();
    const c: ContextChange = { ...snap, changed };
    for (const fn of listeners) fn(c);
    host.emit(c);
  };

  /** What `settled` becomes now: everything live, except that sizes go back to fine only once touch has rested. */
  const nextSettled = (): ContextFacts => {
    const keepTouch =
      settled.hit === 'touch' && live.hit === 'fine' && host.now() - lastTouchAt < SHRINK_AFTER_MS;
    return keepTouch ? { ...live, hit: 'touch' } : live;
  };

  const anchor = (): Element | null => {
    const t = lastTarget?.deref();
    if (t?.isConnected) return t;
    const a = typeof document === 'undefined' ? null : document.activeElement;
    return a && a !== document.body ? a : null;
  };

  const settleNow = () => {
    if (timer !== null) host.clearTimer(timer);
    timer = null;
    const next = nextSettled();
    const changed = sameFacts(settled, next);
    if (changed.length)
      keepInPlace(anchor(), () => {
        settled = next;
        publish(changed);
      });
    // Touch has not rested long enough yet: look again when it has.
    if (next.hit !== live.hit) arm(lastTouchAt + SHRINK_AFTER_MS - host.now());
  };

  const calm = () => {
    // A pointer let go outside the window never sends its up: after five quiet seconds it is not down.
    if (down.size && host.now() - lastActivity > 5_000) down.clear();
    return down.size === 0 && holds.size === 0 && host.now() - lastActivity >= CALM_MS;
  };

  const arm = (ms: number) => {
    if (timer !== null) host.clearTimer(timer);
    timer = host.setTimer(
      () => {
        timer = null;
        if (sameFacts(settled, nextSettled()).length === 0 && live.hit === settled.hit) return;
        if (calm()) settleNow();
        // Not calm: a release or the next quiet moment arms it again.
        else if (down.size === 0 && holds.size === 0) arm(CALM_MS - (host.now() - lastActivity));
      },
      Math.max(0, ms),
    );
  };

  const refresh = (mode: 'calm' | 'now') => {
    const next = compute();
    const changed = sameFacts(live, next);
    if (!changed.length) return;
    live = next;
    const prefsOnly = changed.every((k) => PREF_FACTS.includes(k));
    const layoutOnly = changed.every((k) => LAYOUT_FACTS.includes(k) || k === 'recent');
    // Settings changed by the person's own hand, or a new display with no drag going: settle at once.
    if ((mode === 'now' || prefsOnly || layoutOnly) && down.size === 0 && holds.size === 0) {
      const s = nextSettled();
      const sc = sameFacts(settled, s);
      keepInPlace(anchor(), () => {
        settled = s;
        publish([...new Set([...changed, ...sc])]);
      });
      if (s.hit !== live.hit) arm(lastTouchAt + SHRINK_AFTER_MS - host.now());
      return;
    }
    publish(changed);
    arm(CALM_MS);
  };

  const noteInput = (kind: PointerKind, target?: Element | null) => {
    const now = host.now();
    if (target) lastTarget = new WeakRef(target);
    const last = history[history.length - 1];
    if (last?.kind === kind) last.at = now;
    else history = [...history.filter((h) => now - h.at <= RECENT_MS).slice(-15), { kind, at: now }];
    pointer = kind;
    if (kind === 'touch') {
      input = 'touch';
      lastOfTwo = 'touch';
      lastTouchAt = now;
    } else if (kind === 'pen') input = 'pen';
    else if (kind === 'mouse' || kind === 'trackpad') {
      input = 'fine';
      lastOfTwo = 'fine';
      // A fine pointer at work that the media query does not know of: believe the pointer.
      if (!host.matches('(any-pointer: fine)')) fineSeen = true;
    }
    refresh('calm');
  };

  const onPointerDown = (e: Event) => {
    const p = e as PointerEvent;
    down.add(p.pointerId);
    lastActivity = host.now();
    mouseTravel = 0;
    noteInput(kindOf(p.pointerType), p.target instanceof Element ? p.target : null);
  };
  const onPointerUp = (e: Event) => {
    down.delete((e as PointerEvent).pointerId);
    lastActivity = host.now();
    if (down.size === 0 && holds.size === 0 && (sameFacts(settled, nextSettled()).length || timer !== null))
      arm(CALM_MS);
  };
  const onPointerMove = (e: Event) => {
    const p = e as PointerEvent;
    lastActivity = host.now();
    if (p.pointerType === 'mouse') {
      // A trackpad moves the pointer as a mouse does; only the wheel tells them apart.
      if (input === 'fine') return;
      mouseTravel += Math.abs(p.movementX || 0) + Math.abs(p.movementY || 0);
      if (mouseTravel >= MOUSE_TRAVEL) {
        mouseTravel = 0;
        noteInput('mouse');
      }
    } else if (p.pointerType === 'pen' && input !== 'pen') noteInput('pen');
  };
  const onWheel = (e: Event) => {
    lastActivity = host.now();
    const kind = isTrackpadWheel(e as WheelEvent) ? 'trackpad' : 'mouse';
    if (pointer !== kind || input !== 'fine') noteInput(kind);
  };
  const onActivity = () => {
    lastActivity = host.now();
  };
  const onKey = () => {
    lastActivity = host.now();
    if (pointer !== 'keyboard') {
      pointer = 'keyboard';
      const now = host.now();
      history = [...history.filter((h) => now - h.at <= RECENT_MS).slice(-15), { kind: 'keyboard', at: now }];
      const next = compute();
      const changed = sameFacts(live, next);
      live = next;
      settled = { ...settled, pointer: next.pointer, recent: next.recent };
      publish(changed);
    }
  };

  return {
    start() {
      const offs = [
        host.listen('pointerdown', onPointerDown),
        host.listen('pointerup', onPointerUp),
        host.listen('pointercancel', onPointerUp),
        host.listen('pointermove', onPointerMove),
        host.listen('wheel', onWheel),
        host.listen('scroll', onActivity),
        host.listen('keydown', onKey),
        host.listen('blur', () => {
          down.clear();
          if (timer === null && sameFacts(settled, nextSettled()).length) arm(CALM_MS);
        }),
        host.listen('resize', () => refresh('now')),
        host.onMedia('(pointer: coarse)', () => refresh('now')),
        // The query changed its mind (a keyboard came off or went on): what was seen before no longer says anything.
        host.onMedia('(any-pointer: fine)', () => {
          fineSeen = false;
          refresh('now');
        }),
        host.onMedia('(orientation: portrait)', () => refresh('now')),
      ];
      // A new scale (a display with another DPI, or the browser's zoom) is a media change of its own.
      let dprOff = () => {};
      const watchDpr = () => {
        dprOff();
        dprOff = host.onMedia(`(resolution: ${host.dpr()}dppx)`, () => {
          refresh('now');
          watchDpr();
        });
      };
      watchDpr();
      writeDom();
      return () => {
        for (const off of offs) off();
        dprOff();
        if (timer !== null) host.clearTimer(timer);
        timer = null;
      };
    },
    snapshot: () => snap,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    hold(_reason) {
      const id = Symbol(_reason);
      holds.add(id);
      return () => {
        if (!holds.delete(id)) return;
        lastActivity = host.now();
        if (holds.size === 0 && down.size === 0) arm(CALM_MS);
      };
    },
    setShellFacts(f) {
      shell = { ...shell, ...f };
      refresh('now');
    },
    setPrefs(p) {
      prefs = { ...prefs, ...p };
      refresh('now');
    },
    noteInput,
    layerHit(openedBy) {
      // A long press may be a pen's: pen follows the last of touch or fine.
      if (openedBy === 'touch') return live.input === 'pen' ? live.hit : 'touch';
      // The press that opened it was seen first (pointerdown comes before the menu), so `live` is that press.
      if (openedBy === 'pointer') return live.hit;
      return domHit();
    },
    flush() {
      if (calm()) settleNow();
    },
  };
}

// ---- The app's engine and its hooks -----------------------------------------

let engine: ContextEngine | null = null;
/** True once the app (startContext) or a test (resetContextEngine) has taken charge of the engine. */
let started = false;

/** The hooks below answer from the window's own facts when nothing has started the engine; they never throw. */
const needStart = (who: string): void => {
  if (!started)
    devWarn(
      'context.unstarted',
      `${who}: the context engine has not been started (startContext), so it reads the window once and does not follow input.`,
    );
};

/** The app's one engine, made on first use. */
export function contextEngine(): ContextEngine {
  engine ??= createContextEngine();
  return engine;
}

/** Tests: start again from a fresh window. */
export function resetContextEngine(next?: ContextEngine): void {
  engine = next ?? null;
  started = Boolean(next);
}

/**
 * Start the app's engine and keep it in step with Settings (large targets, density) and Help (the experience
 * level). Called once from the app's Runtime. Returns a cleanup.
 */
export function startContext(): () => void {
  started = true;
  const e = contextEngine();
  const fromPrefs = () => {
    const p = usePrefs.getState().prefs;
    return { large: p.accessibility.largeTargets, density: p.layout.density };
  };
  const fromHelp = (): Experience =>
    useHelp.getState().experience === 'experienced' ? 'experienced' : 'beginner';
  e.setPrefs({ ...fromPrefs(), experience: fromHelp() });
  const offs = [
    e.start(),
    usePrefs.subscribe((s, before) => {
      if (
        s.prefs.accessibility.largeTargets !== before.prefs.accessibility.largeTargets ||
        s.prefs.layout.density !== before.prefs.layout.density
      )
        e.setPrefs(fromPrefs());
    }),
    useHelp.subscribe((s, before) => {
      if (s.experience !== before.experience) e.setPrefs({ experience: fromHelp() });
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}

const subscribe = (fn: () => void) => contextEngine().subscribe(fn);
const read = () => contextEngine().snapshot();

/** Both snapshots. Re-renders on every change; prefer the narrower hooks. */
export function useContextSnapshot(): ContextSnapshot {
  needStart('useContextSnapshot');
  return useSyncExternalStore(subscribe, read, read);
}

/** One fact, from what the layout shows (`settled`) unless asked for `live`. */
export function useContextFact<K extends keyof ContextFacts>(
  key: K,
  from: 'settled' | 'live' = 'settled',
): ContextFacts[K] {
  needStart('useContextFact');
  return useSyncExternalStore(
    subscribe,
    () => read()[from][key],
    () => read()[from][key],
  );
}

/** The input in hand now. */
export const useInputMode = () => useContextFact('input', 'live');
/** What visible sizes are drawn for now. */
export const useSizedFor = () => useContextFact('hit');
export const useDeviceClass = () => useContextFact('deviceClass');
export const useDisplayKey = () => useContextFact('display').key;
export const useExperience = () => useContextFact('experience');

/** Spread on a layer's root (a menu, a sheet) so it draws for the input that opened it. */
export function layerInputProps(openedBy?: 'touch' | 'pointer' | 'keyboard' | 'button'): {
  'data-sized-for': HitMode;
  'data-hit': HitMode;
} {
  const hit = contextEngine().layerHit(openedBy);
  return { 'data-sized-for': hit, 'data-hit': hit };
}
