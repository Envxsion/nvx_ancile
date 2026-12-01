/**
 * ------------------------------------------------------------------
 *  Title    |  The light cycle
 *  Ref      |  ST1 §13 "One day, two themes" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One continuous light through the day, in every theme,
 *           |  and a handover between the Day theme and the Night
 *           |  theme that nobody notices: the surfaces ease with the
 *           |  ambient, the grey band is crossed in one step at the
 *           |  flip minute, and no text is ever under 4.5:1.
 *  How      |  new Engine(config, hooks) reads both themes' tokens,
 *           |  builds the layers (layers.ts), and then follows the
 *           |  clock a minute at a time (tick). Each minute the light
 *           |  is set (opacity and transform only), and, inside a
 *           |  handover window, the surfaces are moved to where the
 *           |  window has reached (guard.ts). The flip, the one step
 *           |  that crosses the grey band, is made only when nothing
 *           |  is being dragged, no approval is open, Presentation mode
 *           |  is off and a hand has been still for a few seconds
 *           |  (rails.ts); until then the surfaces wait at the edge of
 *           |  the band, still readable. It is one batch of property
 *           |  writes and two attributes in one task.
 *  Note     |  The ground the layers draw follows the world in force
 *           |  as well as the hour: when they disagree (by the system,
 *           |  the Night theme at golden hour) the world's own ground
 *           |  shows and the hour is a hue of it (layers.ts held), so
 *           |  the ink the guard holds is held on whatever is behind.
 *           |  Never loaded in the first download: world.ts imports it
 *           |  when the page is idle. All the time it takes comes from
 *           |  hooks.now(), so a test or a preview drives it. At rest
 *           |  nothing here has a timer: the minute tick is the ambient
 *           |  clock's (state/ambient.ts), which sleeps while hidden.
 * ------------------------------------------------------------------
 */

import { LIGHT_KEY, showWorld, type World } from '@nvx/aperture';
import { clamp } from './colour';
import { type Handover, makeHandover } from './guard';
import type { BarBox, Fid, TileBox } from './layers';
import { Layers } from './layers';
import { buildCurves, type Curves, daySide, inWindow, type LightPlan, phaseName, phiAt } from './phases';
import type { EngineConfig } from './plan';
import { targetsOf, watchTargets } from './targets';
import { ALL_VARS, declarations, sameColour, TOKEN_NAMES, type Tokens } from './tokens';

export interface EngineHooks {
  /** Why nothing may change now (a drag, an approval, Presentation mode), or null. */
  busy(): string | null;
  /** A hand has been still for a few seconds, or nobody can see the window. */
  idle(): boolean;
  reduced(): boolean;
  fidelity(): Fid;
  systemLight(): boolean;
  now(): Date;
  /** A theme's tokens, read off the page. */
  readTokens(world: World, look: string): Tokens | null;
  /** Where the tiles and bars are, as the page has them now. */
  boxes(): { tiles: TileBox[]; bars: BarBox[] };
  doc?: Document;
}

export type Reason = 'start' | 'tick' | 'choice' | 'system' | 'wake' | 'attrs' | 'preview';

/** The hour of day, to the minute. */
export const hoursOf = (d: Date): number => d.getHours() + d.getMinutes() / 60;

interface Applied {
  phi: number;
  side: World;
  vars: Map<string, string | null>;
}

export interface Preview {
  stop(): void;
  readonly done: Promise<void>;
}

/** How long a resize must be quiet before the light is laid out again (FG1). */
export const RESIZE_SETTLE_MS = 200;

export class Engine {
  private cfg: EngineConfig;
  private readonly hooks: EngineHooks;
  private readonly doc: Document;
  private TD: Tokens | null = null;
  private TN: Tokens | null = null;
  private handover: Handover | null = null;
  private curves: Curves | null = null;
  private layers: Layers | null = null;
  private host: HTMLElement | null = null;
  private applied: Applied = { phi: Number.NaN, side: 'light', vars: new Map() };
  private cache = new Map<number, ReturnType<Handover['surfAt']>>();
  private t = 0;
  private pv: { t: number } | null = null;
  private fid: Fid = 'balanced';
  private unwatch: (() => void)[] = [];
  private measuring = 0;
  private resizer: ResizeObserver | null = null;
  private watched = new Set<Element>();
  private seenBoxes = '';
  private mutation: MutationObserver | null = null;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  /** The lowest contrast the guard reported since the last handover began, for the settings line and tests. */
  lowest = { body: 99, meta: 99 };
  /** Whether the light is running: false when this page has nothing to read a theme from. */
  ok = false;

  constructor(cfg: EngineConfig, hooks: EngineHooks) {
    this.cfg = cfg;
    this.hooks = hooks;
    this.doc = hooks.doc ?? document;
  }

  private plan(): LightPlan {
    return { mode: this.cfg.mode, s: this.cfg.s, e: this.cfg.e, tr: this.cfg.tr };
  }

  /** Read both themes and build everything. Safe to call again: it starts over. */
  start(): boolean {
    this.stopObservers();
    this.layers?.dispose();
    this.layers = null;
    this.host?.remove();
    this.host = null;
    this.cache.clear();
    const TD = this.hooks.readTokens('light', this.cfg.dayLook);
    const TN = this.hooks.readTokens('dark', this.cfg.nightLook);
    if (!TD || !TN) {
      this.ok = false;
      return false;
    }
    this.TD = TD;
    this.TN = TN;
    this.fid = this.hooks.fidelity();
    this.handover = makeHandover(TD, TN, this.cfg.mode === 'two' ? 'two' : 'one');
    this.curves = buildCurves(this.plan());
    const layers = new Layers({
      TD,
      TN,
      plan: this.plan(),
      curves: this.curves,
      fid: this.fid,
      dayLook: this.cfg.dayLook,
      nightLook: this.cfg.nightLook,
      by: this.cfg.by,
      doc: this.doc,
    });
    this.layers = layers;
    const host = this.doc.createElement('div');
    host.className = 'lc';
    host.dataset.fid = this.fid;
    host.appendChild(layers.back);
    host.appendChild(layers.front);
    this.doc.body.prepend(host);
    this.host = host;
    this.doc.documentElement.setAttribute('data-lc', '');
    this.measure(true);
    this.observe();
    this.ok = true;
    this.applied = { phi: Number.NaN, side: 'light', vars: this.applied.vars };
    this.render('start');
    void layers.cloudImages();
    return true;
  }

  /** A different choice: take the new plan and start over. */
  configure(cfg: EngineConfig): void {
    const same = JSON.stringify(cfg) === JSON.stringify(this.cfg);
    this.cfg = cfg;
    if (!same || !this.ok) this.start();
    else this.render('choice');
  }

  /** Whatever the world is now, say so on the page: the choice changed, the system changed, a minute passed. */
  sync(reason: Reason): void {
    if (!this.ok || (this.pv && reason !== 'choice')) return;
    this.render(reason);
  }

  // ---- the phase it is, for the dial and its tooltip ----

  phase(): string {
    if (!this.curves) return '';
    return phaseName(this.plan(), this.curves, this.t);
  }

  // ---- the surfaces ----

  private surf(phi: number) {
    // Fine enough to tell the two sides of the flip apart (0.4999 and 0.5), which are different surfaces.
    const key = Math.round(phi * 100_000);
    let r = this.cache.get(key);
    if (!r) {
      r = (this.handover as Handover).surfAt(phi);
      this.cache.set(key, r);
      if (this.cache.size > 400) for (const k of [...this.cache.keys()].slice(0, 200)) this.cache.delete(k);
    }
    return r;
  }

  private want(t: number): number {
    const m = this.cfg.mode;
    if (m === 'night') return 1;
    if (m === 'day') return 0;
    if (this.cfg.by === 'system') return this.hooks.systemLight() ? 0 : 1;
    const phi = phiAt(this.plan(), t);
    // At the very minute of a flip the new theme is already on: Day from the start of Day, Night from its end.
    return Math.abs(phi - 0.5) < 1e-6 && daySide(this.plan(), t) ? 0.4999 : phi;
  }

  /** Put the surfaces at `phi`: the properties, the world and the theme. One batch, one task. */
  private apply(phi: number, fadeMs: number): void {
    const { S, twins, stat } = this.surf(phi);
    const side: World = phi >= 0.5 ? 'dark' : 'light';
    const look = side === 'light' ? this.cfg.dayLook : this.cfg.nightLook;
    const pure = (side === 'light' ? this.TD : this.TN) as Tokens;
    const edges = phi <= 0 || phi >= 1;
    const root = this.doc.documentElement;
    const next = new Map<string, string | null>();
    for (const name of TOKEN_NAMES) {
      const tok = S[name];
      const twin = twins[name];
      if (edges && sameColour(tok, pure[name]) && (!twin || sameColour(twin, pure[name]))) {
        for (const [prop] of declarations(name, tok)) next.set(prop, null);
      } else for (const [prop, value] of declarations(name, tok, twin)) next.set(prop, value);
    }
    // The world first, so a rule keyed on it and a property written here change in the same style recalculation.
    showWorld(side, look, fadeMs);
    for (const [prop, value] of next) {
      if (this.applied.vars.get(prop) === value) continue;
      if (value === null) root.style.removeProperty(prop);
      else root.style.setProperty(prop, value);
    }
    this.applied = { phi, side, vars: next };
    if (!this.pv) this.remember(phi, side, next);
    if (!edges) {
      this.lowest.body = Math.min(this.lowest.body, stat.body, stat.ink3);
      this.lowest.meta = Math.min(this.lowest.meta, stat.meta);
    }
  }

  /** Inside a handover, keep what was written so a reload paints the same surfaces. Outside, forget it. */
  private remember(phi: number, side: World, vars: Map<string, string | null>) {
    try {
      if (phi <= 0 || phi >= 1) {
        localStorage.removeItem(LIGHT_KEY);
        return;
      }
      const written: Record<string, string> = {};
      for (const [k, v] of vars) if (v !== null) written[k] = v;
      localStorage.setItem(LIGHT_KEY, JSON.stringify({ at: Date.now(), side, vars: written }));
    } catch {
      /* private mode: a reload shows the plain theme for a moment, nothing worse */
    }
  }

  /** Move the surfaces toward `phi`, under the rails: wait while something is held, and flip only when still. */
  private reach(phi: number, reason: Reason): void {
    const cur = this.applied.phi;
    if (Number.isNaN(cur)) {
      this.apply(phi, 0);
      return;
    }
    if (phi === cur) return;
    const explicit = reason === 'choice' || reason === 'attrs' || reason === 'preview';
    const fade = this.hooks.reduced() ? 140 : 520;
    if (explicit) {
      this.apply(phi, reason === 'choice' ? fade : 0);
      return;
    }
    // A system change is the person's own doing, but it still waits its turn behind a drag or an approval.
    if (this.hooks.busy()) return;
    const crosses = cur < 0.5 !== phi < 0.5;
    if (crosses && this.cfg.by !== 'system' && this.cfg.mode === 'two' && !this.hooks.idle()) {
      // Wait at the near edge of the grey band: still readable, and the flip is made when the hand is still.
      const edge = phi >= 0.5 ? 0.4999 : 0.5001;
      const eff = phi >= 0.5 ? Math.min(phi, edge) : Math.max(phi, edge);
      if (eff !== cur && (phi >= 0.5 ? eff > cur : eff < cur)) this.apply(eff, 0);
      return;
    }
    if (crosses && this.cfg.by === 'system' && !this.hooks.idle()) return;
    // The flip: a swap in one frame, or for Reduced motion and for the system, one quiet fade.
    const quiet = crosses && (this.hooks.reduced() || this.cfg.by === 'system' || this.cfg.mode !== 'two');
    this.apply(phi, quiet ? fade : 0);
  }

  private render(reason: Reason): void {
    if (!this.layers) return;
    const t = this.pv ? this.pv.t : hoursOf(this.hooks.now());
    this.t = t;
    this.reach(this.want(t), reason);
    const side = this.applied.side === 'light' ? 'day' : 'night';
    this.layers.frame(t, side);
    this.updateDials(t);
    this.warm(t);
  }

  /** Make the next minute's surfaces ready, so the flip does no sums. */
  private warm(t: number) {
    if (this.pv || this.cfg.mode !== 'two' || this.cfg.by === 'system') return;
    const plan = this.plan();
    const next = (t + 1 / 60) % 24;
    if (inWindow(plan, next)) this.surf(phiAt(plan, next));
  }

  // ---- the dial ----

  private updateDials(t: number) {
    if (!this.layers) return;
    const plan = this.plan();
    const D = (plan.e < plan.s ? plan.e + 24 : plan.e) - plan.s;
    const tt = ((t % 24) + 24) % 24;
    const day =
      plan.mode !== 'night' && (plan.s <= plan.e ? tt >= plan.s && tt < plan.e : tt >= plan.s || tt < plan.e);
    const u = clamp(((((tt - plan.s) % 24) + 24) % 24) / D);
    const un = clamp(((((tt - plan.e) % 24) + 24) % 24) / (24 - D));
    const prog = day ? u : un;
    const ang = Math.PI * clamp(prog);
    const cx = 10 - 8 * Math.cos(ang);
    const cy = 14 - 8 * Math.sin(ang);
    const [top, bot] = this.layers.sky(t);
    const name = this.phase();
    for (const el of targetsOf('dial')) {
      const sky = el.querySelector<SVGElement>('.lc-sky');
      const sun = el.querySelector<SVGElement>('.lc-sun');
      const moon = el.querySelector<SVGElement>('.lc-moon');
      if (!sky || !sun || !moon) continue;
      sky.style.fill = `oklch(${((top[0] + bot[0]) / 2).toFixed(3)} ${((top[1] + bot[1]) / 2).toFixed(3)} ${((((top[2] + bot[2]) / 2) * 180) / Math.PI).toFixed(1)})`;
      sun.style.display = day ? '' : 'none';
      moon.style.display = day ? 'none' : '';
      (day ? sun : moon).setAttribute('transform', `translate(${cx.toFixed(2)} ${cy.toFixed(2)})`);
      el.dataset.phase = name;
      el.setAttribute('aria-label', `Light: ${name.toLowerCase()}`);
    }
  }

  // ---- the page: where the tiles are, and what changes the tokens ----

  private measure(now = false) {
    const run = () => {
      this.measuring = 0;
      if (!this.layers) return;
      const { tiles, bars } = this.hooks.boxes();
      this.watch();
      // Only a change in where things are is worth redrawing: a resize observer reports once when it starts,
      // and that must not start another round (the light holds no loop at rest).
      const key = JSON.stringify([tiles, bars]);
      if (key === this.seenBoxes) return;
      this.seenBoxes = key;
      this.layers.setBoxes(tiles, bars);
      this.layers.frame(this.t, this.applied.side === 'light' ? 'day' : 'night');
    };
    if (now) return run();
    if (this.measuring) return;
    this.measuring = requestAnimationFrame(run);
  }

  /** Keep one resize observer on exactly the tiles and bars the screens have registered. */
  private watch() {
    if (typeof ResizeObserver === 'undefined') return;
    this.resizer ??= new ResizeObserver(() => this.measure());
    const now = new Set<Element>([...targetsOf('tile'), ...targetsOf('bar')]);
    for (const el of this.watched)
      if (!now.has(el)) {
        this.resizer.unobserve(el);
        this.watched.delete(el);
      }
    for (const el of now)
      if (!this.watched.has(el)) {
        this.resizer.observe(el);
        this.watched.add(el);
      }
  }

  private observe() {
    this.unwatch.push(watchTargets(() => this.measure()));
    // Redraw for a new size only once the resize has settled: dragging a window edge draws nothing on the way.
    let settling: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(settling);
      settling = setTimeout(() => this.measure(), RESIZE_SETTLE_MS);
    };
    window.addEventListener('resize', onResize);
    this.unwatch.push(() => {
      clearTimeout(settling);
      window.removeEventListener('resize', onResize);
    });
    if (typeof MutationObserver !== 'undefined') {
      // What a person's accent, ground tint, contrast or gilt choice does to the tokens, or the fidelity: start over.
      this.mutation = new MutationObserver(() => {
        if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
        this.rebuildTimer = setTimeout(() => {
          this.rebuildTimer = null;
          this.start();
        }, 120);
      });
      this.mutation.observe(this.doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-accent', 'data-tint', 'data-contrast', 'data-gilt', 'data-fid', 'data-fx'],
      });
    }
  }

  private stopObservers() {
    for (const u of this.unwatch.splice(0)) u();
    this.resizer?.disconnect();
    this.resizer = null;
    this.watched.clear();
    this.seenBoxes = '';
    this.mutation?.disconnect();
    this.mutation = null;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = null;
    if (this.measuring) cancelAnimationFrame(this.measuring);
    this.measuring = 0;
  }

  // ---- Preview a day ----

  /**
   * Play 24 hours in about 20 seconds from the time it is now, so the person sees what they chose. It runs
   * the same light and the same handover; only the clock is quick, slower inside the handover windows. With
   * Reduced motion it steps an hour at a time instead. `stop()` ends it where it is and puts the real time back.
   */
  preview(): Preview {
    let stopped = false;
    let finish: () => void = () => undefined;
    const done = new Promise<void>((r) => {
      finish = r;
    });
    if (!this.ok) {
      finish();
      return { stop: () => undefined, done };
    }
    const plan = this.plan();
    const start = hoursOf(this.hooks.now());
    this.pv = { t: start };
    const root = this.doc.documentElement;
    root.setAttribute('data-lc-play', '');
    const end = (restore = true) => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      clearTimeout(step);
      for (const [type, fn] of stops) this.doc.removeEventListener(type, fn, true);
      root.removeAttribute('data-lc-play');
      this.pv = null;
      if (restore) {
        this.applied = { ...this.applied, phi: Number.NaN };
        this.render('attrs');
      }
      finish();
    };
    // Any input ends it, so the person is never held in front of it.
    const stops: [string, EventListener][] = ['pointerdown', 'keydown', 'wheel'].map((type) => [
      type,
      () => end(),
    ]);
    for (const [type, fn] of stops) this.doc.addEventListener(type, fn, true);
    let raf = 0;
    let step: ReturnType<typeof setTimeout> | undefined;
    let elapsed = 0;
    let lastPhi = Number.NaN;
    let lastAt = 0;
    const frame = (t: number) => {
      if (!this.pv) return;
      this.pv.t = ((t % 24) + 24) % 24;
      this.t = this.pv.t;
      const phi = this.want(this.t);
      // The surfaces change only inside a handover, in small steps, ten a second at most.
      const now = performance.now();
      if (
        Number.isNaN(lastPhi) ||
        phi === 0 ||
        phi === 1 ||
        (Math.abs(phi - lastPhi) >= 0.023 && now - lastAt >= 100)
      ) {
        if (phi !== lastPhi) {
          this.apply(phi, 0);
          lastPhi = phi;
          lastAt = now;
        }
      }
      this.layers?.frame(this.t, this.applied.side === 'light' ? 'day' : 'night');
      this.updateDials(this.t);
    };
    if (this.hooks.reduced()) {
      // Reduced motion: an hour at a time, each step a plain change.
      let hour = 0;
      const next = () => {
        if (stopped) return;
        frame(start + hour);
        hour += 1;
        if (hour > 24) return end();
        step = setTimeout(next, 900);
      };
      next();
    } else {
      let last = performance.now();
      const loop = (nowMs: number) => {
        if (stopped) return;
        const dt = Math.min(0.1, (nowMs - last) / 1000);
        last = nowMs;
        const t = start + elapsed;
        const slow = inWindow(plan, ((t % 24) + 24) % 24) ? 0.35 : 1;
        const adv = dt * 1.4 * slow;
        elapsed += adv;
        frame(start + elapsed);
        if (elapsed >= 24) return end();
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }
    return { stop: () => end(), done };
  }

  // ---- ending ----

  /** Take everything away: the layers, the properties, the attribute. The page is the plain theme again. */
  stop(): void {
    this.stopObservers();
    this.layers?.dispose();
    this.layers = null;
    this.host?.remove();
    this.host = null;
    const root = this.doc.documentElement;
    for (const prop of ALL_VARS) root.style.removeProperty(prop);
    this.applied = { phi: Number.NaN, side: this.applied.side, vars: new Map() };
    root.removeAttribute('data-lc');
    root.removeAttribute('data-lc-play');
    try {
      localStorage.removeItem(LIGHT_KEY);
    } catch {
      /* nothing was stored */
    }
    this.ok = false;
  }
}
