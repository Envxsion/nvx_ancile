/**
 * ------------------------------------------------------------------
 *  Title    |  What each phase looks like
 *  Ref      |  ST1 §13 "A character for every phase"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The ground grade, the sky colours and the colour of the
 *           |  rim for each of the eleven phases, drawn only from the
 *           |  chosen theme's own tokens: nothing here is a literal
 *           |  colour. Before dawn is a cool blue-grey with one thin
 *           |  warm line; the morning is cloudy, even and cool; late
 *           |  morning warms toward neutral; noon is the brightest
 *           |  and cleanest; the afternoon warms and the light swings;
 *           |  golden hour is amber with a warm rim; dusk is the
 *           |  rose-to-violet grade; the evening is deep indigo; the
 *           |  small hours are the stillest; and before dawn the
 *           |  ground lifts to slate blue.
 *  How      |  phaseSpec(i, ...) gives one phase's CSS background (a
 *           |  stack of gradients over a flat base), its two sky
 *           |  colours (the dial reads them) and its rim. Pure
 *           |  functions of colours: layers.ts turns them into
 *           |  elements once per theme pair, never per frame.
 *  Note     |  Ported from the approved light prototype (d14spec) with
 *           |  its numbers unchanged. Effects
 *           |  here are for layers 0 and 1 only: text never sits on
 *           |  them (it sits on tiles, and bars take the tint).
 * ------------------------------------------------------------------
 */

import { clamp, hueDeg, type Lch, mixLch, rgba, triple } from './colour';
import type { Tokens } from './tokens';

/** A theme's own colours, as the phases use them. */
export interface Pal {
  base: Lch;
  gA: Lch;
  gB: Lch;
  warm: Lch;
  cool: Lch;
  light: Lch;
  sig: Lch;
  shade: Lch;
}

export const paletteOf = (T: Tokens): Pal => ({
  base: T.ground.lch,
  gA: T.gA.lch,
  gB: T.gB.lch,
  warm: T.glow1.lch,
  cool: T.glow2.lch,
  light: T.light.lch,
  sig: T.sig.lch,
  shade: T.shade.lch,
});

const nz = (c: Lch, dl = 0, kc = 1, h = c[2]): Lch => [clamp(c[0] + dl), c[1] * kc, h];

/** A Day theme's own warm lamp-lit evening, for the night phases when one Day theme is worn all day. */
export function lampOf(P: Pal, f: number): Pal {
  const w = (c: Lch, k: number): Lch => mixLch(c, [c[0] * k, Math.max(c[1] * 1.2, 0.02), hueDeg(62)], f);
  return {
    base: w(P.base, 0.6),
    gA: w(P.gA, 0.62),
    gB: w(P.gB, 0.6),
    warm: P.warm,
    cool: mixLch(P.cool, [P.cool[0] * 0.6, P.cool[1], P.cool[2]], f),
    light: mixLch(P.light, P.warm, 0.5),
    sig: P.sig,
    shade: P.shade,
  };
}

export interface Dusk {
  dayBase: Lch;
  nightBase: Lch;
  violet: Lch;
  warm: Lch;
}

export interface Rim {
  c: Lch;
  /** The direction of the light, in degrees: tile edges facing it carry the thicker, brighter rim. */
  ang: number;
}

export interface Spec {
  css: string;
  /** The sky at the top and at the horizon, for the dial. */
  sky: [Lch, Lch];
  base: Lch;
  rim: Rim;
}

const R = (w: number, h: number, x: number, y: number, c: Lch, a: number, stop = 70) =>
  `radial-gradient(${w}% ${h}% at ${x}% ${y}%,${rgba(c, a)},transparent ${stop}%)`;
const G = (ang: number, c1: Lch, c2: Lch) => `linear-gradient(${ang}deg,${rgba(c1, 1)},${rgba(c2, 1)})`;

/** One phase. `i` is the index in PHASE_NAMES; Pd the Day palette, Pn the Night palette. */
export function phaseSpec(i: number, Pd: Pal, Pn: Pal, dusk: Dusk): Spec {
  const cl = (c: Lch, k: number): Lch => mixLch(c, [c[0], 0.008, hueDeg(250)], k);
  const blue = hueDeg(255);
  let top: Lch;
  let bot: Lch;
  let bg: string[];
  let rim: Rim;
  let base: Lch;
  if (i === 0) {
    // before dawn, by Day: cool blue-grey, low haze, no shadow, a thin warm line of first light low on the sunrise side
    top = mixLch(Pd.gA, [Pd.base[0] - 0.24, 0.056, blue], 0.94);
    bot = mixLch(Pd.base, [Pd.base[0] - 0.16, 0.048, blue], 0.94);
    base = bot;
    bg = [
      `linear-gradient(90deg,${rgba(Pd.warm, 0.95)},${rgba(Pd.warm, 0)} 50%) left bottom/100% 2px no-repeat`,
      R(60, 20, 10, 100, Pd.warm, 0.38, 100),
      R(100, 42, 50, 108, nz(bot, 0.06), 0.55, 100),
      G(180, top, bot),
    ];
    rim = { c: mixLch(Pd.cool, [0.86, 0.035, blue], 0.6), ang: 90 };
  } else if (i === 1) {
    // morning, cloudy: even, diffuse, cool-neutral
    top = nz(cl(Pd.gA, 0.78), -0.06);
    bot = nz(cl(Pd.base, 0.8), -0.11);
    base = bot;
    bg = [R(100, 70, 50, -12, nz(cl(Pd.light, 0.9), 0.02), 0.32, 70), G(180, top, bot)];
    rim = { c: [0.9, 0.014, hueDeg(248)], ang: 122 };
  } else if (i === 2) {
    // late morning: clouds parting, the light warms to neutral
    top = mixLch(Pd.gA, Pd.warm, 0.14);
    bot = mixLch(Pd.base, Pd.warm, 0.28);
    base = bot;
    bg = [R(75, 65, 28, -12, nz(Pd.light, 0, 0.5), 0.28, 66), G(180, top, bot)];
    rim = { c: nz(Pd.light, 0.02, 0.45), ang: 152 };
  } else if (i === 3) {
    // noon: the brightest and cleanest
    top = nz(Pd.gA, 0.045, 0.5);
    bot = nz(Pd.base, 0.055, 0.5);
    base = bot;
    bg = [R(85, 70, 50, -14, nz(Pd.light, 0.02, 0.4), 0.44, 66), G(180, top, bot)];
    rim = { c: [0.995, 0.004, hueDeg(90)], ang: 180 };
  } else if (i === 4) {
    // afternoon: warming a little, the light swings
    top = mixLch(Pd.gA, Pd.warm, 0.3);
    bot = nz(mixLch(Pd.base, Pd.warm, 0.4), -0.03);
    base = bot;
    bg = [R(75, 70, 20, -12, mixLch(Pd.light, Pd.warm, 0.4), 0.4, 68), G(180, top, bot)];
    rim = { c: mixLch(Pd.light, Pd.warm, 0.6), ang: 214 };
  } else if (i === 5) {
    // golden hour: amber light, long raking shadows, a warm rim on the edges facing the sun
    top = mixLch(Pd.gA, Pd.warm, 0.7);
    bot = nz(mixLch(Pd.base, Pd.warm, 0.92), -0.13, 1.35);
    base = bot;
    bg = [
      R(78, 65, 88, -8, nz(Pd.warm, 0, 1.3), 0.64, 66),
      R(70, 55, 100, 105, Pd.warm, 0.4, 70),
      G(180, top, bot),
    ];
    rim = { c: nz(Pd.warm, 0.04, 1.7), ang: 262 };
  } else if (i === 6) {
    // dusk: the matched midpoint of the two themes, with a rose-to-violet grade rising from the horizon edge
    const M = mixLch(dusk.dayBase, dusk.nightBase, 0.58);
    const violet = dusk.violet;
    const rose = mixLch(dusk.warm, violet, 0.45);
    top = mixLch(M, violet, 0.2);
    bot = M;
    base = M;
    bg = [
      `linear-gradient(0deg,${rgba(rose, 0.44)} 0,${rgba(mixLch(rose, violet, 0.5), 0.24)} 38%,transparent 78%)`,
      R(95, 48, 50, 112, violet, 0.3, 100),
      G(180, nz(top, -0.02), M),
    ];
    const r = mixLch(rose, nz(violet, 0.08), 0.35);
    rim = { c: [Math.min(0.8, r[0] + 0.04), Math.min(0.085, r[1]), r[2]], ang: 284 };
  } else if (i === 7) {
    // evening: deep indigo with the last violet low on the ground
    base = mixLch(Pn.base, [Pn.base[0] + 0.12, 0.08, hueDeg(278)], 0.72);
    top = nz(mixLch(Pn.gA, [Pn.gA[0] + 0.1, 0.07, hueDeg(282)], 0.7), 0.01);
    bot = mixLch(base, Pn.light, 0.3);
    bg = [
      R(100, 46, 50, 110, Pn.light, 0.34, 100),
      R(55, 50, 26, 18, Pn.warm, 0.17),
      R(50, 55, 86, 84, Pn.cool, 0.13),
      R(60, 55, 52, 46, Pn.gA, 0.7, 72),
    ];
    rim = { c: mixLch(Pn.light, Pn.sig, 0.4), ang: 300 };
  } else if (i === 8) {
    // midnight: the deepest and coolest
    base = mixLch(Pn.base, [Pn.base[0] * 0.32, Math.max(0.015, Pn.base[1] * 0.7), Pn.cool[2]], 0.9);
    top = nz(base, 0.01);
    bot = nz(base, -0.02);
    bg = [R(60, 55, 52, 46, nz(Pn.gA, -0.02), 0.5, 72), R(50, 55, 86, 84, Pn.cool, 0.1)];
    rim = { c: mixLch(Pn.light, [0.82, 0.05, hueDeg(262)], 0.55), ang: 178 };
  } else if (i === 9) {
    // small hours: the stillest light
    base = mixLch(Pn.base, [Pn.base[0] + 0.09, 0.06, Pn.cool[2]], 0.78);
    top = nz(base, 0.04);
    bot = nz(base, -0.012);
    bg = [R(60, 55, 52, 46, Pn.gA, 0.42, 72)];
    rim = { c: mixLch(Pn.light, [0.8, 0.045, hueDeg(262)], 0.6), ang: 214 };
  } else {
    // before dawn, by Night: the ground lifts to slate blue
    const h = mixLch([0.5, 0.1, Pn.cool[2]], [0.5, 0.1, hueDeg(250)], 0.4)[2];
    base = mixLch(Pn.base, [Math.min(0.52, Pn.base[0] + 0.28), 0.07, h], 0.72);
    top = nz(base, 0.05);
    bot = nz(base, 0.01);
    bg = [
      `linear-gradient(90deg,${rgba([0.78, 0.06, hueDeg(235)], 0.55)},${rgba([0.78, 0.06, hueDeg(235)], 0)} 55%) left bottom/100% 2px no-repeat`,
      R(100, 40, 50, 106, [base[0] + 0.14, 0.05, hueDeg(250)], 0.55, 100),
      G(180, top, base),
    ];
    rim = { c: [0.78, 0.06, hueDeg(246)], ang: 92 };
  }
  return { css: `${bg.join(',')},rgb(${triple(base)})`, sky: [top, bot], base, rim };
}
