/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups: stock prices as views and as cards in the bar
 *  Ref      |  K5b · K5 weatherViews.ts (the same shape) · DI3b views
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Make `lookup.stocks {tickers[], range}` a view like
 *           |  Ancile's own, tell Keystone which words name it, and open
 *           |  it for a question in the bar with no model: "compare
 *           |  Apple and Microsoft stock price and volatility this
 *           |  year", "AAPL vs MSFT", "how has Tesla stock done this
 *           |  month".
 *  How      |  Two views over the same cached lookup. `lookup.stocks`
 *           |  (figures): for each ticker the last close, against the
 *           |  first day of the range so the change reads as "up 28%
 *           |  on 25 Nov 2025", and volatility for a year (the daily
 *           |  moves' standard deviation times the square root of 252,
 *           |  worked by Core, never by a model). `lookup.stocks_prices`
 *           |  (a chart): one line each; with two tickers both are
 *           |  indexed to 100 on the first day both traded, so the
 *           |  lines can be compared and a $354 stock is not read
 *           |  against a $480 one. `open` looks the prices up first, then
 *           |  draws both, and refuses in a private notebook and when
 *           |  `lookups.online` is off before any call. A ticker not
 *           |  found, a service that is down and a history too short are
 *           |  one plain line each: never a number that was not read.
 *  Note     |  THE SEAM: `toSurfaces` says what is drawn (figures and a
 *           |  chart); when CMP1's `compose` lands it can return one
 *           |  card. Each answer's line carries "From <source>, as of
 *           |  <date>. Not financial advice. No model asked." Two
 *           |  tickers at most (the figures kind holds four tiles).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type KeystoneViewDecl,
  STOCK_DEFS,
  STOCKS,
  STOCKS_PRICES,
  type Surface,
  STOCK_TICKER as TICKER,
  type ViewData,
} from '@nvx/contracts';
import type { ViewOpened, ViewOpenRequest, ViewSaid } from '../keystone/views';
import type { ViewRunner } from '../surfaces/views/registry';
import { RANGES, STOOQ, type StockLookup, type StockSet, YAHOO } from './stockSource';
import { LookupError } from './weather';
import type { LookupGate, WeatherHostDeps } from './weatherViews';

// The definitions are shared with the Cockpit, which checks and draws the same views (contracts/lookup-views.ts).
export { STOCK_DEFS, STOCKS, STOCKS_PRICES };
/** The row says where it will come from before Enter. */
export const STOCKS_FROM = `${YAHOO}, then ${STOOQ}`;

const SAY = {
  off: 'Online lookups are off, so nothing was sent to look up the price. Turn them on in Settings, Privacy, then ask again.',
  private:
    'This notebook is private, so nothing was sent to look up the price. Ask from a notebook that is not private.',
  many: 'I can compare two stocks at a time. Ask again with two, like “AAPL vs MSFT”.',
} as const;

/** `2026-11-24` as "24 Nov 2026". */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayWords = (iso: string): string => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? ''} ${y}`;
};

const tickersOf = (q: Record<string, unknown>): string[] =>
  Array.isArray(q.tickers)
    ? q.tickers.map(String)
    : String(q.tickers ?? '')
        .split(/[,\s]+/)
        .filter(Boolean);

/** At most `n` values of a list, evenly spread, the first and the last kept. */
const thin = (values: number[], n: number): number[] => {
  if (values.length <= n) return values;
  return Array.from(
    { length: n },
    (_, i) => values[Math.round((i / (n - 1)) * (values.length - 1))] as number,
  );
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A price in dollars is drawn with `$`; one in another currency is drawn plain, and the label names the currency. */
const priceFormat = (currency: string) => (currency === 'USD' || currency === '' ? 'currency' : 'price');
const inCurrency = (currency: string) => (currency && currency !== 'USD' ? `, ${currency}` : '');

/** The figures a view draws, from one reading. Pure: the volatility is Core's, from the daily closes. */
export function figuresOf(set: StockSet): ViewData {
  return {
    shape: 'figures',
    items: [
      ...set.rows.map((r) => ({
        id: `${r.figures.symbol}.close`,
        label: `${r.figures.symbol} last close${inCurrency(r.currency)}`,
        value: r2(r.figures.last),
        format: priceFormat(r.currency) as 'currency' | 'price',
        against: { label: dayWords(r.figures.since), value: r2(r.figures.first) },
        trend: thin(
          r.days.map((d) => r2(d.close)),
          60,
        ),
      })),
      ...set.rows.map((r) => ({
        id: `${r.figures.symbol}.vol`,
        label: `${r.figures.symbol} volatility, a year`,
        value: Math.round(r.figures.yearlyVol * 1000) / 1000,
        format: 'percent' as const,
      })),
    ],
  };
}

/** The closing prices: one line for one ticker; for two, both indexed to 100 on the first day both traded. */
export function pricesOf(set: StockSet): ViewData {
  const [one, other] = set.rows;
  if (!one || !other)
    return {
      shape: 'series',
      x: { label: 'Day', kind: 'time' },
      y: {
        label: `Close${inCurrency(one?.currency ?? '')}`,
        format: priceFormat(one?.currency ?? '') as 'currency' | 'price',
      },
      series: [
        {
          id: one?.figures.symbol ?? '',
          label: one?.figures.symbol ?? '',
          points: (one?.days ?? []).map((d) => ({ x: d.date, y: r2(d.close) })),
        },
      ],
    };
  const by = set.rows.map((r) => new Map(r.days.map((d) => [d.date, d.close])));
  const shared = (one.days.map((d) => d.date) as string[]).filter((date) => by.every((m) => m.has(date)));
  const start = shared[0];
  return {
    shape: 'series',
    x: { label: 'Day', kind: 'time' },
    y: { label: 'Price, indexed to 100 at the start', format: 'number' },
    series: set.rows.map((r, i) => {
      const base = start === undefined ? 1 : (by[i]?.get(start) ?? 1);
      return {
        id: r.figures.symbol,
        label: r.figures.symbol,
        points: shared.map((date) => ({ x: date, y: r2(((by[i]?.get(date) ?? 0) / base) * 100) })),
      };
    }),
  };
}

const refused = (why: 'off' | 'private'): AncileError =>
  new AncileError({
    code: why === 'off' ? 'surface.lookup_off' : 'surface.lookup_private',
    title: why === 'off' ? 'Online lookups are off' : 'This notebook is private',
    hint: SAY[why],
    status: 403,
    errorClass: 'permanent',
  });

const lookupFailed = (e: LookupError): AncileError =>
  new AncileError({
    code: e.kind === 'not_found' ? 'surface.lookup_ticker_not_found' : 'surface.lookup_prices_down',
    title: e.kind === 'not_found' ? 'That stock was not found' : 'The price service did not answer',
    hint: e.say,
    status: e.kind === 'not_found' ? 404 : 502,
    errorClass: e.kind === 'not_found' ? 'permanent' : 'transient',
  });

/** The registry's queries: the same cached lookup, behind the same privacy gate. */
export function stockRunners(stocks: StockLookup, gate: LookupGate): Record<string, ViewRunner> {
  const run =
    (draw: (s: StockSet) => ViewData): ViewRunner =>
    async (q, ctx) => {
      const g = await gate({ notebookId: ctx.notebookId, threadId: ctx.threadId });
      if (g !== 'ok') throw refused(g);
      try {
        return draw(await stocks.compare(tickersOf(q), Number(q.range ?? 365), ctx.signal));
      } catch (err) {
        throw err instanceof LookupError ? lookupFailed(err) : err;
      }
    };
  return { [STOCKS]: run(figuresOf), [STOCKS_PRICES]: run(pricesOf) };
}

/** What Keystone reads to offer the row: the declaration the matcher (contracts/keystone-views.ts) reads. */
export const STOCKS_DECL: KeystoneViewDecl = {
  id: STOCKS,
  title: 'Stock comparison',
  from: STOCKS_FROM,
  phrases: ['stock price'],
  params: {
    defaults: { range: 365 },
    time: { param: 'range', steps: [...RANGES] },
    label: '{tickers}: price, change and volatility, {window}',
    symbols: { param: 'tickers', max: 4 },
  },
};

/**
 * THE SEAM. What is drawn for the stocks: figures, then a chart of the closes. When `compose` lands, this returns
 * one card and the rest of this file stays as it is.
 */
export function toSurfaces(
  tickers: string[],
  days: number,
): { kind: string; spec: Record<string, unknown> }[] {
  const ask = { tickers, range: days };
  return [
    { kind: 'figures', spec: { view: STOCKS, params: ask } },
    { kind: 'chart', spec: { view: STOCKS_PRICES, params: ask, question: 'trend' } },
  ];
}

/**
 * The line under the cards: where it is from, as of when, that it is not advice, and (for the free preview) that no
 * model was asked. A model that asked for it through a lookup says so in its own words, so the clause is left out.
 */
export function stockLine(set: StockSet, noModel = true): string {
  return `From ${set.sources.join(' and ')}, as of ${dayWords(set.asOf)}. Not financial advice.${noModel ? ' No model asked.' : ''}`;
}

export type StockHostDeps = Omit<WeatherHostDeps, 'weather'> & { stocks: StockLookup };

/** Open the stocks for a question in the bar: the cards, or one plain line saying why not. Never throws. */
export async function openStocks(
  d: StockHostDeps,
  req: ViewOpenRequest,
): Promise<ViewOpened | ViewSaid | null> {
  const tickers = tickersOf(req.params).filter((t) => TICKER.test(t));
  if (!tickers.length) return null;
  if (tickers.length > 2) return { say: SAY.many };
  const asked = Number(req.params.range ?? 365);
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 365;
  const g = await d.gate(req.scope).catch(() => 'private' as const);
  if (g !== 'ok') return { say: SAY[g] };
  let set: StockSet;
  try {
    set = await d.stocks.compare(tickers, days);
  } catch (err) {
    return {
      say: err instanceof LookupError ? err.say : 'The prices could not be read. Try again in a minute.',
    };
  }
  const made: Surface[] = [];
  for (const call of toSurfaces(tickers, days)) {
    const checked = d.check(call);
    if (!checked.ok) return null;
    made.push(await d.store(checked.call, req.scope));
  }
  const [first, ...more] = made;
  return first ? { surface: first, more, line: stockLine(set, !req.byModel) } : null;
}
