import { describe, expect, it } from 'vitest';
import { RunLedgerPage, RunLedgerQuery, RunLedgerRow } from '../src/runs';

const row = {
  run_id: 'run_1',
  kind: 'chat_turn',
  parent_run_id: null,
  notebook_id: null,
  thread_id: null,
  trace_id: 't',
  principal: null,
  extension_id: null,
  extension_version: null,
  manifest_hash: null,
  status: 'succeeded',
  stalled: false,
  queued_at: '2026-11-02T01:00:00.000Z',
  started_at: null,
  ended_at: null,
  active_ms: null,
  engine: 'gateway',
  models: [],
  rounds: null,
  tool_calls: null,
  approvals: null,
  effects_total: null,
  input_tokens: null,
  output_tokens: null,
  cached_tokens: null,
  cache_write_tokens: null,
  cost_usd: null,
  plan_usd: null,
  cost_basis: 'none',
  rates_at: null,
  cache: null,
  error_code: null,
  stopped_by: null,
  backfilled: true,
};

describe('the run ledger contract', () => {
  it('lets every figure be "not recorded" (null), never forcing a 0', () => {
    expect(RunLedgerRow.parse(row)).toEqual(row);
  });

  it('refuses a cost basis or an engine it does not know', () => {
    expect(RunLedgerRow.safeParse({ ...row, cost_basis: 'guess' }).success).toBe(false);
    expect(RunLedgerRow.safeParse({ ...row, engine: 'somewhere' }).success).toBe(false);
    expect(RunLedgerRow.safeParse({ ...row, engine: 'ext:my.tool' }).success).toBe(true);
  });

  it('bounds the query', () => {
    expect(RunLedgerQuery.parse({}).limit).toBe(50);
    expect(RunLedgerQuery.safeParse({ limit: '500' }).success).toBe(false);
    expect(RunLedgerQuery.safeParse({ status: 'done' }).success).toBe(false);
    expect(RunLedgerQuery.parse({ limit: '10', kind: 'agent' })).toMatchObject({ limit: 10, kind: 'agent' });
  });

  it('wraps rows with totals over the filter and the days kept', () => {
    const page = RunLedgerPage.parse({
      rows: [row],
      next_cursor: null,
      totals: { runs: 1, cost_usd: 0, estimated_usd: 0, plan_usd: 0, unrecorded: 1 },
      kept_days: 90,
    });
    expect(page.rows).toHaveLength(1);
  });
});
