/**
 * ------------------------------------------------------------------
 *  Title    |  AB1 test support: runs, approvals and a fake source
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Build ledger rows and the lists of what waits for a
 *           |  person, and serve them to the board as its sources.
 * ------------------------------------------------------------------
 */

import type { Approval, LedgerKind, RunLedgerRow, RunStatus } from '@nvx/contracts';
import type { FleetRunRow, FleetSessionRow, FleetSources } from '../../src/fleet/types';

export const NOW = Date.parse('2026-11-23T10:00:00.000Z');
export const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

let n = 0;
export function row(
  over: Partial<RunLedgerRow> & { status: RunStatus },
  ext: Partial<FleetRunRow> = {},
): FleetRunRow {
  n++;
  const base: RunLedgerRow = {
    run_id: `run_${n}`,
    kind: 'agent' as LedgerKind,
    parent_run_id: null,
    notebook_id: 'nb_a',
    thread_id: `thr_${n}`,
    trace_id: `trace_${n}`,
    principal: null,
    extension_id: null,
    extension_version: null,
    manifest_hash: null,
    stalled: false,
    queued_at: ago(30),
    started_at: ago(29),
    ended_at: null,
    active_ms: 1000,
    engine: 'gateway',
    models: ['m/one'],
    rounds: 2,
    tool_calls: 3,
    approvals: 0,
    effects_total: null,
    input_tokens: 10,
    output_tokens: 10,
    cached_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: 0,
    plan_usd: null,
    cost_basis: 'reported',
    rates_at: null,
    cache: null,
    error_code: null,
    stopped_by: null,
    backfilled: false,
    ...over,
  };
  return {
    row: base,
    title: `Thread ${n}`,
    notebook_name: 'Alpha',
    notebook_gone: false,
    private: false,
    ...ext,
  };
}

export const ended = (status: RunStatus, over: Partial<RunLedgerRow> = {}, ext: Partial<FleetRunRow> = {}) =>
  row({ status, ended_at: ago(5), ...over }, ext);

export function approval(run: string, over: Partial<Approval> = {}): Approval {
  return {
    id: `apr_${run}`,
    run_id: run,
    thread_id: null,
    tool: 'fs_write',
    action: 'fs.write',
    resource: 'fs:/work/a.md',
    tier: 'gated',
    args_preview: {},
    suggestions: [],
    status: 'pending',
    created_at: ago(2),
    expires_at: null,
    ...over,
  };
}

export class FakeSources implements FleetSources {
  rows: FleetRunRow[] = [];
  approvalsList: Approval[] = [];
  questionsList: Awaited<ReturnType<FleetSources['questions']>> = [];
  mergesList: Awaited<ReturnType<FleetSources['merges']>> = [];
  sessionsList: FleetSessionRow[] = [];
  cap = 1000;
  async runs() {
    return { rows: this.rows.slice(0, this.cap), capped: this.rows.length > this.cap };
  }
  async byIds(ids: string[]) {
    return this.rows.filter((r) => ids.includes(r.row.run_id));
  }
  async approvals() {
    return this.approvalsList;
  }
  async questions() {
    return this.questionsList;
  }
  async merges() {
    return this.mergesList;
  }
  async sessions() {
    return this.sessionsList;
  }
}
