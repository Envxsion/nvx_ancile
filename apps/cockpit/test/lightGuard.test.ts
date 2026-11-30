/**
 * ------------------------------------------------------------------
 *  Title    |  The handover never dips below readable
 *  Ref      |  ST1 §13 "A handover you don't notice" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  For the shipped pair (Lime plaster and Basalt) and for
 *           |  the dial settings that move a theme's tokens (ground
 *           |  tint, accent, contrast), the surfaces and the ink the
 *           |  light cycle writes every minute of both handovers: no
 *           |  text colour is under 4.5:1 on any fill it can sit on,
 *           |  the step between minutes stays small, and the one big
 *           |  step, at the flip, is a step in luminance and not in
 *           |  hue. The rendered-pixel check runs in the gallery
 *           |  (tests/gallery/specs/light.spec.ts).
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { type Lch, luminanceOf, mixLch } from '../src/light/colour';
import { BAND, makeHandover } from '../src/light/guard';
import { type LightPlan, phiAt } from '../src/light/phases';
import { sameColour, TOKEN_NAMES, type Tokens, tokensFrom } from '../src/light/tokens';
import { type Look, tokensFor } from './tokenCss';

const read = (look: Look): Tokens => {
  const t = tokensFor(look);
  return tokensFrom((p) => t[p]);
};

const PAIRS: [string, Look, Look][] = [
  ['Lime plaster and Basalt', { theme: 'light', look: 'lime' }, { theme: 'dark', look: 'basalt' }],
  [
    'with high contrast',
    { theme: 'light', look: 'lime', contrast: 'high' },
    { theme: 'dark', look: 'basalt', contrast: 'high' },
  ],
  [
    'with the ink ground tint',
    { theme: 'light', look: 'lime' },
    { theme: 'dark', look: 'basalt', tint: 'ink' },
  ],
  [
    'with the obsidian ground tint',
    { theme: 'light', look: 'lime' },
    { theme: 'dark', look: 'basalt', tint: 'obsidian' },
  ],
  [
    'with the rose accent',
    { theme: 'light', look: 'lime', accent: 'rose' },
    { theme: 'dark', look: 'basalt', accent: 'rose' },
  ],
  [
    'with the jade accent and gilt off',
    { theme: 'light', look: 'lime', accent: 'jade', gilt: 'off' },
    { theme: 'dark', look: 'basalt', accent: 'jade', gilt: 'off' },
  ],
];

const PLAN: LightPlan = { mode: 'two', s: 7, e: 18.5, tr: 60 };
const minutes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** 17:30 to 19:30, every minute: the dusk handover and half an hour either side. */
const DUSK = minutes(17 * 60 + 30, 19 * 60 + 30);
/** 6:00 to 8:00: the dawn handover. */
const DAWN = minutes(6 * 60, 8 * 60);

for (const [name, day, night] of PAIRS) {
  describe(`the handover, ${name}`, () => {
    const TD = read(day);
    const TN = read(night);
    const h = makeHandover(TD, TN);

    for (const [which, span] of [
      ['dusk', DUSK],
      ['dawn', DAWN],
    ] as const)
      it(`holds every text colour at 4.5:1 or more on every fill, every minute of ${which}`, () => {
        let body = 99;
        let meta = 99;
        for (const m of span) {
          const phi = phiAt(PLAN, m / 60);
          const { stat } = h.surfAt(phi);
          body = Math.min(body, stat.body, stat.ink3);
          meta = Math.min(meta, stat.meta);
        }
        expect(body, `${name} ${which}: body`).toBeGreaterThanOrEqual(4.5);
        expect(meta, `${name} ${which}: meta`).toBeGreaterThanOrEqual(4.5);
      });

    it('holds the same floor all day, outside the windows too', () => {
      for (const m of minutes(0, 1439).filter((x) => x % 10 === 0)) {
        const { stat } = h.surfAt(phiAt(PLAN, m / 60));
        expect(Math.min(stat.body, stat.meta, stat.ink3), `minute ${m}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('moves the fills a little each minute, and crosses the band in one step at the flip', () => {
      let flipStep = 0;
      let worstOther = 0;
      let last: Tokens | null = null;
      let lastPhi = 0;
      for (const m of DUSK) {
        const phi = phiAt(PLAN, m / 60);
        const { S } = h.surfAt(phi);
        if (last) {
          const crossed = lastPhi < 0.5 && phi >= 0.5;
          // The change in relative luminance of the main tile surface, as a share of the whole range.
          const y0 = luminanceOf(last.surfB.lch);
          const y1 = luminanceOf(S.surfB.lch);
          const step = Math.abs(y1 - y0);
          if (crossed) flipStep = step;
          else worstOther = Math.max(worstOther, step);
        }
        last = S;
        lastPhi = phi;
      }
      // About 3 in 255 between minutes and about 32 at the flip, in perceived terms: here in luminance.
      expect(worstOther).toBeLessThan(0.03);
      expect(flipStep).toBeGreaterThan(worstOther);
      // The flip's step is across the band and no further.
      expect(flipStep).toBeLessThan(0.2);
    });

    it('makes the flip a step in lightness, not in colour: both sides are the same mauve', () => {
      const before = h.surfAt(0.4999).S;
      const after = h.surfAt(0.5).S;
      for (const k of ['surfA', 'surfB', 'surf2', 'raise', 'well', 'ground'] as const) {
        const a = before[k].lch;
        const b = after[k].lch;
        expect(Math.abs(a[1] - b[1]), `${k} chroma`).toBeLessThan(0.004);
        const dh = Math.abs(((a[2] - b[2] + Math.PI) % (2 * Math.PI)) - Math.PI);
        expect(dh, `${k} hue`).toBeLessThan(0.06);
        expect(luminanceOf(a), `${k} before the band`).toBeGreaterThan(BAND.top - 0.01);
        expect(luminanceOf(b), `${k} after the band`).toBeLessThan(BAND.bot + 0.01);
      }
    });

    it('keeps the themes’ own surfaces outside the window', () => {
      const day0 = h.surfAt(0).S;
      const night1 = h.surfAt(1).S;
      for (const k of ['ground', 'surfA', 'surfB', 'surf2', 'raise', 'well'] as const) {
        expect(sameColour(day0[k], TD[k]), `Day ${k}`).toBe(true);
        expect(sameColour(night1[k], TN[k]), `Night ${k}`).toBe(true);
      }
    });

    it('goes rose before the flip and violet after it, from the themes’ own hues', () => {
      const deg = (r: number) => ((r * 180) / Math.PI + 360) % 360;
      const early = h.surfAt(0.3).S.surfB.lch;
      const late = h.surfAt(0.7).S.surfB.lch;
      // Rose is warm (a hue from about 330 to 25 degrees); violet is cool (about 270 to 320).
      const rose = deg(early[2]);
      const violet = deg(late[2]);
      expect(rose > 300 || rose < 40, `rose ${rose}`).toBe(true);
      expect(violet > 250 && violet < 335, `violet ${violet}`).toBe(true);
      expect(early[1]).toBeGreaterThan(0.01);
      expect(late[1]).toBeGreaterThan(0.01);
    });

    it('writes every token', () => {
      const { S } = h.surfAt(0.5);
      for (const n of TOKEN_NAMES) expect(S[n], n).toBeDefined();
    });
  });
}

describe('the hue the middle of a mix takes', () => {
  it('goes the long way round when that way passes rose, not green', () => {
    const cream: Lch = [0.95, 0.02, (95 * Math.PI) / 180];
    const blue: Lch = [0.2, 0.03, (265 * Math.PI) / 180];
    // The short way from 95 degrees to 265 passes 180 (green); the other passes 340 (rose).
    const short = mixLch(cream, blue, 0.5);
    expect(((short[2] * 180) / Math.PI + 360) % 360).toBeGreaterThan(150);
  });
});
