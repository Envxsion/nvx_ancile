/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: the Prompt cache card says when a start moved
 *  Ref      |  ROADMAP.md CA6 · docs/prompt-caching.md (The prefix guard)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The cache report counts requests whose start was not
 *           |  the bytes the last one sent, with no new model or fresh
 *           |  start to explain it. The card shows that count only
 *           |  when it is above zero, so it adds no words until it
 *           |  matters, and says one request or many.
 * ------------------------------------------------------------------
 */
import type { CacheReport, CacheTotals } from '@nvx/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CacheLedgerBody } from '../src/usage/CacheView';

afterEach(cleanup);

const totals = (over: Partial<CacheTotals> = {}): CacheTotals => ({
  calls: 40,
  reported_calls: 40,
  input_tokens: 1_680_000,
  reported_input_tokens: 1_680_000,
  hit_tokens: 1_400_000,
  write_tokens: 60_000,
  hit_rate: 0.83,
  cost_usd: 1.2,
  cost_if_cold_usd: 4.8,
  saved_usd: 3.6,
  misses: 4,
  ...over,
});

const report = (over: Partial<CacheTotals> = {}): CacheReport => ({
  range: 'week',
  tz: 'UTC',
  from: '2026-11-15T00:00:00.000Z',
  to: '2026-11-22T00:00:00.000Z',
  totals: totals(over),
  by_notebook: [],
  by_model: [],
  top_reasons: [],
});

describe('the Prompt cache card and a request whose start moved', () => {
  it('adds nothing when no start moved without a reason', () => {
    render(<CacheLedgerBody report={report()} />);
    expect(screen.queryByText('Start changed')).toBeNull();
    cleanup();
    render(<CacheLedgerBody report={report({ prefix_breaks: 0 })} />);
    expect(screen.queryByText('Start changed')).toBeNull();
  });

  it('says how many, in plain words, once there are some', () => {
    render(<CacheLedgerBody report={report({ prefix_breaks: 3 })} />);
    expect(screen.getByText('Start changed')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(
      screen.getByText(/requests began differently from the last one, with nothing to explain it/),
    ).toBeTruthy();
  });

  it('says "request" for one', () => {
    render(<CacheLedgerBody report={report({ prefix_breaks: 1 })} />);
    expect(screen.getByText(/^request began differently from the last one/)).toBeTruthy();
  });
});
