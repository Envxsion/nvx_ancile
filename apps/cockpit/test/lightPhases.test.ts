/**
 * ------------------------------------------------------------------
 *  Title    |  One continuous light cycle
 *  Ref      |  ST1 §13 "One continuous light cycle", "Smooth by
 *           |  construction" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The curves are monotone cubics between phase keyframes:
 *           |  they hit every key, never overshoot one, join up at
 *           |  midnight, and have no jump. The eleven phases fall in
 *           |  their order on the day for any schedule, the surfaces'
 *           |  progress is 0 and 1 outside the windows and eased
 *           |  inside, and the flip stays at the schedule's time for
 *           |  every transition length.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { ease01, pchip } from '../src/light/curves';
import {
  anchorsFor,
  buildCurves,
  inWindow,
  type LightPlan,
  PHASE_NAMES,
  phaseName,
  phiAt,
  TRACKS,
  type TrackName,
} from '../src/light/phases';

const PLAN: LightPlan = { mode: 'two', s: 7, e: 18.5, tr: 60 };

describe('the curves', () => {
  const xs = [0, 3, 9, 14, 20];
  const ys = [0, 1, 1, 0.2, 0.6];
  const f = pchip(xs, ys, 24);

  it('goes through every key', () => {
    for (const [i, x] of xs.entries()) expect(f(x)).toBeCloseTo(ys[i] as number, 9);
  });

  it('never goes past a key: between two keys it stays between their values', () => {
    for (let t = 0; t < 24; t += 0.05) {
      const i = xs.findLastIndex((x) => x <= t);
      const a = ys[i] as number;
      const b = ys[(i + 1) % ys.length] as number;
      const v = f(t);
      expect(v, `t=${t}`).toBeGreaterThanOrEqual(Math.min(a, b) - 1e-9);
      expect(v, `t=${t}`).toBeLessThanOrEqual(Math.max(a, b) + 1e-9);
    }
  });

  it('repeats every 24 hours and joins up across midnight with no jump', () => {
    for (const t of [0, 5.5, 13, 23.9]) expect(f(t)).toBeCloseTo(f(t + 24), 9);
    expect(Math.abs(f(23.999) - f(0.001))).toBeLessThan(0.01);
    expect(Math.abs(f(23.999) - f(-0.001))).toBeLessThan(1e-3);
  });

  it('has no step anywhere: the change in a second is tiny', () => {
    let worst = 0;
    for (let t = 0; t < 24; t += 1 / 3600) worst = Math.max(worst, Math.abs(f(t + 1 / 3600) - f(t)));
    expect(worst).toBeLessThan(0.002);
  });

  it('counts through the phases when asked to drift each day', () => {
    // The index of the phase counts 0, 1, 2, 3 and then on to 4 (which is 0 again) as the day wraps.
    const p = pchip([0, 6, 12, 18], [0, 1, 2, 3], 24, 4);
    expect(p(0)).toBeCloseTo(0);
    expect(p(12)).toBeCloseTo(2);
    expect(p(23.999)).toBeGreaterThan(3.99);
    expect(p(23.999)).toBeLessThanOrEqual(4.0001);
    expect(Math.floor(p(21)) % 4).toBe(3);
  });

  it('eases the surfaces near-linearly through the middle of a window', () => {
    expect(ease01(0)).toBe(0);
    expect(ease01(1)).toBe(1);
    expect(ease01(0.5)).toBeCloseTo(0.5, 6);
    // The steps between minutes of a 60 minute window stay below 2.5% of the whole.
    let worst = 0;
    for (let m = 0; m < 60; m++) worst = Math.max(worst, ease01((m + 1) / 60) - ease01(m / 60));
    expect(worst).toBeLessThan(0.025);
  });
});

describe('the phases on the day', () => {
  it('has eleven, named, in the order the study draws them', () => {
    expect(PHASE_NAMES).toEqual([
      'Before dawn',
      'Cloudy morning',
      'Late morning',
      'Noon',
      'Afternoon',
      'Golden hour',
      'Dusk',
      'Evening',
      'Midnight',
      'Small hours',
      'Before dawn',
    ]);
    for (const k of Object.keys(TRACKS) as TrackName[]) expect(TRACKS[k].length, k).toBe(11);
  });

  it('puts the keyframes in rising order for any schedule and length, with two themes or one', () => {
    for (const mode of ['two', 'day', 'night'] as const)
      for (const [s, e] of [
        [7, 18.5],
        [4, 8],
        [6, 22],
        [0, 12],
        [10, 14],
      ] as const)
        for (const tr of [30, 45, 60, 75, 90]) {
          const a = anchorsFor({ mode, s, e, tr });
          for (let i = 1; i < a.length; i++)
            expect(a[i]?.t, `${mode} ${s}-${e} ${tr}: ${i}`).toBeGreaterThan(a[i - 1]?.t as number);
          // The last keyframe is before the first of tomorrow.
          expect((a.at(-1)?.t as number) - (a[0]?.t as number)).toBeLessThan(24);
        }
  });

  it('is cloudiest in the morning, clear and brightest at noon, and warm at golden hour', () => {
    const c = buildCurves(PLAN);
    const at = (name: TrackName, h: number) => c.track(name, h);
    const morning = at('cloud', 7.5);
    const noon = at('cloud', 12.75);
    expect(morning).toBeGreaterThan(0.7);
    expect(noon).toBeLessThan(0.1);
    // The tile casts: short and crisp at noon, long and soft at golden hour.
    expect(Math.abs(at('castX', 12.75))).toBeLessThan(2);
    expect(at('castSoft', 12.75)).toBeLessThan(0.15);
    expect(Math.abs(at('castX', 17.2))).toBeGreaterThan(30);
    expect(at('castSoft', 17.2)).toBeGreaterThan(0.7);
    // Stars come out at night and not by day.
    expect(at('stars', 12)).toBeLessThan(0.01);
    expect(at('stars', 0)).toBeGreaterThan(0.4);
  });

  it('keeps every track inside the range of its keys, all day', () => {
    const c = buildCurves(PLAN);
    for (const name of Object.keys(TRACKS) as TrackName[]) {
      const lo = Math.min(...TRACKS[name]);
      const hi = Math.max(...TRACKS[name]);
      for (let t = 0; t < 24; t += 0.1)
        expect(c.track(name, t), `${name} at ${t.toFixed(1)}`).toBeGreaterThanOrEqual(lo - 1e-6);
      for (let t = 0; t < 24; t += 0.1)
        expect(c.track(name, t), `${name} at ${t.toFixed(1)}`).toBeLessThanOrEqual(hi + 1e-6);
    }
  });

  it('names the phase by where it is, and the windows Dusk and Dawn', () => {
    const c = buildCurves(PLAN);
    expect(phaseName(PLAN, c, 12.75)).toBe('Noon');
    expect(phaseName(PLAN, c, 18.5)).toBe('Dusk');
    expect(phaseName(PLAN, c, 7)).toBe('Dawn');
    expect(phaseName(PLAN, c, 0)).toBe('Midnight');
    expect(phaseName(PLAN, c, 7.9)).toBe('Cloudy morning');
  });
});

describe('the surfaces’ progress', () => {
  it('is 0 by Day and 1 by Night, outside the windows', () => {
    for (const h of [8, 12, 17.9]) expect(phiAt(PLAN, h)).toBe(0);
    for (const h of [19.2, 23, 0, 5, 6.4]) expect(phiAt(PLAN, h)).toBe(1);
  });

  it('is the middle at the flip, for every transition length, so the flip stays at the schedule’s time', () => {
    for (const tr of [30, 45, 60, 75, 90]) {
      const plan = { ...PLAN, tr };
      expect(phiAt(plan, 18.5)).toBeCloseTo(0.5, 6);
      expect(phiAt(plan, 7)).toBeCloseTo(0.5, 6);
      // Just before the flip it is Day-side of the middle; just after, Night-side.
      expect(phiAt(plan, 18.5 - 1 / 60)).toBeLessThan(0.5);
      expect(phiAt(plan, 18.5 + 1 / 60)).toBeGreaterThan(0.5);
      expect(phiAt(plan, 7 - 1 / 60)).toBeGreaterThan(0.5);
      expect(phiAt(plan, 7 + 1 / 60)).toBeLessThan(0.5);
    }
  });

  it('runs the window across exactly its length, centred on the flip', () => {
    for (const tr of [30, 60, 90]) {
      const plan = { ...PLAN, tr };
      const half = tr / 120;
      expect(phiAt(plan, 18.5 - half)).toBeCloseTo(0, 6);
      expect(phiAt(plan, 18.5 + half)).toBeCloseTo(1, 6);
      expect(inWindow(plan, 18.5 - half + 0.01)).toBe(true);
      expect(inWindow(plan, 18.5 + half + 0.05)).toBe(false);
    }
  });

  it('rises through dusk and falls through dawn, never going back on itself', () => {
    let last = 0;
    for (let m = 17 * 60 + 50; m <= 19 * 60 + 10; m++) {
      const v = phiAt(PLAN, m / 60);
      expect(v).toBeGreaterThanOrEqual(last - 1e-12);
      last = v;
    }
    last = 1;
    for (let m = 6 * 60 + 20; m <= 7 * 60 + 40; m++) {
      const v = phiAt(PLAN, m / 60);
      expect(v).toBeLessThanOrEqual(last + 1e-12);
      last = v;
    }
  });

  it('is fixed with one theme, whatever the hour', () => {
    for (const h of [0, 7, 12, 18.5, 23]) {
      expect(phiAt({ ...PLAN, mode: 'day' }, h)).toBe(0);
      expect(phiAt({ ...PLAN, mode: 'night' }, h)).toBe(1);
      expect(inWindow({ ...PLAN, mode: 'day' }, 18.5)).toBe(false);
    }
  });

  it('works for a day that crosses midnight', () => {
    const plan: LightPlan = { mode: 'two', s: 21, e: 5, tr: 60 };
    expect(phiAt(plan, 23)).toBe(0);
    expect(phiAt(plan, 2)).toBe(0);
    expect(phiAt(plan, 12)).toBe(1);
  });
});
