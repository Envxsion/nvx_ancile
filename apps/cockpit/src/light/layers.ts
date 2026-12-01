/**
 * ------------------------------------------------------------------
 *  Title    |  The light's layers
 *  Ref      |  ST1 §13 "Smooth by construction"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything the light cycle draws, as elements built
 *           |  once and then only faded and moved: a ground for each
 *           |  phase (crossfaded two at a time), the textures, clouds,
 *           |  pools of light, stars and motes, the rims on the edges
 *           |  of tiles facing the sun, the casts the tiles throw into
 *           |  the gutters, and a tint for the bars.
 *  How      |  new Layers(...) builds the room: two containers, one
 *           |  behind the app (layer 0 and 1) and one in front of its
 *           |  tiles (the rims). setBoxes() lays the casts, the rims and
 *           |  the bar backings over the tiles and bars the app has
 *           |  registered. frame(t) is the only thing that runs as time
 *           |  passes: it writes opacity and transform, and shows or
 *           |  hides a layer (display), and nothing else; no filter is
 *           |  ever animated, and a shadow is a box-shadow drawn once.
 *  Note     |  The ground follows the world, not only the hour: when
 *           |  the two disagree (the system's Night at golden hour) the
 *           |  world's own ground is drawn from its tokens and the
 *           |  hour's phases are left at a hue of it (HOLD_HUE, 5%),
 *           |  so ink held to those tokens (guard.ts) holds on it.
 *           |  Fidelity is read when the room is built. Performance:
 *           |  no texture, cloud image, pool, star, mote or cast, and
 *           |  time is quantised to the minute. Balanced adds the
 *           |  texture, clouds, pools and casts, still. Beautiful adds
 *           |  the faint stars and the motes (FG1: the Effects mode is
 *           |  the one switch for detail). The cloud bitmaps are drawn
 *           |  once per tint and kept, so a change of mode or a rebuild
 *           |  does not draw them again.
 *           |  TODO(phase-6): D12 (the cast mark): the sun and moon
 *           |  shadow of the mark the study draws is not built here.
 * ------------------------------------------------------------------
 */

import { textureUrl, textureUrlFor } from '@nvx/aperture';
import { clamp, hueDeg, type Lch, mixLch, rgba, triple } from './colour';
import { type Dusk, lampOf, type Pal, paletteOf, phaseSpec, type Rim, type Spec } from './palette';
import type { Curves, LightPlan } from './phases';
import { daySide, inWindow, LAMP_LEVEL, PHASE_NAMES, TRACKS, type TrackName } from './phases';
import type { Tokens } from './tokens';

export type Fid = 'performance' | 'balanced' | 'beautiful';

/** A tile as measured: where it is, and the shape of its corners. */
export interface TileBox {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: string;
  clip: string;
}
export interface BarBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** A bar along the top of the window is lit from above; one below it from beneath. */
  top: boolean;
}

export interface LayersConfig {
  TD: Tokens;
  TN: Tokens;
  plan: LightPlan;
  curves: Curves;
  fid: Fid;
  /** Looks for the two textures. */
  dayLook: string;
  nightLook: string;
  /** What decides the world: the system's own choice, set times or the sun. Absent: times. */
  by?: 'system' | 'times' | 'sun';
  doc?: Document;
}

/** Cloud bitmaps by tint (FG1): drawn once, then reused by every rebuild. */
const cloudKept = new Map<string, string>();

const FW = 1440;
const FH = 900;

/**
 * How much of the hour's own ground and tint is kept when the clock and the world disagree (the Night theme at golden
 * hour, which the system's choice can bring about): 5%, a hue and no more (at most 8%). The rest is the world's own
 * ground. At 8% a warm sky still lifted the Night ground just past what the quiet ink holds 4.5:1 on (4.2:1).
 */
export const HOLD_HUE = 0.05;
/** How strong the world's own texture is while the ground is held to it (the evening value of Night's track). */
const HOLD_TEXTURE = 0.8;

type Seen = Record<string, string>;
const seen = new WeakMap<HTMLElement, Seen>();
/** Write a style property only when it changes. */
function put(el: HTMLElement, prop: 'opacity' | 'transform', v: string) {
  let s = seen.get(el);
  if (!s) {
    s = {};
    seen.set(el, s);
  }
  if (s[prop] !== v) {
    s[prop] = v;
    el.style[prop] = v;
  }
}
const shown = new WeakMap<HTMLElement, boolean>();
function vis(el: HTMLElement, on: boolean) {
  if (shown.get(el) !== on) {
    shown.set(el, on);
    el.style.display = on ? '' : 'none';
  }
}
const wrap24 = (t: number) => ((t % 24) + 24) % 24;
const f3 = (n: number) => n.toFixed(3);

function starsSvg(seed: number, count: number, fill: string, hf = 1, r0 = 0.6, r1 = 0.9): string {
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  const W = FW;
  const H = FH * hf;
  const dots: string[] = [];
  for (let i = 0; i < count; i++)
    dots.push(
      `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * H * (hf === 1 ? 0.95 : 1)).toFixed(0)}" r="${(r0 + rnd() * r1).toFixed(2)}" fill="${fill}" opacity="${(0.35 + rnd() * 0.65).toFixed(2)}"/>`,
    );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${dots.join('')}</svg>`;
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

export class Layers {
  readonly back: HTMLElement;
  readonly front: HTMLElement;
  private readonly doc: Document;
  private readonly cfg: LayersConfig;
  private readonly phases: HTMLElement[] = [];
  /** The world's own ground (--ground-a to --ground), under every phase: shown when the clock and the world differ. */
  private readonly hold: HTMLElement;
  private readonly specs: Spec[] = [];
  private readonly skies: [Lch, Lch][] = [];
  private rims = new Map<number, HTMLElement[]>();
  private readonly texD: HTMLElement;
  private readonly texN: HTMLElement;
  private readonly clouds: HTMLElement[] = [];
  private readonly pools: HTMLElement[] = [];
  private readonly stars: HTMLElement;
  private readonly motes: HTMLElement;
  private casts: [HTMLElement, HTMLElement][] = [];
  private bars: { el: HTMLElement; tints: HTMLElement[]; scale: number }[] = [];
  private tiles: TileBox[] = [];
  private seg = -1;
  private disposed = false;
  private readonly p: Pal[];

  constructor(cfg: LayersConfig) {
    this.cfg = cfg;
    const doc = cfg.doc ?? document;
    this.doc = doc;
    const mk = (cls: string, tag = 'div') => {
      const el = doc.createElement(tag);
      el.className = cls;
      el.setAttribute('aria-hidden', 'true');
      return el;
    };
    this.back = mk('lc-back');
    this.front = mk('lc-front');
    this.back.setAttribute('aria-hidden', 'true');
    this.front.setAttribute('aria-hidden', 'true');
    // The ground the world in force would have without the clock. It reads the page's own tokens (which the
    // handover writes), so it is the same ground the ink guard holds every ink to (guard.ts FILLS).
    this.hold = mk('lc-hold');
    this.hold.style.display = 'none';
    this.back.appendChild(this.hold);
    const { plan, TD, TN } = cfg;
    const PD = paletteOf(TD);
    const PN = paletteOf(TN);
    const mode = plan.mode;
    const dayP = mode === 'night' ? PN : PD;
    const nightP = (i: number): Pal => (mode === 'day' ? lampOf(PD, LAMP_LEVEL[i] ?? 0) : PN);
    this.p = [dayP, PN];
    const dusk: Dusk = {
      dayBase: mode === 'night' ? PN.base : PD.base,
      nightBase: mode === 'day' ? lampOf(PD, 0.6).base : PN.base,
      violet: mode === 'day' ? mixLch(PD.light, PD.cool, 0.5) : PN.light,
      warm: mode === 'night' ? PN.warm : PD.warm,
    };
    cfg.curves.anchors.forEach((a, idx) => {
      const spec = phaseSpec(a.k, dayP, nightP(a.k), dusk);
      this.specs[idx] = spec;
      this.skies[idx] = spec.sky;
      const el = mk('lc-ph');
      el.style.background = spec.css;
      el.style.display = 'none';
      el.dataset.k = String(a.k);
      this.back.appendChild(el);
      this.phases.push(el);
    });
    // The textures of the two themes, each faded by its own track (fidelity.css hides them in Performance).
    // In Performance no texture is built at all: the layer is an empty box. Lime plaster and Basalt are built
    // here at once; the other six (TT1) are a chunk of their own, drawn when it arrives (a room that was
    // disposed meanwhile is left alone).
    const tex = (world: 'day' | 'night', look: string, T: Tokens) => {
      const el = mk(`lc-tex lc-tex--${world}`);
      el.dataset.look = look;
      const colours = {
        shade: triple(T.shade.lch),
        light: triple(T.light.lch),
        glow1: triple(T.glow1.lch),
        glow2: triple(T.glow2.lch),
      };
      if (cfg.fid !== 'performance' && (look === 'lime' || look === 'basalt')) {
        el.style.backgroundImage = textureUrl(look, FW, FH, 11, colours);
      } else if (cfg.fid !== 'performance') {
        void textureUrlFor(look, FW, FH, 11, colours)
          .then((url) => {
            if (url && !this.disposed) el.style.backgroundImage = url;
          })
          .catch(() => {
            /* the layer stays plain: a missing texture is not a fault */
          });
      }
      el.style.display = 'none';
      this.back.appendChild(el);
      return el;
    };
    this.texD = tex('day', cfg.dayLook, TD);
    this.texN = tex('night', cfg.nightLook, TN);
    // Clouds: cool grey, warm, moonlit haze. Tinted copies of one image (cloudImages), a flat tint until it is in.
    const cloudTints: Lch[] = [
      [clamp(dayP.base[0] - 0.16), dayP.base[1] * 0.6, hueDeg(250)],
      mixLch([clamp(dayP.base[0] - 0.05), dayP.base[1], dayP.base[2]], dayP.warm, 0.5),
      [clamp(PN.base[0] + 0.17), PN.base[1] * 0.6, hueDeg(262)],
    ];
    for (const [k, c] of cloudTints.entries()) {
      const el = mk(`lc-cl lc-cl--${'abn'[k]}`);
      el.style.setProperty('--lc-cc', `rgb(${triple(c)})`);
      el.style.display = 'none';
      this.back.appendChild(el);
      this.clouds.push(el);
    }
    // Pools of light that move across the ground in the late morning.
    for (const [k, [x, y]] of (
      [
        [8, 17],
        [36, 48],
        [65, 12],
      ] as const
    ).entries()) {
      const el = mk('lc-pool');
      el.style.left = `${x}%`;
      el.style.top = `${y}%`;
      el.style.background = `radial-gradient(closest-side,${rgba([clamp(dayP.light[0] + 0.02), dayP.light[1] * 0.6, dayP.light[2]], 0.42)},transparent)`;
      el.dataset.k = String(k);
      el.style.display = 'none';
      this.back.appendChild(el);
      this.pools.push(el);
    }
    this.stars = mk('lc-stars');
    this.stars.style.backgroundImage = svgUrl(
      starsSvg(7, 90, `rgb(${triple(mixLch(PN.light, [0.92, 0.02, hueDeg(250)], 0.7))})`),
    );
    this.stars.style.display = 'none';
    this.back.appendChild(this.stars);
    this.motes = mk('lc-motes');
    this.motes.style.backgroundImage = svgUrl(
      starsSvg(11, 34, `rgb(${triple([clamp(PD.warm[0] + 0.1), PD.warm[1], PD.warm[2]])})`, 2, 1.2, 1.6),
    );
    this.motes.style.display = 'none';
    this.back.appendChild(this.motes);
    void PHASE_NAMES;
  }

  /** Draw the cloud image in three tints. Asynchronous; a flat tint stands in until it is done. */
  async cloudImages(): Promise<void> {
    if (this.cfg.fid === 'performance') return;
    // Kept per tint: the bitmap does not depend on the screen, so a rebuild (a new mode, a new size) reuses it.
    if (this.clouds.every((el) => cloudKept.has(el.style.getPropertyValue('--lc-cc')))) {
      for (const el of this.clouds) {
        el.style.backgroundImage = cloudKept.get(el.style.getPropertyValue('--lc-cc')) as string;
        el.classList.add('lc-cl--img');
      }
      return;
    }
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="450"><filter id="f" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".004 .0065" numOctaves="3" seed="7" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1.9 0 0 0 -.62"/><feGaussianBlur stdDeviation="9"/></filter><rect width="720" height="450" filter="url(#f)"/></svg>';
    const img = new Image();
    const loaded = new Promise<boolean>((res) => {
      img.onload = () => res(true);
      img.onerror = () => res(false);
    });
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    if (!(await loaded)) return;
    try {
      for (const el of this.clouds) {
        const cv = this.doc.createElement('canvas');
        cv.width = 720;
        cv.height = 450;
        const x = cv.getContext('2d');
        if (!x) return;
        x.drawImage(img, 0, 0);
        x.globalCompositeOperation = 'source-in';
        x.fillStyle = el.style.getPropertyValue('--lc-cc');
        x.fillRect(0, 0, 720, 450);
        const url = `url("${cv.toDataURL('image/png')}")`;
        cloudKept.set(el.style.getPropertyValue('--lc-cc'), url);
        el.style.backgroundImage = url;
        el.classList.add('lc-cl--img');
      }
    } catch {
      /* no canvas here (a test, a locked-down browser): the flat tint stays */
    }
  }

  /** Lay the casts, the rims and the bar backings over the tiles and bars as they are now. */
  setBoxes(tiles: TileBox[], bars: BarBox[]): void {
    this.tiles = tiles;
    for (const [a, b] of this.casts) {
      a.remove();
      b.remove();
    }
    this.casts = [];
    for (const els of this.rims.values()) for (const el of els) el.remove();
    this.rims = new Map();
    for (const b of this.bars) b.el.remove();
    this.bars = [];
    const mk = (cls: string) => {
      const el = this.doc.createElement('div');
      el.className = cls;
      el.setAttribute('aria-hidden', 'true');
      return el;
    };
    // Each tile's cast lives in the ground, behind it: a crisp and a soft copy, drawn once, then only moved and faded.
    const sh = (this.p[0] as Pal).shade;
    const shade = `rgb(${triple([clamp(sh[0] - 0.12), sh[1], sh[2]])})`;
    for (const t of tiles) {
      const make = (blur: number) => {
        const el = mk('lc-cast');
        el.style.cssText = `left:${t.x + 6}px;top:${t.y + 6}px;width:${Math.max(0, t.w - 12)}px;height:${Math.max(0, t.h - 12)}px;border-radius:${t.radius};background:${shade};box-shadow:0 0 ${blur}px ${blur / 2}px ${shade};display:none`;
        this.back.appendChild(el);
        return el;
      };
      this.casts.push([make(6), make(20)]);
    }
    // Each bar sits on its own backing (the token ground, a hair lighter at its lit edge) with a tint for each phase over it.
    for (const b of bars) {
      const el = mk('lc-bar');
      el.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;background:linear-gradient(180deg,${b.top ? 'var(--ground-a),var(--ground)' : 'var(--ground),var(--ground-b)'})`;
      const tints = this.specs.map((s) => {
        const c = mixLch(s.sky[0], s.sky[1], 0.3);
        const tint: Lch = [0.72, clamp(c[1] * 1.7 + 0.02, 0.035, 0.09), c[2]];
        const i = mk('lc-bt');
        i.style.background = `rgb(${triple(tint)})`;
        i.style.display = 'none';
        el.appendChild(i);
        return i;
      });
      this.back.appendChild(el);
      // A tall bar (the sidebar) carries a good deal of text and a good deal of area: it takes a fainter tint than a thin one.
      this.bars.push({ el, tints, scale: b.h > 120 ? 0.55 : 1 });
    }
    this.seg = -1;
  }

  /** Hairline strips along the edges of the tiles, the ones facing the sun a little brighter, with a faint spill into the gutter. */
  private rimsFor(idx: number): HTMLElement[] {
    const have = this.rims.get(idx);
    if (have) return have;
    const rim: Rim = (this.specs[idx] as Spec).rim;
    const a = (rim.ang * Math.PI) / 180;
    const toSun: [number, number] = [-Math.sin(a), Math.cos(a)];
    const col = `rgb(${triple(rim.c)}`;
    const out: HTMLElement[] = [];
    for (const t of this.tiles) {
      const box = this.doc.createElement('div');
      box.className = 'lc-rimbox';
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = `left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;border-radius:${t.radius};${t.clip ? `clip-path:${t.clip};` : ''}display:none`;
      const spill = this.doc.createElement('div');
      spill.className = 'lc-spillbox';
      spill.setAttribute('aria-hidden', 'true');
      spill.style.cssText = `left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;display:none`;
      const add = (parent: HTMLElement, css: string, alpha: number) => {
        const el = this.doc.createElement('i');
        el.className = 'lc-rs';
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = css;
        el.dataset.a = alpha.toFixed(3);
        parent.appendChild(el);
      };
      for (const [nx, ny, side] of [
        [0, -1, 'top'],
        [0, 1, 'bottom'],
        [-1, 0, 'left'],
        [1, 0, 'right'],
      ] as const) {
        const f = Math.max(0, nx * toSun[0] + ny * toSun[1]);
        // UO1g: a hairline on every edge (1 to 1.25 px); the edge facing the sun is brighter, never a band.
        const th = 1 + 0.25 * f * f;
        const al = clamp(0.14 + 0.6 * f);
        const r = {
          top: `left:0;top:0;width:100%;height:${th}px`,
          bottom: `left:0;bottom:0;width:100%;height:${th}px`,
          left: `left:0;top:0;width:${th}px;height:100%`,
          right: `right:0;top:0;width:${th}px;height:100%`,
        }[side];
        add(box, `${r};background:${col})`, al);
        if (f > 0.35) {
          const gl = 6;
          const s = {
            top: `left:0;top:-${gl}px;width:100%;height:${gl}px;background:linear-gradient(to top,${col}/.5),transparent)`,
            bottom: `left:0;top:100%;width:100%;height:${gl}px;background:linear-gradient(to bottom,${col}/.5),transparent)`,
            left: `left:-${gl}px;top:0;width:${gl}px;height:100%;background:linear-gradient(to left,${col}/.5),transparent)`,
            right: `left:100%;top:0;width:${gl}px;height:100%;background:linear-gradient(to right,${col}/.5),transparent)`,
          }[side];
          add(spill, s, 0.22 * f);
        }
      }
      this.front.appendChild(box);
      this.front.appendChild(spill);
      out.push(box, spill);
    }
    this.rims.set(idx, out);
    return out;
  }

  /** The sky at hour `t`, at the top and the horizon, for the dial. */
  sky(t: number): [Lch, Lch] {
    const { curves } = this.cfg;
    const p = curves.progress(wrap24(t));
    const n = curves.n;
    const fl = Math.floor(p);
    const i = ((fl % n) + n) % n;
    const j = (i + 1) % n;
    const x = p - fl;
    const f = x * x * (3 - 2 * x);
    const a = this.skies[i] as [Lch, Lch];
    const b = this.skies[j] as [Lch, Lch];
    return [mixLch(a[0], b[0], f), mixLch(a[1], b[1], f)];
  }

  /**
   * Whether the ground is held to the world and not to the hour. With two themes the world can go against the clock:
   * the system's choice, or a flip that waits for a still hand, puts the Night theme under the golden hour or the Day
   * theme under midnight. The ground then takes the polarity of the world in force, whatever the hour, and carries
   * the hour only as a hue (HOLD_HUE). With one theme all day (mode day or night) the phases already draw from that
   * theme's own palette, and inside a handover window the phases are the matched midpoint of the two: neither holds.
   */
  private held(tt: number, world: 'day' | 'night'): boolean {
    const { plan, by } = this.cfg;
    if (plan.mode !== 'two') return false;
    // By the system the world never follows the clock's windows, so in a window the matched midpoint of the two
    // themes (a mid-tone grade) would sit round either world: the ground is held there too.
    if (inWindow(plan, tt)) return by === 'system';
    return world !== (daySide(plan, tt) ? 'day' : 'night');
  }

  /** One frame: opacity and transform on layers that already exist, and which of them are shown. Nothing else. */
  frame(t: number, world: 'day' | 'night'): void {
    const { curves, plan } = this.cfg;
    const fid = this.cfg.fid;
    const tt = wrap24(t);
    const held = this.held(tt, world);
    /** What is kept of the hour's own ground, light and tint: all of it, or a hue. */
    const hour = held ? HOLD_HUE : 1;
    vis(this.hold, held);
    put(this.hold, 'opacity', held ? '1' : '0');
    const te = fid === 'performance' ? Math.floor(tt * 60) / 60 : tt;
    const tr = (k: TrackName) => curves.track(k, te);
    const p = curves.progress(te);
    const n = curves.n;
    const fl = Math.floor(p);
    const i = ((fl % n) + n) % n;
    const x = p - fl;
    const j = (i + 1) % n;
    const f = x * x * (3 - 2 * x);
    if (this.seg !== i) {
      this.phases.forEach((el, k) => {
        const on = k === i || k === j;
        vis(el, on);
        el.style.zIndex = k === j ? '-1' : '-2';
      });
      for (const [k, els] of this.rims) for (const el of els) vis(el, k === i || k === j);
      this.rimsFor(i);
      this.rimsFor(j);
      for (const idx of [i, j]) for (const el of this.rims.get(idx) ?? []) vis(el, true);
      for (const [k, els] of this.rims) if (k !== i && k !== j) for (const el of els) vis(el, false);
      this.seg = i;
      const br = TRACKS.breath[curves.anchors[x < 0.5 ? i : j]?.k ?? 0] ?? 3.6;
      // The pace of a live rim's breath by Night (light.css reads it on the page's own slabs, so it lives on <html>).
      this.doc.documentElement.style.setProperty('--lc-breath', `${br}s`);
    }
    const pi = this.phases[i] as HTMLElement;
    const pj = this.phases[j] as HTMLElement;
    const whole = held ? f3(hour) : '1';
    put(pi, 'opacity', f > 0.996 ? '0' : whole);
    put(pj, 'opacity', f > 0.996 ? whole : f3(f * hour));
    vis(pi, f <= 0.996);
    vis(pj, f > 0.004);
    {
      const ri = (1 - f) * (TRACKS.rim[curves.anchors[i]?.k ?? 0] ?? 1);
      const rj = f * (TRACKS.rim[curves.anchors[j]?.k ?? 0] ?? 1);
      for (const [idx, w] of [
        [i, ri],
        [j, rj],
      ] as const)
        for (const box of this.rims.get(idx) ?? [])
          for (const r of Array.from(box.children) as HTMLElement[])
            put(r, 'opacity', f3(w * Number(r.dataset.a ?? 1)));
    }
    // Held to the world: its own texture, not the one the hour would draw. And no clouds, pools, motes or stars, which
    // belong to the hour's sky.
    const td = held ? (world === 'day' ? HOLD_TEXTURE : 0) : clamp(tr('texD'));
    const tn = held ? (world === 'night' ? HOLD_TEXTURE : 0) : clamp(tr('texN'));
    const tex = fid !== 'performance';
    vis(this.texD, tex && td > 0.004);
    vis(this.texN, tex && tn > 0.004);
    put(this.texD, 'opacity', f3(td));
    put(this.texN, 'opacity', f3(tn));
    const cl = held ? 0 : clamp(tr('cloud'));
    [0.58, 0.52, 0.36].forEach((mx, k) => {
      const el = this.clouds[k] as HTMLElement;
      const o = cl * clamp(tr((['cwA', 'cwB', 'cwN'] as const)[k] as TrackName)) * mx;
      vis(el, o > 0.004);
      put(el, 'opacity', f3(o));
      // The drift is the clock's: one tile's width a day, so nothing moves between minutes.
      if (o > 0.004 && fid !== 'performance')
        put(el, 'transform', `translateX(${(-(te * 60) % FW).toFixed(0)}px)`);
    });
    const po = held ? 0 : clamp(tr('pools'));
    const D = (plan.e < plan.s ? plan.e + 24 : plan.e) - plan.s;
    this.pools.forEach((el, k) => {
      vis(el, po > 0.004 && fid !== 'performance');
      put(el, 'opacity', f3(po));
      if (po > 0.004)
        put(
          el,
          'transform',
          `translate(${((te - (plan.s + 0.3 * D)) * (70 + k * 22)).toFixed(0)}px,${(Math.sin(te * 1.7 + k * 2) * 14).toFixed(0)}px)`,
        );
    });
    // Stars and motes are Beautiful's details: the Effects mode (FG1) is the one switch for them.
    const fx = fid === 'beautiful';
    const st = fx && !held ? clamp(tr('stars')) : 0;
    const mo = fx && !held ? clamp(tr('motes')) : 0;
    vis(this.stars, st > 0.004);
    vis(this.motes, mo > 0.004);
    put(this.stars, 'opacity', f3(st));
    put(this.motes, 'opacity', f3(mo));
    // The tiles' own casts, in the gutters, and the bars' tint.
    {
      const day = world === 'day';
      const cx = day ? tr('castX') : 0;
      const cy = day ? tr('castY') : 12;
      const sf = clamp(tr('castSoft'));
      const co = fid === 'performance' ? 0 : day ? clamp(tr('castO')) * 0.32 : 0.5;
      const tv = `translate(${cx.toFixed(1)}px,${cy.toFixed(1)}px)`;
      const o0 = co * (1 - sf);
      const o1 = co * sf;
      for (const [a, b] of this.casts) {
        vis(a, o0 > 0.004);
        vis(b, o1 > 0.004);
        if (o0 > 0.004) {
          put(a, 'transform', tv);
          put(a, 'opacity', f3(o0));
        }
        if (o1 > 0.004) {
          put(b, 'transform', tv);
          put(b, 'opacity', f3(o1));
        }
      }
      const ba = clamp(tr('barA'));
      for (const bar of this.bars)
        bar.tints.forEach((el, kk) => {
          const on = kk === i || kk === j;
          vis(el, on);
          if (on) put(el, 'opacity', f3((kk === i ? 1 - f : f) * ba * bar.scale * hour));
        });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.doc.documentElement.style.removeProperty('--lc-breath');
    this.back.remove();
    this.front.remove();
  }
}
