/**
 * ------------------------------------------------------------------
 *  Title    |  K5b: stock prices in the bar, on recorded replies
 *  Ref      |  K5b · lookups/stockSource.ts, stockViews.ts, wiring/k5.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Two tickers are drawn with no model: figures and a chart
 *           |  of both, the numbers worked by Core; a ticker not found,
 *           |  a service that is down, a history too short, a private
 *           |  notebook and the setting off each give one plain line;
 *           |  the three example phrases go through the bar's real
 *           |  answer path with zero tokens.
 *  How      |  `fixtures/yahoo-aapl-1y.json` is the real chart reply
 *           |  for AAPL, probed on 25 Nov 2026 (trimmed to the closes
 *           |  and volumes). MSFT is that reply scaled (a stand-in: the
 *           |  shape is what is tested). Stooq's CSV is written in its
 *           |  documented shape from the same days: Stooq answered with
 *           |  a bot check when probed, recorded as
 *           |  `fixtures/stooq-bot-check.html`. Nothing touches the net.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { checkSurface, KeystoneAnswerEvent, matchView, type Surface } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { keystoneAnswers } from '../../src/keystone/answer';
import { KeystoneSurfaces } from '../../src/keystone/surfaceAnswer';
import { STOCK_CACHE_MS, StockLookup } from '../../src/lookups/stockSource';
import { dailyReturns, readChart, readStooq, volatility } from '../../src/lookups/stocks';
import {
  figuresOf,
  openStocks,
  pricesOf,
  STOCK_DEFS,
  STOCKS_DECL,
  stockLine,
  stockRunners,
} from '../../src/lookups/stockViews';
import { LookupError } from '../../src/lookups/weather';
import { registryActions } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { ViewRegistry } from '../../src/surfaces/views/registry';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').replace(/^﻿/, '');
const AAPL = JSON.parse(fixture('yahoo-aapl-1y.json'));
/** MSFT: the same shape with other prices (scaled and bent), so the two lines differ. */
const MSFT = (() => {
  const m = structuredClone(AAPL);
  const r = m.chart.result[0];
  r.meta.symbol = 'MSFT';
  r.indicators.quote[0].close = r.indicators.quote[0].close.map((c: number, i: number) => c * 1.4 - i * 0.1);
  return m;
})();
const BOT_CHECK = fixture('stooq-bot-check.html');
const csvOf = (reply: typeof AAPL) =>
  `Date,Open,High,Low,Close,Volume\n${(readChart(reply)?.days ?? [])
    .map((d) => `${d.date},${d.close},${d.close},${d.close},${d.close},${d.volume}`)
    .join('\n')}\n`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, status = 200) => new Response(body, { status });
const replyFor = (url: string) =>
  url.includes('/MSFT?') ? json(MSFT) : url.includes('/AAPL?') ? json(AAPL) : json({}, 404);

function lookup(handler: (url: string) => Response, clock = { t: Date.UTC(2026, 10, 25) }) {
  const urls: string[] = [];
  const stocks = new StockLookup({
    fetchImpl: (async (u: string | URL | Request) => {
      urls.push(String(u));
      return handler(String(u));
    }) as typeof fetch,
    now: () => clock.t,
    timeoutMs: 500,
  });
  return { stocks, urls, clock };
}

describe('the numbers, worked by Core from the recorded reply', () => {
  it('reads the closes, and the volatility is the standard deviation of the daily returns, yearly as x sqrt(252)', async () => {
    const days = readChart(AAPL)?.days ?? [];
    expect(days.length).toBeGreaterThan(240);
    expect(days[0]?.date).toBe('2025-11-25');
    expect(days.at(-1)?.date).toBe('2026-11-24');
    const { stocks } = lookup(replyFor);
    const set = await stocks.compare(['AAPL'], 365);
    const f = set.rows[0]?.figures;
    // Independently: the sample standard deviation of close-to-close returns.
    const r = dailyReturns(days.map((d) => d.close));
    const mean = r.reduce((a, b) => a + b, 0) / r.length;
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
    expect(volatility(days.map((d) => d.close))).toBeCloseTo(sd, 12);
    expect(f?.dailyVol).toBeCloseTo(sd, 12);
    expect(f?.yearlyVol).toBeCloseTo(sd * Math.sqrt(252), 12);
    expect(f?.first).toBeCloseTo(276.97, 2);
    expect(f?.last).toBeCloseTo(354.07, 2);
    expect(f?.change).toBeCloseTo(354.07 / 276.97 - 1, 4);
    expect(set.asOf).toBe('2026-11-24');
    expect(set.sources).toEqual(['Yahoo Finance']);
  });

  it('asks Yahoo with the ticker and the range and nothing else, and keeps the answer ten minutes', async () => {
    const { stocks, urls, clock } = lookup(replyFor);
    await stocks.compare(['AAPL', 'MSFT'], 365);
    await stocks.compare(['AAPL'], 365);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe('https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=1y&interval=1d');
    clock.t += STOCK_CACHE_MS + 1;
    await stocks.compare(['AAPL'], 90);
    expect(urls).toHaveLength(3);
    expect(urls[2]).toContain('range=3mo');
  });
});

describe('the two sources', () => {
  it('reads the answer before the guard lets go of the request, as a real fetch needs', async () => {
    // 25 Nov: a real fetch's body cannot be read once its signal is cancelled, and the guard cancels it as it
    // returns. The body was read after, so every real Yahoo answer was lost and the bar said the service was down.
    const urls: string[] = [];
    const stocks = new StockLookup({
      fetchImpl: (async (u: string | URL | Request, init?: RequestInit) => {
        urls.push(String(u));
        const signal = init?.signal as AbortSignal;
        const bytes = new TextEncoder().encode(JSON.stringify(AAPL));
        const body = new ReadableStream<Uint8Array>(
          {
            pull(c) {
              if (signal.aborted) c.error(new DOMException('This operation was aborted', 'AbortError'));
              else {
                c.enqueue(bytes);
                c.close();
              }
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
      now: () => Date.UTC(2026, 10, 25),
      timeoutMs: 500,
    });
    const set = await stocks.compare(['AAPL'], 365);
    expect(set.sources).toEqual(['Yahoo Finance']);
    expect(urls.every((u) => u.includes('yahoo'))).toBe(true);
  });

  it('falls back to Stooq when Yahoo is down, and says which source answered', async () => {
    const csv = csvOf(AAPL);
    const { stocks, urls } = lookup((u) => (u.includes('yahoo') ? json({}, 503) : text(csv)));
    const set = await stocks.compare(['AAPL'], 365);
    expect(set.sources).toEqual(['Stooq']);
    expect(stockLine(set)).toBe('From Stooq, as of 24 Nov 2026. Not financial advice. No model asked.');
    expect(
      urls.some((u) => u.startsWith('https://stooq.com/q/d/l/?s=aapl.us&i=d&d1=20251125&d2=20261125')),
    ).toBe(true);
    expect(readStooq(csv)?.length).toBe(readChart(AAPL)?.days.length);
  });

  it('reads Stooq bot-check page, "No data" and a Yahoo reply of an unknown shape as no answer, then says so', async () => {
    expect(readStooq(BOT_CHECK)).toBeNull();
    expect(readStooq('No data')).toBeNull();
    const dead = lookup((u) => (u.includes('yahoo') ? json({ chart: { result: [{}] } }) : text(BOT_CHECK)));
    const err = await dead.stocks.compare(['AAPL'], 365).catch((e) => e);
    expect(err).toBeInstanceOf(LookupError);
    expect(err.kind).toBe('down');
    expect(err.say).toContain('did not answer');
  });

  it('says a ticker is not found, with no call to the second source', async () => {
    const { stocks, urls } = lookup(() =>
      json({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } }, 404),
    );
    const err = await stocks.compare(['XYZW'], 365).catch((e) => e);
    expect(err.kind).toBe('not_found');
    expect(err.say).toContain('XYZW');
    expect(urls).toHaveLength(1);
  });

  it('says nothing for a history too short to be honest', async () => {
    const short = structuredClone(AAPL);
    const r = short.chart.result[0];
    r.timestamp = r.timestamp.slice(0, 10);
    r.indicators.quote[0].close = r.indicators.quote[0].close.slice(0, 10);
    const err = await lookup(() => json(short))
      .stocks.compare(['AAPL'], 365)
      .catch((e) => e);
    expect(err.kind).toBe('not_found');
    expect(err.say).toContain('not enough price history');
  });
});

describe('the cards', () => {
  const registry = new ViewRegistry();
  for (const d of STOCK_DEFS) registry.register(d, async () => ({ shape: 'figures', items: [] }));
  const mem = new MemorySurfaceStore();
  const keep = (call: { kind: string; spec: unknown }): Promise<Surface> =>
    mem.create({
      workspaceId: 'wsp_x',
      threadId: null,
      notebookId: null,
      runId: null,
      callId: null,
      kind: call.kind as Surface['kind'],
      spec: call.spec as Record<string, unknown>,
      source: 'ancile',
      private: false,
      tainted: false,
      wait: false,
      deadline: null,
    });
  const deps = (s: StockLookup, gate: 'ok' | 'off' | 'private') => ({
    stocks: s,
    gate: async () => gate,
    check: (call: unknown) =>
      checkSurface(call, { actions: registryActions, earlier: [], views: registry.lookup }),
    store: async (call: { kind: string; spec: unknown }) => keep(call),
  });
  const req = (tickers: string, range = 365) => ({
    view: 'lookup.stocks',
    params: { tickers, range },
    scope: { notebookId: null, threadId: null },
    private: false,
  });

  it('draws figures and a line chart of both, accepted by the real checker, with the source, the date, the warning and no model', async () => {
    const out = await openStocks(deps(lookup(replyFor).stocks, 'ok'), req('AAPL, MSFT'));
    expect(out && 'surface' in out).toBe(true);
    if (!out || !('surface' in out)) return;
    expect(out.surface.kind).toBe('figures');
    expect(out.surface.spec).toMatchObject({
      view: 'lookup.stocks',
      params: { tickers: ['AAPL', 'MSFT'], range: 365 },
    });
    expect(out.more?.[0]?.kind).toBe('chart');
    expect(out.line).toBe('From Yahoo Finance, as of 24 Nov 2026. Not financial advice. No model asked.');
  });

  it('figures hold last close against the first day, and volatility; the chart indexes both to 100 on shared days', async () => {
    const set = await lookup(replyFor).stocks.compare(['AAPL', 'MSFT'], 365);
    const fig = figuresOf(set);
    expect(fig.shape === 'figures' && fig.items.map((i) => i.id)).toEqual([
      'AAPL.close',
      'MSFT.close',
      'AAPL.vol',
      'MSFT.vol',
    ]);
    const aapl = fig.shape === 'figures' ? fig.items[0] : undefined;
    expect(aapl).toMatchObject({
      value: 354.07,
      format: 'currency',
      against: { label: '25 Nov 2025', value: 276.97 },
    });
    expect((aapl?.trend ?? []).length).toBeLessThanOrEqual(60);
    const chart = pricesOf(set);
    expect(chart.shape).toBe('series');
    if (chart.shape !== 'series') return;
    expect(chart.series.map((s) => s.id)).toEqual(['AAPL', 'MSFT']);
    expect(chart.series[0]?.points[0]?.y).toBe(100);
    expect(chart.series[1]?.points[0]?.y).toBe(100);
    expect(chart.series[0]?.points.length).toBe(chart.series[1]?.points.length);
    // One ticker is its own closes in dollars, not indexed.
    const one = pricesOf(await lookup(replyFor).stocks.compare(['AAPL'], 365));
    expect(one.shape === 'series' && one.y.format).toBe('currency');
  });

  it('says why in one line, and never a number, when the ticker is not found or the service is down', async () => {
    const missing = await openStocks(deps(lookup(() => json({}, 404)).stocks, 'ok'), req('XYZW'));
    expect(missing).toMatchObject({ say: expect.stringContaining('XYZW') });
    const dead = await openStocks(deps(lookup(() => json({}, 500)).stocks, 'ok'), req('AAPL'));
    expect(dead).toMatchObject({ say: expect.stringContaining('did not answer') });
  });

  it('makes no call at all in a private notebook or with the setting off, and compares two at a time', async () => {
    const l = lookup(replyFor);
    expect(await openStocks(deps(l.stocks, 'private'), req('AAPL, MSFT'))).toMatchObject({
      say: expect.stringContaining('private'),
    });
    expect(await openStocks(deps(l.stocks, 'off'), req('AAPL, MSFT'))).toMatchObject({
      say: expect.stringContaining('off'),
    });
    expect(await openStocks(deps(l.stocks, 'ok'), req('AAPL, MSFT, TSLA'))).toMatchObject({
      say: expect.stringContaining('two stocks at a time'),
    });
    expect(l.urls).toHaveLength(0);
  });

  it('the registry runner (a surface drawing its own data) is refused behind the same gate', async () => {
    const l = lookup(replyFor);
    const ctx = { notebookId: 'nb', threadId: null } as never;
    await expect(
      stockRunners(l.stocks, async () => 'private')['lookup.stocks']?.(
        { tickers: ['AAPL'], range: 365 },
        ctx,
        {},
      ),
    ).rejects.toMatchObject({ code: 'surface.lookup_private' });
    await expect(
      stockRunners(l.stocks, async () => 'off')['lookup.stocks_prices']?.(
        { tickers: ['AAPL'], range: 365 },
        ctx,
        {},
      ),
    ).rejects.toMatchObject({ code: 'surface.lookup_off' });
    expect(l.urls).toHaveLength(0);
    const data = await stockRunners(l.stocks, async () => 'ok')['lookup.stocks_prices']?.(
      { tickers: ['AAPL'], range: 365 },
      { notebookId: null, threadId: null } as never,
      {},
    );
    expect(data).toMatchObject({ shape: 'series' });
    await expect(
      stockRunners(lookup(() => json({}, 404)).stocks, async () => 'ok')['lookup.stocks']?.(
        { tickers: ['XYZW'], range: 365 },
        { notebookId: null, threadId: null } as never,
        {},
      ),
    ).rejects.toMatchObject({ code: 'surface.lookup_ticker_not_found' });
  });
});

describe('the bar, through the real answer path', () => {
  const refuse = () => {
    throw new Error('a model was asked');
  };
  const barWith = (handler: (url: string) => Response, gate: 'ok' | 'off' | 'private' = 'ok') => {
    const registry = new ViewRegistry();
    for (const d of STOCK_DEFS) registry.register(d, async () => ({ shape: 'figures', items: [] }));
    const mem = new MemorySurfaceStore();
    const l = lookup(handler);
    const surfaces = new KeystoneSurfaces();
    surfaces.bindViews({
      list: () => [STOCKS_DECL],
      open: (r) =>
        openStocks(
          {
            stocks: l.stocks,
            gate: async () => gate,
            check: (call) =>
              checkSurface(call, { actions: registryActions, earlier: [], views: registry.lookup }),
            store: async (call) =>
              mem.create({
                workspaceId: 'wsp_x',
                threadId: null,
                notebookId: null,
                runId: null,
                callId: null,
                kind: call.kind as Surface['kind'],
                spec: call.spec as Record<string, unknown>,
                source: 'ancile',
                private: false,
                tainted: false,
                wait: false,
                deadline: null,
              }),
          },
          r,
        ),
    });
    const answers = keystoneAnswers({
      workspaceId: 'wsp_x',
      registry: { chain: refuse, tierOf: refuse } as never,
      gateway: { stream: refuse } as never,
      threads: {} as never,
      isPrivate: async () => false,
      search: { passages: refuse, messages: refuse } as never,
      readNotebook: async () => null,
      readThread: async () => null,
      surfaces,
    });
    const ask = async (question: string) => {
      const ctl = new AbortController();
      const prepared = await answers.prepare(
        { question, read: { notebook: false, thread: false } },
        ctl.signal,
      );
      const events: { type: string; text?: string; line?: string }[] = [];
      for await (const e of answers.run(prepared, ctl.signal))
        events.push(KeystoneAnswerEvent.parse(e) as never);
      return events;
    };
    return { ask, l };
  };

  it.each([
    'compare Apple and Microsoft stock price and volatility this year',
    'AAPL vs MSFT',
    'MSFT.US vs AAPL.US',
  ])('"%s" draws both with zero tokens and never reaches a model', async (q) => {
    const { ask, l } = barWith(replyFor);
    const events = await ask(q);
    expect(events.map((e) => e.type)).toEqual([
      'surface_open',
      'surface_open',
      'surface_done',
      'surface_done',
      'done',
    ]);
    expect(events[0]).toMatchObject({ view: 'lookup.stocks', rung: 1 });
    expect(events[0]?.line).toContain('Not financial advice. No model asked.');
    expect(events[1]).toMatchObject({ also: true });
    expect(events.at(-1)).toMatchObject({ input_tokens: 0, output_tokens: 0, cost_usd: 0 });
    expect(l.urls.every((u) => u.startsWith('https://query1.finance.yahoo.com/'))).toBe(true);
  });

  it('"how has Tesla stock done this month" asks for a month of one ticker', async () => {
    const tsla = structuredClone(AAPL);
    tsla.chart.result[0].meta.symbol = 'TSLA';
    const { ask, l } = barWith((u) => (u.includes('/TSLA?') ? json(tsla) : json({}, 404)));
    const events = await ask('how has Tesla stock done this month');
    expect(events[0]).toMatchObject({ type: 'surface_open', view: 'lookup.stocks' });
    expect(l.urls).toEqual(['https://query1.finance.yahoo.com/v8/finance/chart/TSLA?range=1mo&interval=1d']);
  });

  it('a private notebook, the setting off and a ticker not found each give one plain line and no model', async () => {
    for (const [gate, word] of [
      ['private', 'private'],
      ['off', 'off'],
    ] as const) {
      const { ask, l } = barWith(replyFor, gate);
      const ev = await ask('AAPL vs MSFT');
      expect(ev.map((e) => e.type)).toEqual(['delta', 'done']);
      expect(ev[0]?.text).toContain(word);
      expect(l.urls).toHaveLength(0);
    }
    const none = await barWith(() => json({}, 404)).ask('XYZW vs AAPL');
    expect(none.map((e) => e.type)).toEqual(['delta', 'done']);
    expect(none[0]?.text).toContain('could not find');
  });

  it('a company the map does not know, and a look-alike question, go to a model as they do today', async () => {
    const { ask, l } = barWith(replyFor);
    await expect(ask('how has Gizmo Corp stock done this month')).rejects.toThrow('a model was asked');
    await expect(ask('the price of a Tesla Model 3')).rejects.toThrow('a model was asked');
    expect(l.urls).toHaveLength(0);
  });

  it('the row the Cockpit offers is the one Core answers with', () => {
    const m = matchView(
      'compare Apple and Microsoft stock price and volatility this year',
      [STOCKS_DECL],
      new Date(2026, 10, 25),
    );
    expect(m).toMatchObject({
      id: 'lookup.stocks',
      params: { tickers: 'AAPL, MSFT', range: 365 },
      label: 'AAPL, MSFT: price, change and volatility, last 365 days',
    });
  });
});
