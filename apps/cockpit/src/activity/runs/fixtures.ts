/**
 * ------------------------------------------------------------------
 *  Title    |  Runs: fixtures
 *  Ref      |  RL1c · docs/testing.md (States gallery)
 *  ID       |  cockpit (stories and tests only; nothing in the app imports it)
 * ------------------------------------------------------------------
 *  Purpose  |  Ledger rows and daily totals for the gallery and the
 *           |  tests, checked against the contract's own schema so a
 *           |  fixture cannot drift from what Core sends.
 *  How      |  `ledgerRow({...})` is a finished chat turn on a key
 *           |  model; override what the case is about.
 * ------------------------------------------------------------------
 */

import { type RunLedgerDay, RunLedgerRow, type RunLedgerTotals } from '@nvx/contracts';

const BASE = {
  run_id: 'run_01J9ZQ0000000000000000',
  kind: 'chat_turn',
  parent_run_id: null,
  notebook_id: 'ntb_1',
  thread_id: 'thr_1',
  trace_id: '9c2a01d4b5e64f0c8e9d3b1a7f6e5d40',
  principal: null,
  extension_id: null,
  extension_version: null,
  manifest_hash: null,
  status: 'succeeded',
  stalled: false,
  queued_at: '2026-11-04T01:00:00.000Z',
  started_at: '2026-11-04T01:00:01.000Z',
  ended_at: '2026-11-04T01:00:09.000Z',
  active_ms: 8000,
  engine: 'gateway',
  models: ['anthropic/claude-haiku-4'],
  rounds: 1,
  tool_calls: 0,
  approvals: 0,
  effects_total: null,
  input_tokens: 1200,
  output_tokens: 300,
  cached_tokens: 0,
  cache_write_tokens: 0,
  cost_usd: 0.0123,
  plan_usd: null,
  cost_basis: 'reported',
  rates_at: '2026-11-04T01:00:09.000Z',
  cache: null,
  error_code: null,
  stopped_by: null,
  backfilled: false,
} as const;

export function ledgerRow(over: Record<string, unknown> = {}): RunLedgerRow {
  return RunLedgerRow.parse({ ...BASE, ...over });
}

/** `n` rows, newest first, spread over the last few days. */
export function manyRows(
  n: number,
  make: (i: number) => Record<string, unknown> = () => ({}),
): RunLedgerRow[] {
  const t0 = Date.parse('2026-11-04T01:00:00.000Z');
  return Array.from({ length: n }, (_, i) =>
    ledgerRow({
      run_id: `run_${String(i).padStart(6, '0')}`,
      queued_at: new Date(t0 - i * 7 * 60_000).toISOString(),
      ended_at: new Date(t0 - i * 7 * 60_000 + 9000).toISOString(),
      ...make(i),
    }),
  );
}

export const totalsOf = (rows: readonly RunLedgerRow[]): RunLedgerTotals => ({
  runs: rows.length,
  cost_usd: Math.round(rows.reduce((s, r) => s + (r.cost_usd ?? 0), 0) * 1e7) / 1e7,
  estimated_usd:
    Math.round(
      rows.filter((r) => r.cost_basis === 'estimated').reduce((s, r) => s + (r.cost_usd ?? 0), 0) * 1e7,
    ) / 1e7,
  plan_usd: Math.round(rows.reduce((s, r) => s + (r.plan_usd ?? 0), 0) * 1e7) / 1e7,
  unrecorded: rows.filter((r) => r.input_tokens === null && r.status === 'succeeded').length,
});

export const dayRow = (over: Partial<RunLedgerDay> = {}): RunLedgerDay => ({
  day: '2026-08-02',
  kind: 'chat_turn',
  engine: 'gateway',
  model: 'anthropic/claude-haiku-4',
  notebook_id: 'ntb_1',
  runs: 14,
  succeeded: 13,
  failed: 1,
  stopped: 0,
  input_tokens: 16800,
  output_tokens: 4200,
  cached_tokens: 0,
  reported_usd: 0.31,
  estimated_usd: 0,
  plan_usd: 0,
  unrecorded: 0,
  ...over,
});
