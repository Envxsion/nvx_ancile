/**
 * ------------------------------------------------------------------
 *  Title    |  The light cycle on a page
 *  Ref      |  ST1 Â§13 (ST1e) Â· ST1e A3 to A6, D
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Drive the engine with a clock of the test's own, on the
 *           |  real tokens of the shipped pair: the surfaces move only
 *           |  inside the handover windows, the world flips at the
 *           |  flip minute and no other, nothing changes during a
 *           |  drag, an approval or Presentation mode, the flip waits
 *           |  for a still hand and is a swap in one frame (a quiet
 *           |  fade with Reduced motion), at rest nothing holds a
 *           |  timer, and per frame only opacity and transform change.
 *  How      |  The pixel check of the same handovers, in Chromium, is
 *           |  tests/gallery/specs/light.spec.ts; this one needs no
 *           |  browser.
 * ------------------------------------------------------------------
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIGHT_KEY } from '@nvx/aperture';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine, type EngineHooks } from '../src/light/engine';
import { FILLS } from '../src/light/guard';
import { HOLD_HUE, Layers } from '../src/light/layers';
import { buildCurves } from '../src/light/phases';
import { type EngineConfig, engineConfig } from '../src/light/plan';
import { addTarget } from '../src/light/targets';
import { ALL_VARS, type Tokens, tokensFrom } from '../src/light/tokens';
import { tokensFor } from './tokenCss';

let TD: Tokens;
let TN: Tokens;
beforeAll(() => {
  const read = (theme: 'light' | 'dark', look: string) => {
    const t = tokensFor({ theme, look });
    return tokensFrom((p) => t[p]);
  };
  TD = read('light', 'lime');
  TN = read('dark', 'basalt');
});

const CFG: EngineConfig = {
  mode: 'two',
  by: 'times',
  s: 7,
  e: 18.5,
  tr: 60,
  dayLook: 'lime',
  nightLook: 'basalt',
};

interface State {
  clock: Date;
  held: string | null;
  still: boolean;
  reduced: boolean;
  light: boolean;
  fid: 'performance' | 'balanced' | 'beautiful';
}

interface Rig {
  engine: Engine;
  /** What the hooks read: change it between steps. */
  s: State;
  at(h: number, m: number): void;
}

function rig(cfg: EngineConfig = CFG): Rig {
  const s: State = {
    clock: new Date(2026, 9, 27, 12, 0),
    held: null,
    still: true,
    reduced: false,
    light: true,
    fid: 'balanced',
  };
  const hooks: EngineHooks = {
    busy: () => s.held,
    idle: () => s.still,
    reduced: () => s.reduced,
    fidelity: () => s.fid,
    systemLight: () => s.light,
    now: () => s.clock,
    readTokens: (world) => (world === 'light' ? TD : TN),
    boxes: () => ({
      tiles: [{ x: 254, y: 44, w: 1180, h: 850, radius: '14px', clip: '' }],
      bars: [{ x: 6, y: 0, w: 1428, h: 44, top: true }],
    }),
  };
  return {
    engine: new Engine(cfg, hooks),
    s,
    at: (hh, mm) => {
      s.clock = new Date(2026, 9, 27, hh, mm);
    },
  };
}

const root = () => document.documentElement;
const inline = () => ALL_VARS.filter((p) => root().style.getPropertyValue(p) !== '');

beforeEach(() => {
  for (const a of [...root().attributes]) if (a.name.startsWith('data-')) root().removeAttribute(a.name);
  root().removeAttribute('style');
  root().dataset.theme = 'light';
  root().dataset.look = 'lime';
  root().dataset.fid = 'balanced';
  document.body.innerHTML = '';
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('starting', () => {
  it('builds the room, sets data-lc, and shows the Day theme at noon with its own tokens', () => {
    const { engine } = rig();
    expect(engine.start()).toBe(true);
    expect(root().hasAttribute('data-lc')).toBe(true);
    expect(document.querySelector('.lc-back')).not.toBeNull();
    expect(document.querySelector('.lc-front')).not.toBeNull();
    expect(root().dataset.theme).toBe('light');
    expect(root().dataset.look).toBe('lime');
    // Outside a handover the theme's own tokens are on the page, with nothing written over them but the ink the guard had to hold.
    expect(inline().length).toBeLessThan(8);
    engine.stop();
  });

  it('takes the whole room away again when it stops', () => {
    const { engine } = rig();
    engine.start();
    engine.stop();
    expect(document.querySelector('.lc')).toBeNull();
    expect(root().hasAttribute('data-lc')).toBe(false);
    expect(inline()).toEqual([]);
    expect(localStorage.getItem(LIGHT_KEY)).toBeNull();
  });

  it('does nothing, and says so, where the page has no theme to read', () => {
    const e = new Engine(CFG, {
      busy: () => null,
      idle: () => true,
      reduced: () => false,
      fidelity: () => 'balanced',
      systemLight: () => true,
      now: () => new Date(),
      readTokens: () => null,
      boxes: () => ({ tiles: [], bars: [] }),
    });
    expect(e.start()).toBe(false);
    expect(e.ok).toBe(false);
    expect(document.querySelector('.lc')).toBeNull();
  });
});

describe('the handover at dusk', () => {
  it('moves the surfaces only inside the window, flips at the flip minute and not before', () => {
    const r = rig();
    r.engine.start();
    const surface = () => root().style.getPropertyValue('--surface');
    r.at(17, 0);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    const before = surface();
    r.at(17, 29);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    expect(surface()).toBe(before);
    // Inside the window the surfaces have moved, still the Day theme.
    r.at(18, 10);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    expect(surface()).not.toBe('');
    expect(surface()).not.toBe(before);
    // The minute before the flip is still Day, the flip minute is Night, with its look.
    r.at(18, 29);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    r.at(18, 30);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    expect(root().dataset.look).toBe('basalt');
    // After the window it is the Night theme's own tokens again.
    r.at(19, 31);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    expect(inline().length).toBeLessThan(8);
    expect(localStorage.getItem(LIGHT_KEY)).toBeNull();
    r.engine.stop();
  });

  it('keeps every text colour at 4.5:1 or more through both windows, minute by minute', () => {
    const r = rig();
    r.engine.start();
    for (const [from, to] of [
      [17 * 60 + 30, 19 * 60 + 30],
      [6 * 60, 8 * 60],
    ] as const)
      for (let m = from; m <= to; m++) {
        r.at(Math.floor(m / 60), m % 60);
        r.engine.sync('tick');
      }
    expect(r.engine.lowest.body).toBeGreaterThanOrEqual(4.5);
    expect(r.engine.lowest.meta).toBeGreaterThanOrEqual(4.5);
    r.engine.stop();
  });

  it('remembers the surfaces inside a window, so a reload paints the same, and forgets them outside', () => {
    const r = rig();
    r.engine.start();
    r.at(18, 10);
    r.engine.sync('tick');
    const kept = JSON.parse(localStorage.getItem(LIGHT_KEY) ?? 'null') as {
      side: string;
      vars: Record<string, string>;
    };
    expect(kept.side).toBe('light');
    expect(kept.vars['--surface']).toBe(root().style.getPropertyValue('--surface'));
    r.at(21, 0);
    r.engine.sync('tick');
    expect(localStorage.getItem(LIGHT_KEY)).toBeNull();
    r.engine.stop();
  });

  it('runs the dawn the other way, Night to Day at the scheduleâ€™s start', () => {
    const r = rig();
    r.at(5, 0);
    r.engine.start();
    expect(root().dataset.theme).toBe('dark');
    r.at(6, 59);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    r.at(7, 0);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    r.engine.stop();
  });

  it('puts the new sideâ€™s ink on at the flip minute, whichever way it comes (dark by Day, light by Night)', () => {
    const lightness = (prop: string) => {
      const m = /rgb\((\d+) (\d+) (\d+)/.exec(root().style.getPropertyValue(prop));
      return m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : -1;
    };
    const r = rig();
    // The minute before the flip is computed ahead of time; the flip's own surfaces must not be that minute's.
    r.at(6, 58);
    r.engine.start();
    r.at(6, 59);
    r.engine.sync('tick');
    expect(lightness('--ink')).toBeGreaterThan(180);
    r.at(7, 0);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    expect(lightness('--ink-2')).toBeLessThan(80);
    r.at(18, 29);
    r.engine.sync('tick');
    expect(lightness('--ink-2')).toBeLessThan(80);
    r.at(18, 30);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    expect(lightness('--ink-2')).toBeGreaterThan(180);
    r.engine.stop();
  });

  it('stays put at the flip for every transition length', () => {
    for (const tr of [30, 45, 60, 75, 90]) {
      const r = rig({ ...CFG, tr });
      r.at(18, 29);
      r.engine.start();
      expect(root().dataset.theme, `tr ${tr} 18:29`).toBe('light');
      r.at(18, 30);
      r.engine.sync('tick');
      expect(root().dataset.theme, `tr ${tr} 18:30`).toBe('dark');
      r.engine.stop();
    }
  });
});

describe('the guard rails', () => {
  it('changes nothing while something is dragged, an approval is open or Presentation mode is on', () => {
    for (const reason of ['drag', 'approval', 'presentation']) {
      const r = rig();
      r.at(17, 59);
      r.engine.start();
      const css = root().style.cssText;
      r.s.held = reason;
      r.at(18, 20);
      r.engine.sync('tick');
      r.at(18, 31);
      r.engine.sync('tick');
      expect(root().style.cssText, reason).toBe(css);
      expect(root().dataset.theme, reason).toBe('light');
      // It resumes where the clock is when the hold ends.
      r.s.held = null;
      r.engine.sync('tick');
      expect(root().dataset.theme, `${reason} resumed`).toBe('dark');
      r.engine.stop();
    }
  });

  it('waits at the edge of the grey band until a hand is still, still readable, then flips', () => {
    const r = rig();
    r.at(18, 0);
    r.engine.start();
    r.s.still = false;
    r.at(18, 45);
    r.engine.sync('tick');
    // Past the flip by the clock, but the Day theme waits.
    expect(root().dataset.theme).toBe('light');
    const edge = root().style.getPropertyValue('--surface');
    expect(edge).not.toBe('');
    r.at(18, 50);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('light');
    expect(root().style.getPropertyValue('--surface')).toBe(edge);
    r.s.still = true;
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    r.engine.stop();
  });

  it('flips in one frame with no fade, and with Reduced motion in one quiet fade', () => {
    vi.useFakeTimers();
    const r = rig();
    r.at(18, 29);
    r.engine.start();
    const seen: boolean[] = [];
    const mo = new MutationObserver(() => seen.push(root().hasAttribute('data-theme-switching')));
    mo.observe(root(), { attributes: true });
    r.at(18, 30);
    r.engine.sync('tick');
    expect(root().hasAttribute('data-theme-switching')).toBe(false);
    r.engine.stop();
    mo.disconnect();

    const q = rig();
    q.s.reduced = true;
    q.at(18, 29);
    q.engine.start();
    q.at(18, 30);
    q.engine.sync('tick');
    expect(root().hasAttribute('data-theme-switching')).toBe(true);
    vi.advanceTimersByTime(140);
    expect(root().hasAttribute('data-theme-switching')).toBe(false);
    q.engine.stop();
  });

  it('applies a choice at once, even while something is held', () => {
    const r = rig();
    r.engine.start();
    r.s.held = 'drag';
    r.at(21, 0);
    r.engine.sync('choice');
    expect(root().dataset.theme).toBe('dark');
    r.engine.stop();
  });
});

describe('one theme, and the system', () => {
  it('keeps the Night theme all day with its light still following the clock', () => {
    const r = rig({ ...CFG, mode: 'night' });
    r.at(12, 0);
    r.engine.start();
    expect(root().dataset.theme).toBe('dark');
    r.at(13, 0);
    r.engine.sync('tick');
    expect(root().dataset.theme).toBe('dark');
    expect(document.querySelectorAll('.lc-ph').length).toBeGreaterThan(8);
    r.engine.stop();
  });

  it('keeps the Day theme all night too', () => {
    const r = rig({ ...CFG, mode: 'day' });
    r.at(2, 0);
    r.engine.start();
    expect(root().dataset.theme).toBe('light');
    r.engine.stop();
  });

  it('follows the system: flips when it does, in a quiet fade, at an idle moment', () => {
    vi.useFakeTimers();
    const r = rig({ ...CFG, by: 'system' });
    r.engine.start();
    expect(root().dataset.theme).toBe('light');
    r.s.light = false;
    r.s.still = false;
    r.engine.sync('system');
    expect(root().dataset.theme).toBe('light');
    r.s.still = true;
    r.engine.sync('system');
    expect(root().dataset.theme).toBe('dark');
    expect(root().hasAttribute('data-theme-switching')).toBe(true);
    r.engine.stop();
  });
});

describe('at rest', () => {
  it('holds no timer at all, however many minutes pass', () => {
    vi.useFakeTimers();
    const r = rig();
    r.at(11, 0);
    r.engine.start();
    for (let m = 0; m < 90; m++) {
      r.at(11 + Math.floor(m / 60), m % 60);
      r.engine.sync('tick');
    }
    expect(vi.getTimerCount()).toBe(0);
    r.engine.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('at rest, a resize observer that reports when it starts', () => {
  it('starts no loop: the light draws again only when something has moved', async () => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'],
    });
    // Every observer reports once as soon as it is told to watch an element.
    class Reports {
      constructor(private cb: () => void) {}
      observe() {
        queueMicrotask(this.cb);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', Reports);
    let frames = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames++;
      return raf(cb);
    }) as typeof window.requestAnimationFrame;
    const tile = document.createElement('div');
    document.body.append(tile);
    const remove = addTarget(tile, 'tile');
    const r = rig();
    r.engine.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(frames).toBeLessThanOrEqual(2);
    r.engine.stop();
    remove();
    window.requestAnimationFrame = raf;
    vi.unstubAllGlobals();
  });
});

describe('what a frame changes', () => {
  const props = (el: HTMLElement) =>
    Object.fromEntries(
      el.style.cssText
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
    );

  it('is only opacity, transform and whether a layer is shown, never a filter or a colour', () => {
    const curves = buildCurves({ mode: 'two', s: 7, e: 18.5, tr: 60 });
    const layers = new Layers({
      TD,
      TN,
      plan: { mode: 'two', s: 7, e: 18.5, tr: 60 },
      curves,
      fid: 'beautiful',
      dayLook: 'lime',
      nightLook: 'basalt',
    });
    document.body.append(layers.back, layers.front);
    layers.setBoxes(
      [{ x: 254, y: 44, w: 900, h: 800, radius: '14px', clip: '' }],
      [{ x: 0, y: 0, w: 1400, h: 44, top: true }],
    );
    // Rims are drawn the first time a phase comes up, so walk the whole day once before looking for what a frame changes.
    for (let t = 0; t < 24; t += 0.25) layers.frame(t, t > 18.5 || t < 7 ? 'night' : 'day');
    layers.frame(9, 'day');
    const all = () => [...document.querySelectorAll<HTMLElement>('.lc-back *, .lc-front *')];
    const snap = () => new Map(all().map((el) => [el, props(el)]));
    const a = snap();
    const changed = new Set<string>();
    for (const t of [9.2, 11, 13.4, 16, 17.2, 19.5, 22, 1.5, 4.8, 6.7]) {
      layers.frame(t, t > 18.5 || t < 7 ? 'night' : 'day');
      const b = snap();
      for (const [el, now] of b) {
        const was = a.get(el) ?? {};
        for (const k of new Set([...Object.keys(was), ...Object.keys(now)]))
          if (was[k] !== now[k]) changed.add(k);
      }
      for (const [el, now] of b) a.set(el, now);
    }
    expect([...changed].sort()).toEqual(
      ['display', 'opacity', 'transform', 'z-index'].filter((k) => changed.has(k)).sort(),
    );
    for (const bad of [
      'filter',
      'background',
      'color',
      'width',
      'height',
      'left',
      'top',
      'box-shadow',
      'backdrop-filter',
    ])
      expect(changed.has(bad), bad).toBe(false);
    layers.dispose();
  });

  it('shows no texture, pool, star, mote or cast in the lowest fidelity, and the minute is the quantum of time', () => {
    const plan = { mode: 'two' as const, s: 7, e: 18.5, tr: 60 };
    const curves = buildCurves(plan);
    const layers = new Layers({
      TD,
      TN,
      plan,
      curves,
      fid: 'performance',
      dayLook: 'lime',
      nightLook: 'basalt',
    });
    document.body.append(layers.back, layers.front);
    layers.setBoxes([{ x: 254, y: 44, w: 900, h: 800, radius: '14px', clip: '' }], []);
    for (const t of [3, 9, 13, 17.4, 21]) {
      layers.frame(t, t > 18.5 || t < 7 ? 'night' : 'day');
      for (const sel of ['.lc-tex', '.lc-pool', '.lc-stars', '.lc-motes', '.lc-cast'])
        for (const el of document.querySelectorAll<HTMLElement>(sel))
          expect(el.style.display, `${sel} at ${t}`).toBe('none');
    }
    layers.dispose();
  });

  it('shows the faint stars only in Beautiful, at night', () => {
    const plan = { mode: 'two' as const, s: 7, e: 18.5, tr: 60 };
    for (const [fid, shown] of [
      ['balanced', false],
      ['beautiful', true],
    ] as const) {
      const layers = new Layers({
        TD,
        TN,
        plan,
        curves: buildCurves(plan),
        fid,
        dayLook: 'lime',
        nightLook: 'basalt',
      });
      document.body.append(layers.back, layers.front);
      layers.setBoxes([], []);
      layers.frame(0, 'night');
      expect((document.querySelector('.lc-stars') as HTMLElement).style.display === '', fid).toBe(shown);
      layers.dispose();
    }
  });
});

describe('the ground follows the world, not only the hour', () => {
  const plan = { mode: 'two' as const, s: 7, e: 18.5, tr: 60 };
  const room = (
    fid: 'performance' | 'balanced' | 'beautiful' = 'beautiful',
    by?: 'system' | 'times' | 'sun',
  ) => {
    const layers = new Layers({
      TD,
      TN,
      plan,
      curves: buildCurves(plan),
      fid,
      dayLook: 'lime',
      nightLook: 'basalt',
      ...(by ? { by } : {}),
    });
    document.body.append(layers.back, layers.front);
    layers.setBoxes(
      [{ x: 254, y: 44, w: 900, h: 800, radius: '14px', clip: '' }],
      [{ x: 0, y: 0, w: 1400, h: 44, top: true }],
    );
    return layers;
  };
  const hold = () => document.querySelector('.lc-hold') as HTMLElement;
  const shown = (el: Element) => (el as HTMLElement).style.display !== 'none';
  const opacityOf = (el: Element) => Number((el as HTMLElement).style.opacity || 1);
  /** The most of the hour's own ground any shown phase layer keeps. */
  const phasesKept = () =>
    Math.max(0, ...[...document.querySelectorAll('.lc-ph')].filter(shown).map((el) => opacityOf(el)));

  it('holds the Night ground at 5 pm (golden hour on this plan) when the world is Night, as the system can make it: the hour is a hue of 5%', () => {
    const layers = room();
    layers.frame(17, 'night');
    expect(shown(hold())).toBe(true);
    expect(phasesKept()).toBeLessThanOrEqual(HOLD_HUE + 1e-9);
    expect(phasesKept()).toBeGreaterThan(0);
    // The hour's sky is left out: no warm cloud, pool or mote on the Night ground, and Night's own texture shows.
    for (const sel of ['.lc-cl', '.lc-pool', '.lc-motes', '.lc-stars'])
      for (const el of document.querySelectorAll(sel)) expect(shown(el), sel).toBe(false);
    expect(shown(document.querySelector('.lc-tex--night') as HTMLElement)).toBe(true);
    expect(shown(document.querySelector('.lc-tex--day') as HTMLElement)).toBe(false);
    // The bars take a hue of the light, not its tint.
    for (const bt of document.querySelectorAll('.lc-bt'))
      if (shown(bt)) expect(opacityOf(bt)).toBeLessThan(0.1);
    layers.dispose();
  });

  it('holds the Day ground at midnight when the world is Day, and with no stars on it', () => {
    const layers = room();
    layers.frame(0.5, 'day');
    expect(shown(hold())).toBe(true);
    expect(phasesKept()).toBeLessThanOrEqual(HOLD_HUE + 1e-9);
    expect(shown(document.querySelector('.lc-stars') as HTMLElement)).toBe(false);
    expect(shown(document.querySelector('.lc-tex--day') as HTMLElement)).toBe(true);
    layers.dispose();
  });

  it('draws the hour whole when the world and the clock agree, and in a handover window', () => {
    const layers = room();
    for (const [t, world] of [
      [12, 'day'],
      [19.75, 'night'],
      [2, 'night'],
      [18.5, 'night'],
      [7, 'day'],
    ] as const) {
      layers.frame(t, world);
      expect(shown(hold()), `${t} ${world}`).toBe(false);
      expect(phasesKept(), `${t} ${world}`).toBe(1);
    }
    // Inside a window the phases are the matched midpoint of the two themes: neither world is held.
    layers.frame(18.4, 'day');
    expect(shown(hold())).toBe(false);
    layers.dispose();
  });

  it('by the system, holds the world inside a window too: the world never follows the clock there, and the dusk midpoint is a mid tone', () => {
    for (const world of ['day', 'night'] as const) {
      const layers = room('balanced', 'system');
      layers.frame(18.6, world);
      expect(shown(hold()), world).toBe(true);
      expect(phasesKept(), world).toBeLessThanOrEqual(HOLD_HUE + 1e-9);
      layers.dispose();
    }
    // By set times or the sun the window is the world's own handover, and the phases are drawn whole.
    for (const by of ['times', 'sun'] as const) {
      const layers = room('balanced', by);
      layers.frame(18.6, 'night');
      expect(shown(hold()), by).toBe(false);
      layers.dispose();
    }
  });

  it('is held back to the hour with one theme all day: those phases already draw from that theme', () => {
    for (const mode of ['night', 'day'] as const) {
      const p = { mode, s: 7, e: 18.5, tr: 60 };
      const layers = new Layers({
        TD,
        TN,
        plan: p,
        curves: buildCurves(p),
        fid: 'balanced',
        dayLook: 'lime',
        nightLook: 'basalt',
      });
      document.body.append(layers.back);
      layers.frame(19.75, mode);
      expect(shown(hold()), mode).toBe(false);
      layers.dispose();
    }
  });

  it('reads the page tokens: the world ground is the ground and --ground-a, which the ink guard holds ink to', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'styles', 'light.css'), 'utf8');
    expect(css).toMatch(
      /\.lc-hold\s*\{[^}]*linear-gradient\(180deg,\s*var\(--ground-a\),\s*var\(--ground\)\)/,
    );
    expect(FILLS).toEqual(expect.arrayContaining(['ground', 'gA']));
  });
});

describe('Preview a day', () => {
  it('plays 24 hours and puts the real time back', async () => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'],
    });
    const r = rig();
    r.at(12, 0);
    r.engine.start();
    const p = r.engine.preview();
    expect(root().hasAttribute('data-lc-play')).toBe(true);
    const seen = new Set<string>();
    for (let i = 0; i < 4000 && root().hasAttribute('data-lc-play'); i++) {
      vi.advanceTimersByTime(16);
      seen.add(root().dataset.theme ?? '');
    }
    await p.done;
    expect(root().hasAttribute('data-lc-play')).toBe(false);
    // It went through both worlds, and came back to noon: Day.
    expect(seen.has('dark')).toBe(true);
    expect(seen.has('light')).toBe(true);
    expect(root().dataset.theme).toBe('light');
    r.engine.stop();
  });

  it('takes about twenty seconds of the clock for a day', async () => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'],
    });
    const r = rig();
    r.at(12, 0);
    r.engine.start();
    const p = r.engine.preview();
    let ms = 0;
    while (root().hasAttribute('data-lc-play') && ms < 60_000) {
      vi.advanceTimersByTime(16);
      ms += 16;
    }
    await p.done;
    expect(ms).toBeGreaterThan(15_000);
    expect(ms).toBeLessThan(26_000);
    r.engine.stop();
  });

  it('stops on any input', async () => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'],
    });
    const r = rig();
    r.engine.start();
    const p = r.engine.preview();
    vi.advanceTimersByTime(500);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await p.done;
    expect(root().hasAttribute('data-lc-play')).toBe(false);
    r.engine.stop();
  });

  it('steps an hour at a time with Reduced motion, each step a plain change', async () => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'],
    });
    const r = rig();
    r.s.reduced = true;
    r.at(12, 0);
    r.engine.start();
    const p = r.engine.preview();
    let rafs = 0;
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafs++;
      return raf(cb);
    }) as typeof window.requestAnimationFrame;
    for (let i = 0; i < 40; i++) vi.advanceTimersByTime(900);
    await p.done;
    window.requestAnimationFrame = raf;
    expect(rafs).toBe(0);
    expect(root().hasAttribute('data-lc-play')).toBe(false);
    r.engine.stop();
  });
});

describe('what it makes of a choice', () => {
  it('takes the new plan and starts over, with the new themes', () => {
    const r = rig();
    r.at(12, 0);
    r.engine.start();
    r.engine.configure(
      engineConfig({ v: 1, mode: 'two', by: 'times', from: 780, to: 1020, day: 'lime', night: 'basalt' }, 30),
    );
    expect(root().dataset.theme).toBe('dark');
    expect(document.querySelectorAll('.lc').length).toBe(1);
    r.engine.stop();
  });
});
