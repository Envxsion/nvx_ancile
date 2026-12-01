/**
 * ------------------------------------------------------------------
 *  Title    |  The handover: surfaces that ease, ink that never dips
 *  Ref      |  ST1 §13 "A handover you don't notice"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Between the Day theme and the Night theme the surfaces
 *           |  move a little each minute instead of switching at once,
 *           |  and at no minute is any text below 4.5:1 on anything it
 *           |  can sit on. The first design (one fade at the middle)
 *           |  changed a mean 171 in 255 of the pixels in one go; this
 *           |  one changes about 3 between minutes and about 32 at the
 *           |  flip.
 *  How      |  Fills (tiles, wells, the ground) ease down to just above
 *           |  the narrow band of luminance in which no ink reaches
 *           |  4.7:1, cross it in one step at the flip minute together
 *           |  with the ink and the world, and ease on from just below
 *           |  it. Every ink is held at or above 4.7:1 all day and 5.0:1
 *           |  across the middle of the window, pulled toward the
 *           |  strongest ink of its own polarity where it must be.
 *           |  Chips, wells and raised fields keep 22% of their themes'
 *           |  own offsets from the tile. Mid-luminance fills take a
 *           |  dusk colour: rose before the flip, mauve at it, violet
 *           |  after, with hues from each theme's own light and glow.
 *  Note     |  Ported from the approved light prototype with its numbers
 *           |  unchanged. Pure: it takes two
 *           |  themes' tokens and gives colours back.
 *           |  The ground tokens are in FILLS because text can sit on
 *           |  the ground (a tile that has not painted its face yet).
 *           |  The guard holds ink to those tokens, so layers.ts draws
 *           |  the ground of the world in force from the same tokens
 *           |  whatever the hour (its `held` ground), and only a hue
 *           |  of the hour's own sky: the Night theme at golden hour
 *           |  once put light ink on tan (1.2 to 2.6:1).
 * ------------------------------------------------------------------
 */

import {
  clamp,
  contrastY,
  fromLch,
  hueDeg,
  hueDelta,
  type Lch,
  lightnessFor,
  luminance,
  luminanceOf,
  mixLch,
  over,
  smoothstep,
  type Tok,
  wrapHue,
} from './colour';
import { TOKEN_NAMES, type TokenName, type Tokens } from './tokens';

/** Text-bearing fills: ink sits on every one of these. */
export const FILLS = [
  'surfA',
  'surfB',
  'surf2',
  'raise',
  'well',
  'code',
  'ground',
  'gA',
  'gB',
] as const satisfies readonly TokenName[];
/** Colours that are text on a fill: held to a contrast floor. */
export const INKS = [
  'ink',
  'ink2',
  'ink3',
  'ok',
  'amber',
  'info',
  'fail',
  'sig',
  'gold',
  'gilt',
] as const satisfies readonly TokenName[];
/** Tokens that step at the flip instead of mixing: ink, status colours and the edges. */
const STEPPED: readonly TokenName[] = [...INKS, 'hair', 'hair2'];

export const BAND = {
  /** Relative luminance of the lowest fill just before the flip. */
  top: 0.198,
  /** Relative luminance of the highest fill just after it. */
  bot: 0.156,
  /** The share of a theme's own offsets from the tile that chips, wells and raised fields keep. */
  keep: 0.22,
  /** Chroma of the rose before the flip and the violet after it. */
  cPre: 0.048,
  cPost: 0.042,
} as const;

/**
 * Contrast floors: all day, and 0.3 to 0.4 more across the middle of a window. The study's 4.6 and 4.9 with a tenth added
 * for what rendering takes off a measured pixel (antialiasing, the bars' tint), so the rendered check holds 4.5.
 */
export const FLOOR = { ink: 4.7, status: 4.6 } as const;

const FILL_SET = new Set<string>(FILLS);
const STEP_SET = new Set<string>(STEPPED);
/** Colours that also colour a wash behind text (a selected row, a chip): their -rgb twin is the wash's colour. */
const TINTED = ['sig', 'info', 'ok', 'amber', 'fail', 'gilt', 'ink'] as const satisfies readonly TokenName[];

type Surfaces = Record<string, Tok>;

export interface Stat {
  /** The lowest contrast of body text and the status colours on any fill. */
  body: number;
  /** The lowest of the meta ink, the signal and the gold. */
  meta: number;
  ink3: number;
  inkMin: number;
  /** The lowest contrast of each guarded colour on any fill. */
  each: Record<string, number>;
}

interface Band {
  rose: readonly [number, number];
  violet: readonly [number, number];
  P: Record<string, Lch>;
  Q: Record<string, Lch>;
}

const sstep = smoothstep;

/** The hue path between a warm cream and a blue-black runs through green by the short way: go through rose and violet. */
function mixToken(A: Tok, B: Tok, u: number): Tok {
  let h1 = A.lch[2];
  let h2 = B.lch[2];
  if (A.lch[1] < 0.002) h1 = h2;
  if (B.lch[1] < 0.002) h2 = h1;
  let dh = hueDelta(h2, h1);
  const TP = 2 * Math.PI;
  const alt = dh > 0 ? dh - TP : dh + TP;
  const rose = hueDeg(340);
  const dist = (a: number, b: number) => Math.abs(hueDelta(a, b));
  if (dist(wrapHue(h1 + alt / 2), rose) < dist(wrapHue(h1 + dh / 2), rose)) dh = alt;
  const k = 1 - 0.55 * Math.sin(Math.PI * clamp(u)) ** 2;
  return {
    lch: [A.lch[0] + (B.lch[0] - A.lch[0]) * u, (A.lch[1] + (B.lch[1] - A.lch[1]) * u) * k, h1 + dh * u],
    a: A.a + (B.a - A.a) * u,
  };
}

function bandFor(TD: Tokens, TN: Tokens): Band {
  const mixHue = (a: number, b: number, u: number) => mixLch([0.7, 0.1, a], [0.7, 0.1, b], u)[2];
  const hRose = mixHue(TD.glow1.lch[2], hueDeg(350), 0.75);
  const hViolet = mixHue(TN.light.lch[2], hueDeg(292), 0.6);
  const hMauve = mixHue(hRose, hViolet, 0.5);
  const cMauve = (BAND.cPre + BAND.cPost) / 2;
  const dMin = Math.min(...FILLS.map((k) => TD[k].lch[0]));
  const nMax = Math.max(...FILLS.map((k) => TN[k].lch[0]));
  const Llo = lightnessFor(cMauve, hMauve, BAND.top);
  const Lhi = lightnessFor(cMauve, hMauve, BAND.bot);
  const P: Record<string, Lch> = {};
  const Q: Record<string, Lch> = {};
  for (const k of FILLS) {
    P[k] = [Llo + (TD[k].lch[0] - dMin) * BAND.keep, cMauve, hMauve];
    Q[k] = [Lhi - (nMax - TN[k].lch[0]) * BAND.keep, cMauve, hMauve];
  }
  return { rose: [BAND.cPre, hRose], violet: [BAND.cPost, hViolet], P, Q };
}

/** A pair's handover: ask it for the surfaces at any progress, 0 (Day) to 1 (Night). */
export interface Handover {
  /** The surfaces at progress `phi`, with the ink guard applied for a window `wide` (0 at the ends, 1 in the middle). */
  surfAt(phi: number): { S: Tokens; twins: Partial<Tokens>; stat: Stat };
  band: Band;
}

export function makeHandover(TD: Tokens, TN: Tokens, mode: 'two' | 'one' = 'two'): Handover {
  const band = bandFor(TD, TN);
  const chromaHue = (c1: readonly [number, number], c2: readonly [number, number], u: number) => {
    const m = mixLch([0, c1[0], c1[1]], [0, c2[0], c2[1]], u);
    return [m[1], m[2]] as const;
  };

  function fill(k: TokenName, phi: number): Tok {
    const a = TD[k].lch;
    const z = TN[k].lch;
    if (phi <= 0) return { lch: a, a: 1 };
    if (phi >= 1) return { lch: z, a: 1 };
    if (phi < 0.5) {
      const x = phi * 2;
      const P = band.P[k] as Lch;
      const m =
        x < 0.6
          ? chromaHue([a[1], a[2]], band.rose, sstep(0.15, 0.6, x))
          : chromaHue(band.rose, [P[1], P[2]], sstep(0.6, 1, x));
      return { lch: [a[0] + (P[0] - a[0]) * x, m[0], m[1]], a: 1 };
    }
    const x = (phi - 0.5) * 2;
    const Q = band.Q[k] as Lch;
    const m =
      x < 0.4
        ? chromaHue([Q[1], Q[2]], band.violet, sstep(0, 0.4, x))
        : chromaHue(band.violet, [z[1], z[2]], sstep(0.4, 0.9, x));
    return { lch: [Q[0] + (z[0] - Q[0]) * x, m[0], m[1]], a: 1 };
  }

  /** Hold every ink at its floor against every fill it can sit on, and report the lowest contrast found. */
  function guard(S: Surfaces, w: number): Stat {
    const rgbOf = (n: string) => fromLch((S[n] as Tok).lch);
    const tint = (base: string, tintName: string, a: number) =>
      luminance(over(rgbOf(base), rgbOf(tintName), a));
    const ys = [
      ...FILLS.map((n) => luminanceOf((S[n] as Tok).lch)),
      ...['surfA', 'surf2', 'raise'].map((b) => tint(b, 'sigT', 0.13)),
      ...['surfA', 'surf2'].map((b) => tint(b, 'infoT', 0.12)),
      tint('surf2', 'okT', 0.09),
      tint('surf2', 'amberT', 0.1),
      tint('surf2', 'failT', 0.1),
      tint('surf2', 'giltT', 0.12),
      // A chip or a hover is the ink itself at a few percent over a tile.
      ...['surfA', 'surfB', 'surf2', 'raise'].map((b) => tint(b, 'inkT', 0.12)),
    ];
    const meanL = FILLS.reduce((acc, n) => acc + (S[n] as Tok).lch[0], 0) / FILLS.length;
    const res: Record<string, number> = {};
    const floors: [TokenName, number][] = [
      ['ink', FLOOR.ink + 0.3 * w],
      ['ink2', FLOOR.ink + 0.3 * w],
      ['ink3', FLOOR.ink + 0.3 * w],
      ['ok', FLOOR.status + 0.4 * w],
      ['amber', FLOOR.status + 0.4 * w],
      ['info', FLOOR.status + 0.4 * w],
      ['fail', FLOOR.status + 0.4 * w],
      ['sig', FLOOR.status + 0.4 * w],
      ['gold', FLOOR.status + 0.4 * w],
      ['gilt', FLOOR.status + 0.4 * w],
    ];
    for (const [n, target] of floors) {
      const lch = (S[n] as Tok).lch;
      const holds = (l: number) => {
        const y = luminanceOf([l, lch[1], lch[2]]);
        return ys.every((s) => contrastY(y, s) >= target);
      };
      let L = lch[0];
      if (!holds(L)) {
        let best: number | null = null;
        let bestD = 9;
        for (let l = 0; l <= 1.0001; l += 0.01)
          if (holds(l)) {
            const d = Math.abs(l - lch[0]) + (l > meanL === lch[0] > meanL ? 0 : 0.02);
            if (d < bestD) {
              bestD = d;
              best = l;
            }
          }
        L = best ?? (lch[0] > meanL ? 1 : 0);
      }
      S[n] = { lch: [L, lch[1], lch[2]], a: 1 };
      const y = luminanceOf([L, lch[1], lch[2]]);
      res[n] = Math.min(...ys.map((s) => contrastY(y, s)));
    }
    const r = (n: string) => res[n] ?? 99;
    return {
      body: Math.min(r('ink'), r('ink2'), r('ok'), r('amber'), r('info'), r('fail')),
      meta: Math.min(r('ink3'), r('sig'), r('gold')),
      ink3: r('ink3'),
      inkMin: Math.min(r('ink'), r('ink2'), r('ink3')),
      each: res,
    };
  }

  function surfAt(phi: number) {
    const S: Surfaces = {};
    const post = phi >= 0.5;
    for (const n of TOKEN_NAMES)
      S[n] = FILL_SET.has(n)
        ? fill(n, phi)
        : STEP_SET.has(n)
          ? post
            ? TN[n]
            : TD[n]
          : mixToken(TD[n], TN[n], phi);
    const w = mode === 'two' ? 1 - sstep(0.5, 1, Math.abs(2 * phi - 1)) : 0;
    // The colours a wash is drawn from (a selected row, a chip) are the themes' own and are never held by the
    // guard, so a tinted row stays near its tile. Across the middle of a window they are drawn half toward the
    // tile, so a bright accent cannot lift the fill past what any ink can sit on. They are written to the
    // colour's -rgb twin, which is what washes read.
    const twins: Partial<Tokens> = {};
    for (const n of TINTED) {
      const t: Tok = { lch: mixLch((S[n] as Tok).lch, (S.surfB as Tok).lch, 0.5 * w), a: 1 };
      S[`${n}T`] = t;
      twins[n] = t;
    }
    const stat = guard(S, w);
    const out = {} as Tokens;
    for (const n of TOKEN_NAMES) out[n] = S[n] as Tok;
    return { S: out, twins, stat };
  }

  return { surfAt, band };
}
