/**
 * ------------------------------------------------------------------
 *  Title    |  Lookups: daily stock prices and symbol search, keyless
 *  Ref      |  K5b · lookups/stocks.ts (the parsers and the sums) · design note: adaptive bar
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find ANY company or ticker on any exchange the source
 *           |  lists, and fetch a year or less of its daily closes, with
 *           |  no key and no model, saying which source answered. The
 *           |  source's own symbol search turns "Toyota", "Samsung" or
 *           |  "BHP" into the symbol it lists (7203.T, 005930.KS,
 *           |  BHP.AX); there is no list of companies here. Yahoo
 *           |  Finance's public chart reply first (0.3 s on 25 Nov
 *           |  2026); Stooq's daily CSV when Yahoo is down or answers
 *           |  in a shape we do not know. A ticker neither knows is
 *           |  "not found", not a guess.
 *  How      |  Each source is called through resilience (`guarded`): a
 *           |  timeout, one retry for what is worth retrying, and a
 *           |  breaker of its own, so a service that is down is not
 *           |  hammered. The history is kept ten minutes for each ticker
 *           |  and range, a symbol search an hour. Only the ticker or
 *           |  the company words go out, and the range as a word
 *           |  (Yahoo) or two dates (Stooq): nothing about the person,
 *           |  the question or the notebook. A price is in the
 *           |  currency its exchange quotes, carried with the reading
 *           |  (a figure is never drawn as dollars when it is not).
 *  Note     |  Stooq asked a browser to solve a JavaScript check on
 *           |  25 Nov 2026 instead of sending the CSV. That page is not
 *           |  a CSV, so it reads as "no answer" and the next step is a
 *           |  plain line: nothing here tries to get past a bot check.
 *           |  Stooq has no symbol search: it is only the second source
 *           |  for a symbol already known, on the markets it names by
 *           |  suffix (STOOQ_MARKETS). Tests give `fetchImpl` recorded
 *           |  replies; they never touch the network. A history under
 *           |  15 days (a month) or 20 days says nothing, so no figure
 *           |  is made up from it.
 * ------------------------------------------------------------------
 */

import { CircuitBreaker, guarded } from '@nvx/resilience';
import { type Daily, figuresFor, readChart, readStooq, type StockFigures } from './stocks';
import { LookupError } from './weather';

export const STOCK_CACHE_MS = 10 * 60_000;
export const SEARCH_CACHE_MS = 60 * 60_000;
export const YAHOO = 'Yahoo Finance';
export const STOOQ = 'Stooq';
const YAHOO_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_SEARCH_URL = 'https://query1.finance.yahoo.com/v1/finance/search';
const STOOQ_URL = 'https://stooq.com/q/d/l/';

/** How far back a question may ask, in days, and the word Yahoo knows it by. */
export const RANGES = [30, 90, 180, 365] as const;
const YAHOO_RANGE: Record<number, string> = { 30: '1mo', 90: '3mo', 180: '6mo', 365: '1y' };

/** The exchange suffixes Stooq names a market by, for the second source only (no suffix is the US list). */
const STOOQ_MARKETS: Readonly<Record<string, string>> = { L: 'uk', T: 'jp', HK: 'hk', DE: 'de' };

/** What a symbol is, for choosing among a search's answers: things with a daily close worth comparing. */
const PRICED = new Set(['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND', 'CRYPTOCURRENCY', 'CURRENCY', 'FUTURE']);

export interface StockHistory {
  symbol: string;
  days: Daily[];
  source: typeof YAHOO | typeof STOOQ;
  /** What the exchange quotes in: USD, AUD, JPY, GBp. Stooq does not say: USD for a US symbol, else ''. */
  currency: string;
  /** What the company or fund is called, when the source says. */
  name: string | null;
}

export interface StockRow {
  figures: StockFigures;
  days: Daily[];
  source: StockHistory['source'];
  currency: string;
  name: string | null;
}

export interface StockSet {
  rows: StockRow[];
  /** Days back, one of RANGES. */
  range: number;
  /** The latest day any row has, `2026-11-24`. */
  asOf: string;
  /** Where the rows came from, once each. */
  sources: StockHistory['source'][];
}

/** One answer of the source's own symbol search. */
export interface StockCandidate {
  symbol: string;
  name: string;
  /** The exchange, as the source writes it ("NASDAQ", "ASX", "Tokyo"). */
  exchange: string;
  type: string;
}

export interface StockDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  yahooBreaker?: CircuitBreaker;
  stooqBreaker?: CircuitBreaker;
  timeoutMs?: number;
}

const down = () =>
  new LookupError(
    'down',
    'The price service did not answer. Nothing was sent to a model. Try again in a minute.',
  );
const missing = (ticker: string) =>
  new LookupError(
    'not_found',
    `I could not find a stock with the ticker “${ticker}”. Check the ticker, or use the company name, like “Apple stock price”.`,
  );
const unnamed = (words: string) =>
  new LookupError(
    'not_found',
    `I could not find a listed company or fund called “${words}”. Check the spelling, or use its ticker.`,
  );
const thin = (ticker: string) =>
  new LookupError(
    'not_found',
    `There is not enough price history for ${ticker} to say anything honest about it, so nothing is shown.`,
  );

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Yahoo's search reply into candidates worth a price chart, in its own order. Pure. */
export function readSearch(raw: unknown): StockCandidate[] {
  const quotes = (raw as { quotes?: unknown } | null)?.quotes;
  if (!Array.isArray(quotes)) return [];
  const out: StockCandidate[] = [];
  for (const q of quotes) {
    const r = (q ?? {}) as Record<string, unknown>;
    const symbol = str(r.symbol).trim().toUpperCase();
    const type = str(r.quoteType).toUpperCase();
    if (!symbol || !PRICED.has(type) || r.isYahooFinance === false) continue;
    out.push({
      symbol,
      name: (str(r.longname) || str(r.shortname) || symbol).trim().slice(0, 80),
      exchange: (str(r.exchDisp) || str(r.exchange)).trim().slice(0, 30),
      type,
    });
  }
  return out;
}

/** A symbol's Stooq spelling, or null where Stooq has no market for it (an Australian or Korean listing, an index). */
export function stooqSymbol(symbol: string): string | null {
  const s = symbol.toLowerCase();
  if (s.startsWith('^') || s.includes('=')) return null;
  const dot = s.lastIndexOf('.');
  const suffix = dot > 0 ? symbol.slice(dot + 1).toUpperCase() : '';
  if (!suffix) return `${s}.us`;
  const market = STOOQ_MARKETS[suffix];
  return market ? `${s.slice(0, dot)}.${market}` : null;
}

export class StockLookup {
  private readonly cache = new Map<string, { at: number; value: StockHistory }>();
  private readonly found = new Map<string, { at: number; value: StockCandidate[] }>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly yahooBreaker: CircuitBreaker;
  private readonly stooqBreaker: CircuitBreaker;
  private readonly timeoutMs: number;

  constructor(d: StockDeps = {}) {
    this.fetchImpl = d.fetchImpl ?? ((i, o) => fetch(i, o));
    this.now = d.now ?? Date.now;
    this.yahooBreaker = d.yahooBreaker ?? new CircuitBreaker();
    this.stooqBreaker = d.stooqBreaker ?? new CircuitBreaker();
    this.timeoutMs = d.timeoutMs ?? 4000;
  }

  private get(
    key: string,
    breaker: CircuitBreaker,
    url: string,
    accept: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    return guarded(
      {
        key,
        breaker,
        timeoutMs: this.timeoutMs,
        retry: { maxAttempts: 2, baseMs: 150, capMs: 400 },
        ...(signal && { signal }),
      },
      async (sig) => {
        const res = await this.fetchImpl(url, {
          headers: { accept, 'user-agent': 'NVX-Ancile' },
          redirect: 'error',
          signal: sig,
        });
        // 404 is "no such ticker": it comes back to the caller (permanent, not retried). Anything else that is not
        // a success is an error the retry rules read by its status.
        if (!res.ok && res.status !== 404)
          throw Object.assign(new Error(`${key} ${res.status}`), { status: res.status });
        // The body is read here, inside the guard: once the guard returns it cancels the request's signal, and a
        // body read after that fails (25 Nov: every real Yahoo answer was lost this way and fell through to Stooq).
        const body = await res.text();
        return new Response(body, { status: res.status, headers: res.headers });
      },
    );
  }

  /**
   * The source's own symbol search: what a company name or a half-remembered ticker is listed as, best first, on
   * any exchange it covers. Kept an hour. Throws a `LookupError` only; an empty list is "nothing by that name".
   */
  async search(words: string, signal?: AbortSignal): Promise<StockCandidate[]> {
    const q = words.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!q) return [];
    const key = q.toLowerCase();
    const kept = this.found.get(key);
    if (kept && this.now() - kept.at < SEARCH_CACHE_MS) return kept.value;
    let list: StockCandidate[];
    try {
      const res = await this.get(
        'yahoo-search',
        this.yahooBreaker,
        `${YAHOO_SEARCH_URL}?${new URLSearchParams({ q, quotesCount: '8', newsCount: '0', listsCount: '0', lang: 'en-US' })}`,
        'application/json',
        signal,
      );
      if (!res.ok) throw down();
      list = readSearch(await res.json().catch(() => null));
    } catch {
      throw down();
    }
    this.found.set(key, { at: this.now(), value: list });
    if (this.found.size > 100) this.found.delete(this.found.keys().next().value as string);
    return list;
  }

  /** Yahoo: the history, 'missing' for a ticker it does not know, null for an answer in a shape we do not know. */
  private async yahoo(
    ticker: string,
    range: number,
    signal?: AbortSignal,
  ): Promise<StockHistory | 'missing' | null> {
    const url = `${YAHOO_URL}/${encodeURIComponent(ticker)}?${new URLSearchParams({
      range: YAHOO_RANGE[range] ?? '1y',
      interval: '1d',
    })}`;
    const res = await this.get('yahoo-finance', this.yahooBreaker, url, 'application/json', signal);
    if (res.status === 404) return 'missing';
    const body = (await res.json().catch(() => null)) as {
      chart?: { error?: { code?: unknown } | null };
    } | null;
    if (body?.chart?.error?.code === 'Not Found') return 'missing';
    const got = readChart(body);
    // The ticker we asked for is the one we got; its prices are in the currency its exchange quotes.
    if (!got || got.symbol.toUpperCase() !== ticker.toUpperCase()) return null;
    return { symbol: ticker, days: got.days, source: YAHOO, currency: got.currency, name: got.name };
  }

  /** Stooq: the history, or null for anything that is not its CSV (a bot check, "No data") or a market it lacks. */
  private async stooq(ticker: string, range: number, signal?: AbortSignal): Promise<StockHistory | null> {
    const code = stooqSymbol(ticker);
    if (!code) return null;
    const t = this.now();
    const url = `${STOOQ_URL}?${new URLSearchParams({
      s: code,
      i: 'd',
      d1: ymd(t - range * 86_400_000),
      d2: ymd(t),
    })}`;
    const res = await this.get('stooq', this.stooqBreaker, url, 'text/csv', signal);
    const days = res.ok ? readStooq(await res.text().catch(() => '')) : null;
    return days
      ? { symbol: ticker, days, source: STOOQ, currency: code.endsWith('.us') ? 'USD' : '', name: null }
      : null;
  }

  /** The history for one ticker, from the cache when it is under ten minutes old. Throws a `LookupError` only. */
  async history(ticker: string, range: number, signal?: AbortSignal): Promise<StockHistory> {
    const key = `${ticker}|${range}`;
    const kept = this.cache.get(key);
    if (kept && this.now() - kept.at < STOCK_CACHE_MS) return kept.value;
    let got: StockHistory | null = null;
    try {
      const y = await this.yahoo(ticker, range, signal);
      if (y === 'missing') throw missing(ticker);
      got = y;
    } catch (err) {
      if (err instanceof LookupError) throw err;
      // Yahoo did not answer: Stooq is the other way to ask.
    }
    if (!got) {
      try {
        got = await this.stooq(ticker, range, signal);
      } catch {
        // Neither answered.
      }
    }
    if (!got) throw down();
    this.cache.set(key, { at: this.now(), value: got });
    if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value as string);
    return got;
  }

  /**
   * What a company name, a fund or a ticker is listed as: the ticker itself when the source has prices for it,
   * otherwise the source's own search, best first. Throws a `LookupError` only ("not found" when nothing is listed
   * by those words).
   */
  async resolve(
    words: string,
    signal?: AbortSignal,
  ): Promise<{ symbol: string; name: string | null; others: StockCandidate[] }> {
    const typed = words.trim().replace(/^\$/, '');
    // A ticker as typed, in capitals ("AAPL", "BHP.AX", "7203.T"): the source's chart answers for it or says it does
    // not know it. Anything else is words, and the source's search reads them.
    if (typed === typed.toUpperCase() && /^\^?[A-Z0-9]{1,10}(?:[.\-=][A-Z0-9]{1,4})?$/.test(typed)) {
      const symbol = typed.toUpperCase();
      try {
        const h = await this.history(symbol, 30, signal);
        return { symbol, name: h.name, others: [] };
      } catch (err) {
        if (!(err instanceof LookupError) || err.kind !== 'not_found') throw err;
        // Not a listed ticker: it may be a name written in capitals, so the source's search reads it below.
      }
    }
    const list = await this.search(typed, signal);
    const [best, ...others] = list;
    if (!best) throw unnamed(typed);
    return { symbol: best.symbol, name: best.name, others: others.slice(0, 2) };
  }

  /** The figures for each ticker over the range, or one `LookupError` for the first that cannot be had. */
  async compare(tickers: readonly string[], range: number, signal?: AbortSignal): Promise<StockSet> {
    const histories = await Promise.all(tickers.map((t) => this.history(t, range, signal)));
    const rows = histories.map((h): StockRow => {
      const figures = figuresFor(h.symbol, h.days, range <= 30 ? 15 : 20);
      if (!figures) throw thin(h.symbol);
      return { figures, days: h.days, source: h.source, currency: h.currency, name: h.name };
    });
    const asOf = rows.map((r) => r.figures.asOf).reduce((a, b) => (a > b ? a : b));
    return { rows, range, asOf, sources: [...new Set(rows.map((r) => r.source))] };
  }
}
