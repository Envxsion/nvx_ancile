/**
 * DI3b: chart arithmetic. Where zero is, where the ticks fall, how a value becomes a position, how a long
 * series is thinned for the eye, and which rows of a long table are drawn. Pure, so every rule is a plain test.
 */
import { describe, expect, it } from 'vitest';
import {
  areaDomain,
  band,
  barDomain,
  labelIndices,
  linear,
  lineDomain,
  niceStep,
  niceTicks,
  tickWords,
  windowRange,
} from '../src/surfaces/scale';

describe('ticks', () => {
  it('falls on the nice numbers: 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(niceStep(10, 4)).toBe(2.5);
    expect(niceStep(100, 4)).toBe(25);
    expect(niceStep(7, 4)).toBe(2);
    expect(niceStep(0.9, 3)).toBe(0.5);
    expect(niceTicks(0, 10)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(niceTicks(0, 6.4)).toEqual([0, 2, 4, 6, 8]);
  });

  it('gives a flat range a height, so a flat series is a line and not nothing', () => {
    const t = niceTicks(3, 3);
    expect(t.length).toBeGreaterThan(1);
    expect(t[0]).toBeLessThan(3);
    expect(t[t.length - 1]).toBeGreaterThan(3);
  });

  it('writes a tick short, from the closed list of formats', () => {
    expect(tickWords('currency', 0)).toBe('$0');
    expect(tickWords('currency', 2)).toBe('$2');
    expect(tickWords('currency', 2.5)).toBe('$2.5');
    expect(tickWords('currency', 0.004)).toBe('$0.004');
    expect(tickWords('currency', 1500)).toBe('$1,500');
    expect(tickWords('percent', 0.25)).toBe('25%');
    expect(tickWords('tokens', 1_200_000)).toBe('1.2M');
    expect(tickWords('duration', 90_000)).toBe('2 min');
  });
});

describe('where zero is', () => {
  it('starts a bar at zero and ends it on a nice tick over the largest value: a bar is never cut', () => {
    expect(barDomain([4.82, 1.31, 0.64])).toEqual([0, 6]);
    expect(barDomain([9, 12, 31])[0]).toBe(0);
    expect(barDomain([0, 0])).toEqual([0, 1]);
  });

  it('keeps zero for an area, which is a quantity', () => {
    expect(areaDomain([40, 41, 45])[0]).toBe(0);
  });

  it('lets a line fit its data, and holds zero when the data is close to it', () => {
    expect(lineDomain([40, 41, 45])[0]).toBeGreaterThan(0);
    expect(lineDomain([0.2, 5, 9])[0]).toBe(0);
    expect(lineDomain([])).toEqual([0, 1]);
  });

  it('handles a negative value without moving zero', () => {
    const [lo, hi] = barDomain([-3, 4]);
    expect(lo).toBeLessThanOrEqual(-3);
    expect(hi).toBeGreaterThanOrEqual(4);
  });
});

describe('positions', () => {
  it('maps the domain onto the range, upward for a y axis', () => {
    const y = linear([0, 10], [100, 0]);
    expect(y(0)).toBe(100);
    expect(y(10)).toBe(0);
    expect(y(2.5)).toBe(75);
  });

  it('puts a flat domain in the middle', () => {
    expect(linear([3, 3], [0, 100])(3)).toBe(50);
  });

  it('spreads n bars over a length with a gap, none leaving the length', () => {
    const b = band(4, 400, 0.25);
    expect(b.width).toBe(75);
    expect(b.at(0)).toBe(12.5);
    expect(b.at(3) + b.width).toBeLessThanOrEqual(400);
    expect(band(0, 100).width).toBeGreaterThan(0);
  });

  it('chooses axis labels evenly, always the first and the last, never more than asked', () => {
    expect(labelIndices(5, 6)).toEqual([0, 1, 2, 3, 4]);
    const l = labelIndices(90, 6);
    expect(l).toHaveLength(6);
    expect(l[0]).toBe(0);
    expect(l[5]).toBe(89);
    expect(labelIndices(0, 6)).toEqual([]);
  });
});

describe('which rows of a long table are drawn', () => {
  it('draws those in view and a screen either side, at the top', () => {
    expect(windowRange(0, 360, 36, 10_000, 8)).toEqual({ from: 0, to: 18 });
  });
  it('follows the scroll', () => {
    const w = windowRange(3600, 360, 36, 10_000, 8);
    expect(w).toEqual({ from: 92, to: 118 });
    expect(w.to - w.from).toBeLessThan(40);
  });
  it('never goes past the end or before the start', () => {
    expect(windowRange(1_000_000, 360, 36, 100, 8)).toEqual({ from: 92, to: 100 });
    expect(windowRange(-50, 360, 36, 100, 8).from).toBe(0);
  });
});
