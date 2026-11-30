/**
 * ------------------------------------------------------------------
 *  Title    |  K5: stock figures computed by Core, on fixtures
 *  Ref      |  K5 · lookups/stocks.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Volatility is the standard deviation of the daily
 *           |  returns, worked by hand here; a chart reply is read into
 *           |  days, nulls dropped; a short history says nothing.
 *  How      |  Recorded-shape fixtures. No network.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { dailyReturns, figuresFor, readChart, volatility } from '../../src/lookups/stocks';

describe('volatility', () => {
  it('is the sample standard deviation of the daily returns (worked by hand)', () => {
    // closes 100, 110, 99: returns +10% and -10%; mean 0; sd = sqrt((0.01 + 0.01) / 1) = 0.14142
    expect(dailyReturns([100, 110, 99]).map((x) => Math.round(x * 1000) / 1000)).toEqual([0.1, -0.1]);
    expect(volatility([100, 110, 99])).toBeCloseTo(0.141421, 5);
    expect(volatility([100, 100, 100, 100])).toBe(0);
  });

  it('says nothing for a history too short to be honest', () => {
    expect(volatility([100, 101])).toBeNull();
    expect(figuresFor('AAPL', [{ date: '2026-01-02', close: 100, volume: 10 }])).toBeNull();
  });
});

describe('a chart reply', () => {
  const day = 86_400;
  const t0 = Date.UTC(2026, 0, 2) / 1000;
  const reply = (n: number) => ({
    chart: {
      result: [
        {
          meta: { symbol: 'AAPL' },
          timestamp: Array.from({ length: n }, (_, i) => t0 + i * day),
          indicators: {
            quote: [
              {
                close: Array.from({ length: n }, (_, i) => (i === 3 ? null : 100 + i)),
                volume: Array.from({ length: n }, () => 1000),
              },
            ],
          },
        },
      ],
    },
  });

  it('is read into days with the non-trading days dropped, and into figures with the as-of date', () => {
    const got = readChart(reply(30));
    expect(got?.symbol).toBe('AAPL');
    expect(got?.days).toHaveLength(29);
    const f = figuresFor('AAPL', got?.days ?? []);
    expect(f?.first).toBe(100);
    expect(f?.last).toBe(129);
    expect(f?.change).toBeCloseTo(0.29, 5);
    expect(f?.yearlyVol).toBeCloseTo((f?.dailyVol ?? 0) * Math.sqrt(252), 8);
    expect(f?.asOf).toBe('2026-01-31');
    expect(f?.avgVolume).toBe(1000);
  });

  it('is null for a reply that is not the shape we know', () => {
    expect(readChart({})).toBeNull();
    expect(readChart({ chart: { result: [{ meta: { symbol: 'X' } }] } })).toBeNull();
    expect(readChart(null)).toBeNull();
  });
});
