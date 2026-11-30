/**
 * ------------------------------------------------------------------
 *  Title    |  K5b: which stocks a question names
 *  Ref      |  K5b · keystone-stocks.ts, keystone-views.ts (matchSymbols)
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  The three example phrases name their stocks and
 *           |  the right window; a question that only looks like one
 *           |  (a Tesla Model 3, a name the map does not know, a
 *           |  capital-letter shout) names nothing and goes to a model.
 *  How      |  A fixture declaration shaped like Core's, a fixed clock
 *           |  (Wednesday 25 November 2026), the real time words.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { readStockWords, STOCK_NAMES } from '../src/keystone-stocks';
import { KeystoneViewDecl as Decl, type KeystoneViewDecl, matchView } from '../src/keystone-views';

const NOW = new Date(2026, 10, 25, 11, 0, 0); // Wed 25 Nov 2026

const STOCKS: KeystoneViewDecl = {
  id: 'lookup.stocks',
  title: 'Stocks',
  from: 'Yahoo Finance, then Stooq',
  phrases: ['stock price'],
  params: {
    defaults: { range: 365 },
    time: { param: 'range', steps: [30, 90, 180, 365] },
    label: '{tickers}: price, change and volatility, {window}',
    symbols: { param: 'tickers', max: 4 },
  },
};

const m = (text: string) => matchView(text, [STOCKS], NOW);
const tickers = (text: string) => m(text)?.params.tickers ?? null;

describe('the declaration', () => {
  it('is a valid Keystone declaration', () => {
    expect(Decl.safeParse(STOCKS).success).toBe(true);
  });
});

describe('names and tickers', () => {
  it('reads company names, longest first, with "&", possessives and cashtags', () => {
    expect(readStockWords('compare Apple and Microsoft')?.tickers).toEqual(['AAPL', 'MSFT']);
    expect(readStockWords('bank of america stock')?.tickers).toEqual(['BAC']);
    expect(readStockWords('Johnson & Johnson vs Pfizer')?.tickers).toEqual(['JNJ', 'PFE']);
    expect(readStockWords("Apple's stock")?.tickers).toEqual(['AAPL']);
    expect(readStockWords('$tsla price')?.tickers).toEqual(['TSLA']);
    expect(readStockWords('AT&T stock')?.tickers).toEqual(['T']);
  });

  it('reads tickers typed in capitals, with .US and the class-B shape', () => {
    expect(readStockWords('AAPL vs MSFT')).toMatchObject({ tickers: ['AAPL', 'MSFT'], typed: 2 });
    expect(readStockWords('MSFT.US vs AAPL.US')?.tickers).toEqual(['MSFT', 'AAPL']);
    expect(readStockWords('BRK.B stock')?.tickers).toEqual(['BRK-B']);
    expect(readStockWords('Why is XYZW up')?.tickers).toEqual(['XYZW']);
  });

  it('names nothing for another exchange, a shout in capitals, or words that are not companies', () => {
    expect(readStockWords('BHP.AX stock price')).toBeNull();
    expect(readStockWords('COMPARE STOCK PRICE')).toBeNull();
    expect(readStockWords('the price of a banana')).toBeNull();
    expect(readStockWords('I AM ASKING')).toBeNull();
    expect(readStockWords('')).toBeNull();
    expect(readStockWords('x'.repeat(300))).toBeNull();
  });

  it('every ticker in the map is a ticker shape', () => {
    for (const t of Object.values(STOCK_NAMES)) expect(t).toMatch(/^[A-Z]{1,5}(-[A-Z])?$/);
  });
});

describe('the example questions', () => {
  it('"compare Apple and Microsoft stock price and volatility this year" is a year of both', () => {
    const got = m('compare Apple and Microsoft stock price and volatility this year');
    expect(got).toMatchObject({
      id: 'lookup.stocks',
      params: { tickers: 'AAPL, MSFT', range: 365 },
      label: 'AAPL, MSFT: price, change and volatility, last 365 days',
    });
  });

  it('"AAPL vs MSFT" is a year of both, by default', () => {
    expect(m('AAPL vs MSFT')).toMatchObject({ params: { tickers: 'AAPL, MSFT', range: 365 } });
    expect(m('MSFT.US vs AAPL.US')).toMatchObject({ params: { tickers: 'MSFT, AAPL' } });
  });

  it('"how has Tesla stock done this month" is a month of one', () => {
    expect(m('how has Tesla stock done this month')).toMatchObject({
      params: { tickers: 'TSLA', range: 30 },
      label: 'TSLA: price, change and volatility, last 30 days',
    });
  });

  it('other ways to say it', () => {
    expect(tickers('Nvidia stock price')).toBe('NVDA');
    expect(tickers("what's the price of Tesla")).toBe('TSLA');
    expect(tickers('tesla vs ford stock')).toBe('TSLA, F');
    expect(tickers('Apple share price ytd')).toBe('AAPL');
    expect(m('Apple stock over the last 3 months')?.params.range).toBe(90);
    expect(m('Apple stock over the last 6 months')?.params.range).toBe(180);
    expect(m('Apple stock this year')?.params.range).toBe(365);
    expect(m('Apple stock over the past year')?.params.range).toBe(365);
  });

  it('"over 3 months", "for 6 months" and "over a year" are windows that end today', () => {
    // This one went to a model, which said it could not see prices.
    expect(m('compare Nvidia and AMD stock over 3 months')).toMatchObject({
      params: { tickers: 'NVDA, AMD', range: 90 },
    });
    expect(m('compare nvidia and amd stock over two months')?.params.range).toBe(90);
    expect(m('apple stock for 6 months')?.params).toMatchObject({ tickers: 'AAPL', range: 180 });
    expect(m('how has tesla stock done over a year')?.params).toMatchObject({ tickers: 'TSLA', range: 365 });
    // "in 3 months" may be the future: a model takes it.
    expect(m('what will Nvidia stock be in 3 months')).toBeNull();
  });
});

describe('questions that only look like stock questions', () => {
  it('a question with other words left over is not matched', () => {
    expect(m('the price of a Tesla Model 3')).toBeNull();
    expect(m('how do I read an Apple stock certificate in my notebook')).toBeNull();
    expect(m('why did Microsoft stock rise after the Github deal')).toBeNull();
  });

  it('a name with no stock cue, and one word alone, are not matched', () => {
    expect(m('compare Apple and Microsoft')).toBeNull();
    expect(m('Tesla')).toBeNull();
    expect(m('AAPL')).toBeNull();
    expect(m('Apple pie recipe')).toBeNull();
  });

  it('a name the map does not know is not matched, so it goes to a model as it does today', () => {
    expect(m('how has Gizmo Corp stock done this month')).toBeNull();
    expect(m('stock price')).toBeNull();
    expect(m('what is a stock')).toBeNull();
  });

  it('a window that is too short, or not today-ending, is not matched', () => {
    expect(m('Tesla stock today')).toBeNull();
    expect(m('Tesla stock this week')).toBeNull();
    expect(m('Tesla stock yesterday')).toBeNull();
    expect(m('Tesla stock last month')).toBeNull();
    expect(m('Tesla stock older than a month')).toBeNull();
  });

  it('more than four tickers match nothing', () => {
    expect(m('AAPL vs MSFT vs TSLA vs NVDA vs AMZN stock')).toBeNull();
  });

  it('typing never throws', () => {
    for (const t of [
      '$',
      '$$$ stock',
      'stock '.repeat(80),
      '😀 price',
      'AAPL.',
      'vs vs vs',
      '.',
      'BRK. stock',
    ])
      expect(() => m(t)).not.toThrow();
  });
});
