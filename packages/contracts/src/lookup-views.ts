/**
 * ------------------------------------------------------------------
 *  Title    |  Lookup views: weather and stock prices
 *  Ref      |  K5 · K5b · services/core/src/lookups/{weatherViews,stockViews}.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The views Ctrl+K draws from live services with no model.
 *           |  Core runs them; the Cockpit checks and draws the same
 *           |  definitions, so a card Core made is never refused by
 *           |  the Cockpit's own check (25 Nov: the weather card said
 *           |  "lookup.weather is not a view" in the bar).
 *  How      |  Kept apart from surfaceViews: a model is never offered
 *           |  these in a tool description; `drawableViews` adds them
 *           |  for checking and drawing only.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { surfaceViews, type ViewDef, type ViewLookup } from './surface-views';

export const WEATHER = 'lookup.weather';
export const WEATHER_HOURS = 'lookup.weather_hours';
export const STOCKS = 'lookup.stocks';
export const STOCKS_PRICES = 'lookup.stocks_prices';

const weatherParams = z.object({ place: z.string().trim().min(1).max(80) }).strict();
const wp = (s: typeof weatherParams) => s as unknown as z.ZodType<Record<string, unknown>>;

const SAMPLE_HOURS = Array.from({ length: 12 }, (_, i) => ({
  x: `2026-11-25T${String(8 + i).padStart(2, '0')}:00`,
  y: 14 + Math.round(6 * Math.sin((i / 11) * Math.PI)),
}));

export const WEATHER_DEFS: ViewDef[] = [
  {
    id: WEATHER,
    title: 'Weather now and today',
    shape: 'figures',
    kinds: ['figures'],
    params: wp(weatherParams),
    paramsGuide: 'lookup.weather {place: a place name}',
    findings: [],
    marks: [],
    rowCap: 4,
    privateRule: 'never',
    live: true,
    phrases: ['weather'],
    describe: (q) => `Weather in ${String(q.place ?? 'a place')}`,
    sample: {
      shape: 'figures',
      items: [
        { id: 'now', label: 'Now (°C)', value: 19, format: 'number', trend: SAMPLE_HOURS.map((h) => h.y) },
        { id: 'high', label: 'High today (°C)', value: 22, format: 'number' },
        { id: 'low', label: 'Low today (°C)', value: 11, format: 'number' },
        { id: 'rain', label: 'Rain chance today', value: 0.2, format: 'percent' },
      ],
    },
  },
  {
    id: WEATHER_HOURS,
    title: 'Temperature over the next 12 hours',
    shape: 'series',
    kinds: ['chart'],
    params: wp(weatherParams),
    paramsGuide: 'lookup.weather_hours {place: a place name}',
    findings: [],
    marks: ['line', 'area', 'bar'],
    defaultMark: () => 'area',
    rowCap: 12,
    privateRule: 'never',
    live: true,
    phrases: ['weather hours'],
    describe: (q) => `Next 12 hours in ${String(q.place ?? 'a place')}`,
    sample: {
      shape: 'series',
      x: { label: 'Hour', kind: 'time' },
      y: { label: 'Temperature (°C)', format: 'number' },
      series: [{ id: 'temp', label: 'Temperature', points: SAMPLE_HOURS }],
    },
  },
];

/** A ticker as the price source writes it, on any exchange: AAPL, BRK-B, BHP.AX, 7203.T, 005930.KS, ^GSPC, BTC-USD. */
export const STOCK_TICKER = /^\^?[A-Z0-9]{1,10}(?:[.\-=][A-Z0-9]{1,4})?$/;
/** The windows (days back) the stock views take, shortest first. */
export const STOCK_RANGES = [30, 90, 180, 365] as const;
const range = z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]).default(365);
const stockParams = z
  .object({ tickers: z.array(z.string().regex(STOCK_TICKER)).min(1).max(2), range })
  .strict();
const sp = (s: typeof stockParams) => s as unknown as z.ZodType<Record<string, unknown>>;

const tickersOf = (q: Record<string, unknown>): string[] =>
  Array.isArray(q.tickers)
    ? q.tickers.map(String)
    : String(q.tickers ?? '')
        .split(/[,\s]+/)
        .filter(Boolean);
const describeStocks = (q: Record<string, unknown>): string =>
  `Stock prices, ${tickersOf(q).join(' and ') || 'a stock'}, last ${Number(q.range ?? 365)} days`;

const SAMPLE_DAYS = Array.from({ length: 8 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`);
const sampleLine = (id: string, base: number) => ({
  id,
  label: id,
  points: SAMPLE_DAYS.map((x, i) => ({ x, y: Math.round((base + i * 1.6 + (i % 2) * 1.1) * 10) / 10 })),
});

export const STOCK_DEFS: ViewDef[] = [
  {
    id: STOCKS,
    title: 'Last close, change and volatility',
    shape: 'figures',
    kinds: ['figures'],
    params: sp(stockParams),
    paramsGuide:
      'lookup.stocks {tickers: [one or two tickers, any exchange], range: days back, 30|90|180|365}',
    findings: [],
    marks: [],
    rowCap: 4,
    privateRule: 'never',
    live: true,
    phrases: ['stock price'],
    describe: describeStocks,
    sample: {
      shape: 'figures',
      items: [
        {
          id: 'AAPL.close',
          label: 'AAPL last close',
          value: 354.07,
          format: 'currency',
          against: { label: '25 Nov 2025', value: 276.97 },
        },
        {
          id: 'MSFT.close',
          label: 'MSFT last close',
          value: 478.1,
          format: 'currency',
          against: { label: '25 Nov 2025', value: 492.3 },
        },
        { id: 'AAPL.vol', label: 'AAPL volatility, a year', value: 0.27, format: 'percent' },
        { id: 'MSFT.vol', label: 'MSFT volatility, a year', value: 0.22, format: 'percent' },
      ],
    },
  },
  {
    id: STOCKS_PRICES,
    title: 'Closing prices',
    shape: 'series',
    kinds: ['chart'],
    params: sp(stockParams),
    paramsGuide:
      'lookup.stocks_prices {tickers: [one or two tickers, any exchange], range: days back, 30|90|180|365}',
    findings: [],
    marks: ['line', 'area'],
    defaultMark: () => 'line',
    rowCap: 400,
    privateRule: 'never',
    live: true,
    phrases: ['stock prices'],
    describe: describeStocks,
    sample: {
      shape: 'series',
      x: { label: 'Day', kind: 'time' },
      y: { label: 'Price, indexed to 100 at the start', format: 'number' },
      series: [sampleLine('AAPL', 100), sampleLine('MSFT', 100)],
    },
  },
];

/** Every lookup view. */
export const LOOKUP_VIEW_DEFS: readonly ViewDef[] = [...WEATHER_DEFS, ...STOCK_DEFS];

/** The views the Cockpit may check and draw: the model's own, and the lookups Core draws with no model. */
export const drawableViews: ViewLookup = {
  get: (id) => surfaceViews.get(id) ?? LOOKUP_VIEW_DEFS.find((v) => v.id === id),
  list: () => [...surfaceViews.list(), ...LOOKUP_VIEW_DEFS],
};
