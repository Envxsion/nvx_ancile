/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups: a stock comparison, the numbers computed by Core
 *  Ref      |  K5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn two daily price histories into one honest comparison:
 *           |  the price at the start and now, the change, the volatility
 *           |  and the average volume. A model never computes a number.
 *           |  A history is in the currency its exchange quotes (BHP in
 *           |  AUD, Toyota in JPY); it is carried with the reading.
 *  How      |  Pure. `volatility` is the sample standard deviation of
 *           |  the daily returns (close to close), shown as a percent a
 *           |  day and as a yearly figure (times the square root of 252
 *           |  trading days). `readChart` reads Yahoo's public chart
 *           |  reply (range=1y, interval=1d) into closes and volumes,
 *           |  dropping the days the exchange did not trade (nulls).
 *           |  K5b: `readStooq` reads Stooq's daily CSV (Date, Open,
 *           |  High, Low, Close, Volume) the same way, and null for
 *           |  anything else (a bot-check page, "No data").
 *  Note     |  Wired by stockSource.ts (the fetch, behind resilience) and
 *           |  stockViews.ts (the views, the gate, the line). Probed live
 *           |  on 25 Nov 2026: Yahoo's chart answered in 0.3 s in the
 *           |  shape read here; Stooq answered with a JavaScript bot
 *           |  check instead of the CSV, so it is the fallback only.
 * ------------------------------------------------------------------
 */

export interface Daily {
  /** `2026-11-24`. */
  date: string;
  close: number;
  volume: number;
}

export interface StockFigures {
  symbol: string;
  /** The first day's date, `2025-11-25`. */
  since: string;
  first: number;
  last: number;
  /** Fraction: 0.12 is up 12%. */
  change: number;
  /** Standard deviation of the daily returns, as a fraction (0.015 is 1.5% a day). */
  dailyVol: number;
  /** The same, yearly: daily times the square root of 252. */
  yearlyVol: number;
  avgVolume: number;
  asOf: string;
  days: number;
}

/** Daily close-to-close returns: (today / yesterday) - 1. */
export function dailyReturns(closes: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1] as number;
    const b = closes[i] as number;
    if (a > 0 && Number.isFinite(b)) out.push(b / a - 1);
  }
  return out;
}

/** The sample standard deviation of the daily returns, or null when there are fewer than two returns. */
export function volatility(closes: readonly number[]): number | null {
  const r = dailyReturns(closes);
  if (r.length < 2) return null;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1));
}

/** The figures for one symbol, or null when the history is too short to say anything honest (under `min` days: 20, or 15 for a month). */
export function figuresFor(symbol: string, days: readonly Daily[], min = 20): StockFigures | null {
  if (days.length < min) return null;
  const sd = volatility(days.map((d) => d.close));
  const first = days[0] as Daily;
  const last = days[days.length - 1] as Daily;
  if (sd === null || !(first.close > 0)) return null;
  return {
    symbol,
    since: first.date,
    first: first.close,
    last: last.close,
    change: last.close / first.close - 1,
    dailyVol: sd,
    yearlyVol: sd * Math.sqrt(252),
    avgVolume: days.reduce((s, d) => s + d.volume, 0) / days.length,
    asOf: last.date,
    days: days.length,
  };
}

/** Yahoo's public chart reply into daily rows. Null when it is not the shape we know. */
export function readChart(
  raw: unknown,
): { symbol: string; currency: string; name: string | null; days: Daily[] } | null {
  const r = (raw as { chart?: { result?: unknown[] } } | null)?.chart?.result?.[0] as
    | {
        meta?: {
          symbol?: unknown;
          currency?: unknown;
          gmtoffset?: unknown;
          longName?: unknown;
          shortName?: unknown;
        };
        timestamp?: unknown;
        indicators?: { quote?: { close?: unknown; volume?: unknown }[] };
      }
    | undefined;
  const ts = r?.timestamp;
  const q = r?.indicators?.quote?.[0];
  if (!r || !Array.isArray(ts) || !Array.isArray(q?.close) || typeof r.meta?.symbol !== 'string') return null;
  const days: Daily[] = [];
  // A bar is dated by the exchange's own clock (9:30 am in New York is that day there, whatever the UTC date).
  const offset = typeof r.meta.gmtoffset === 'number' ? r.meta.gmtoffset : 0;
  ts.forEach((t, i) => {
    const close = (q.close as unknown[])[i];
    const volume = Array.isArray(q.volume) ? (q.volume as unknown[])[i] : 0;
    if (typeof t === 'number' && typeof close === 'number' && Number.isFinite(close))
      days.push({
        date: new Date((t + offset) * 1000).toISOString().slice(0, 10),
        close,
        volume: typeof volume === 'number' ? volume : 0,
      });
  });
  const currency = typeof r.meta.currency === 'string' && r.meta.currency ? r.meta.currency : 'USD';
  const named = [r.meta.longName, r.meta.shortName].find((n) => typeof n === 'string' && n.trim() !== '');
  return days.length
    ? {
        symbol: r.meta.symbol,
        currency,
        name: typeof named === 'string' ? named.trim().slice(0, 80) : null,
        days,
      }
    : null;
}

/** Stooq's daily CSV into daily rows, oldest first. Null when it is not that CSV (a bot check, "No data"). */
export function readStooq(csv: string): Daily[] | null {
  const lines = csv.trim().split(/\r?\n/);
  const head = (lines[0] ?? '').toLowerCase().split(',');
  const iDate = head.indexOf('date');
  const iClose = head.indexOf('close');
  const iVol = head.indexOf('volume');
  if (iDate < 0 || iClose < 0) return null;
  const days: Daily[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const date = cells[iDate] ?? '';
    const close = Number(cells[iClose]);
    const volume = iVol >= 0 ? Number(cells[iVol]) : 0;
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(close) && close > 0)
      days.push({ date, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return days.length ? days : null;
}
