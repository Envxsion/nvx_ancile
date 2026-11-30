/**
 * ------------------------------------------------------------------
 *  Title    |  The run ledger: one row per run
 *  Ref      |  ROADMAP.md RL1 · migration 0063
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, for every run, what it was, where, which models,
 *           |  how long, what it cost and how it ended, in one row
 *           |  that holds no content. The board (AB1), the budgets
 *           |  (RL2), the run inspector (SE4) and Settings > Health >
 *           |  Activity read it.
 *  How      |  PgRunStore calls `created`, `claimed` and `moved` inside
 *           |  the transaction of the write that changes the run, each
 *           |  under a savepoint: a ledger fault is logged and never
 *           |  blocks a run. A run that stops running, or ends, is
 *           |  settled by `settleLedger`, which assembles the figures
 *           |  from what Usage already counts (the answer's usage on its
 *           |  message, core.model_calls, and the cache ledger's rows
 *           |  that name the run) with the pure `assemble`. The sweeper
 *           |  beat calls `reconcile`: a row left open for a run that
 *           |  ended or vanished is settled (a vanished run is Failed,
 *           |  never Done), a run with no row gets one (`backfilled`).
 *  Note     |  Cost is attribution, never a fourth source of spend. The
 *           |  cache ledger's cost is NOT added: its rows describe the
 *           |  same calls the message already prices. A figure with no
 *           |  source is null ("not recorded"), not 0, on a backfilled
 *           |  row. Money is `cost_usd`; what a plan covered is
 *           |  `plan_usd`, so a plan run is never shown as money.
 *           |  A settled row is never repriced.
 *           |  TODO(phase-5): IB1 stamps the principal on a run.
 *           |  `stopped_by` is filled by Stop everything (runs/stop-all.ts) through markStopped.
 * ------------------------------------------------------------------
 */

import {
  type AutomationOutcome,
  type AutomationTrigger,
  type CacheMissReason,
  type CacheSaved,
  type ComputeEffect,
  type CostBasis,
  type LedgerKind,
  RUN_LEDGER_DAYS,
  type RunLedgerCache,
  type RunLedgerDay,
  type RunLedgerDays,
  type RunLedgerDaysQuery,
  type RunLedgerPage,
  type RunLedgerQuery,
  type RunLedgerRow,
  type RunStatus,
  type RunTaint,
  type StoppedBy,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { logFor } from '../obs/logger';
import type { RunRecord } from './engine';

const log = logFor('run-ledger');

/** Statuses a run does not leave. */
const ENDED: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled']);
/** Statuses where the run is not running and nobody is working on it: the figures are worth settling now. */
const SETTLE_NOW: ReadonlySet<string> = new Set([
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
  'waiting_approval',
  'waiting_compute',
]);

/** A run that vanished: the sweeper's reason, never "done". */
export const VANISHED_CODE = 'run.vanished';
export const VANISHED_WORDS = 'Ancile stopped before this run finished';

/* ---- The facts a row is assembled from ------------------------------------- */

/** One answer's usage, as its message carries it (read tolerantly: older answers lack fields). */
export interface AnswerFact {
  createdAt: string;
  modelId: string | null;
  usage: unknown;
  claudeCode: boolean;
}

/** One row of core.model_calls that names the run. */
export interface CallFact {
  modelId: string | null;
  engine: 'gateway' | 'claude_code';
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
}

/** One row of core.cache_ledger that names the run. */
export interface CacheFact {
  hit: number | null;
  miss: number | null;
  write: number | null;
  coldUsd: number;
  reason: string | null;
  saved: CacheSaved | null;
}

export interface LedgerFacts {
  kind: string;
  answers: readonly AnswerFact[];
  calls: readonly CallFact[];
  cache: readonly CacheFact[];
  toolCalls: number;
  approvals: number;
  effectsTotal: number | null;
}

/** What the ledger row's figures are, before they are written. */
export interface LedgerFigures {
  engine: RunLedgerRow['engine'];
  models: string[];
  rounds: number | null;
  tool_calls: number | null;
  approvals: number | null;
  effects_total: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  cache_write_tokens: number | null;
  cost_usd: number | null;
  plan_usd: number | null;
  cost_basis: CostBasis;
  rates_at: string | null;
  cache: RunLedgerCache | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

interface ReadUsage {
  input: number;
  output: number;
  cached: number;
  write: number;
  cost: number;
  estimated: boolean;
  billing: string | null;
  calls: number;
  models: string[];
  hasRates: boolean;
}

function readUsage(u: unknown): ReadUsage {
  const o = isObj(u) ? u : {};
  const billing = isObj(o.billing) && typeof o.billing.kind === 'string' ? o.billing.kind : null;
  const calls = Array.isArray(o.calls) ? o.calls.filter(isObj) : [];
  return {
    input: num(o.input_tokens),
    output: num(o.output_tokens),
    cached: num(o.cached_tokens),
    write: num(o.cache_write_tokens),
    cost: num(o.cost_usd),
    estimated: o.estimated === true,
    billing,
    calls: calls.length,
    models: calls.map((c) => c.model_id).filter((m): m is string => typeof m === 'string'),
    hasRates: isObj(o.rates),
  };
}

/** The money in US dollars to a tenth of a millionth, so float sums do not leak into a row. */
const money = (n: number) => Math.round(n * 1e7) / 1e7;

/** Sum of the numbers that are present; null when none is. */
function sumOrNull(xs: readonly (number | null)[]): number | null {
  let seen = false;
  let t = 0;
  for (const x of xs)
    if (x !== null) {
      seen = true;
      t += x;
    }
  return seen ? t : null;
}

function rollCache(rows: readonly CacheFact[]): RunLedgerCache | null {
  if (!rows.length) return null;
  const reasons = new Map<string, number>();
  for (const r of rows) if (r.reason) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
  let top: string | null = null;
  let best = 0;
  for (const [reason, n] of reasons)
    if (n > best) {
      best = n;
      top = reason;
    }
  const saved: Record<string, number> = {};
  let anySaved = false;
  for (const r of rows)
    for (const [k, v] of Object.entries(r.saved ?? {}))
      if (typeof v === 'number') {
        saved[k] = (saved[k] ?? 0) + v;
        anySaved = true;
      }
  return {
    hit_tokens: sumOrNull(rows.map((r) => r.hit)),
    miss_tokens: sumOrNull(rows.map((r) => r.miss)),
    write_tokens: sumOrNull(rows.map((r) => r.write)),
    cost_if_cold_usd: money(rows.reduce((t, r) => t + r.coldUsd, 0)),
    top_miss_reason: top as CacheMissReason | null,
    saved: anySaved ? (saved as CacheSaved) : null,
  };
}

/**
 * Work out a row's figures from the facts. Pure: the same facts give the same figures.
 *
 * Money rules, per component: a plan answer adds to `plan_usd` (its list price, not money); a local or rented
 * answer adds nothing; an answer Ancile had to estimate (stopped mid-stream) or a Claude Code answer adds an
 * estimate; any other adds what the answer says it cost. Calls with no answer (model_calls) add their cost, as
 * an estimate when Claude Code made them, and as plan when the run's own answers were on a plan.
 */
export function assemble(facts: LedgerFacts, opts: { backfilled: boolean }): LedgerFigures {
  const answers = facts.answers.map((a) => ({ a, u: readUsage(a.usage) }));
  const sources = answers.length + facts.calls.length;

  let money_ = 0;
  let plan = 0;
  let estimated = false;
  let any: { money: boolean; plan: boolean; local: boolean } = { money: false, plan: false, local: false };
  let input = 0;
  let output = 0;
  let cached = 0;
  let write = 0;
  let rounds = 0;
  let ratesAt: string | null = null;
  const models: string[] = [];
  const addModel = (m: string | null | undefined) => {
    if (m && !models.includes(m)) models.push(m);
  };

  for (const { a, u } of answers) {
    input += u.input;
    output += u.output;
    cached += u.cached;
    write += u.write;
    rounds += u.calls || 1;
    if (u.models.length) for (const m of u.models) addModel(m);
    else addModel(a.modelId);
    if (u.hasRates && (ratesAt === null || a.createdAt > ratesAt)) ratesAt = a.createdAt;
    if (u.billing === 'plan') {
      plan += u.cost;
      any = { ...any, plan: true };
    } else if (u.billing === 'local' || u.billing === 'rented') {
      any = { ...any, local: true };
    } else if (u.billing === 'none') {
      // Offline test models: nothing was spent.
    } else {
      money_ += u.cost;
      any = { ...any, money: true };
      if (u.estimated || a.claudeCode) estimated = true;
    }
  }
  const onPlan = answers.some(({ u }) => u.billing === 'plan');
  for (const c of facts.calls) {
    input += c.inputTokens;
    output += c.outputTokens;
    cached += c.cachedTokens;
    rounds += 1;
    addModel(c.modelId);
    if (c.engine === 'claude_code' && onPlan) {
      plan += c.costUsd;
      any = { ...any, plan: true };
    } else {
      money_ += c.costUsd;
      any = { ...any, money: true };
      if (c.engine === 'claude_code') estimated = true;
    }
  }

  const basis: CostBasis = any.money
    ? estimated
      ? 'estimated'
      : 'reported'
    : any.plan
      ? 'plan'
      : any.local
        ? 'local'
        : 'none';

  const allLocal = answers.length > 0 && answers.every(({ u }) => u.billing === 'local');
  const engine: LedgerFigures['engine'] =
    facts.kind === 'claude_code'
      ? 'claude_code'
      : facts.kind === 'agent'
        ? 'lab'
        : allLocal && !facts.calls.length
          ? 'local'
          : 'gateway';

  // Nothing was recorded for this run: a backfilled row says so (null); a live one really spent nothing.
  const recorded = sources > 0;
  const unknown = !recorded && opts.backfilled;
  return {
    engine,
    models,
    rounds: unknown ? null : rounds,
    tool_calls: unknown ? null : facts.toolCalls,
    approvals: unknown ? null : facts.approvals,
    effects_total: facts.effectsTotal,
    input_tokens: unknown ? null : input,
    output_tokens: unknown ? null : output,
    cached_tokens: unknown ? null : cached,
    cache_write_tokens: unknown ? null : write,
    cost_usd: unknown ? null : any.plan && !any.money ? null : money(money_),
    plan_usd: any.plan ? money(plan) : null,
    cost_basis: basis,
    rates_at: ratesAt,
    cache: rollCache(facts.cache),
  };
}

/** RL1c: where a compute action is recorded (the ledger), and where a node's real total settles its estimate. */
export interface ComputeEffectSink {
  recordCompute(c: { runId: string | null; threadId: string | null; effect: ComputeEffect }): Promise<void>;
  settleNodes(nodes: readonly { node_id: string; compute_cost: number }[]): Promise<number>;
}

/* ---- The hooks the run store calls ----------------------------------------- */

/** What the store tells the ledger. `Tx` is the open transaction (Postgres) or nothing (memory). */
export interface RunLedgerHook<Tx = void> {
  /** A run was made (queued). */
  created(tx: Tx, run: RunRecord): Promise<void>;
  /** Runs were claimed (now running). */
  claimed(tx: Tx, runs: readonly RunRecord[]): Promise<void>;
  /** A run's status or marks changed; it is settled when it ended or paused. */
  moved(tx: Tx, run: RunRecord): Promise<void>;
  /** After the transaction committed: tell the bus. */
  announce(runs: readonly RunRecord[]): void;
}

type Row = Record<string, unknown>;

const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

/** Postgres rows to the contract's shape. */
export function toLedgerRow(r: Row): RunLedgerRow {
  return {
    run_id: r.run_id as string,
    kind: r.kind as LedgerKind,
    parent_run_id: (r.parent_run_id as string | null) ?? null,
    notebook_id: (r.notebook_id as string | null) ?? null,
    thread_id: (r.thread_id as string | null) ?? null,
    trace_id: r.trace_id as string,
    principal: (r.principal as string | null) ?? null,
    extension_id: (r.extension_id as string | null) ?? null,
    extension_version: (r.extension_version as string | null) ?? null,
    manifest_hash: (r.manifest_hash as string | null) ?? null,
    status: r.status as RunStatus,
    stalled: r.stalled === true,
    queued_at: iso(r.queued_at) as string,
    started_at: iso(r.started_at),
    ended_at: iso(r.ended_at),
    active_ms: n(r.active_ms),
    engine: r.engine as string,
    models: Array.isArray(r.models) ? (r.models as string[]) : [],
    rounds: n(r.rounds),
    tool_calls: n(r.tool_calls),
    approvals: n(r.approvals),
    effects_total: n(r.effects_total),
    input_tokens: n(r.input_tokens),
    output_tokens: n(r.output_tokens),
    cached_tokens: n(r.cached_tokens),
    cache_write_tokens: n(r.cache_write_tokens),
    cost_usd: n(r.cost_usd),
    plan_usd: n(r.plan_usd),
    cost_basis: r.cost_basis as CostBasis,
    rates_at: iso(r.rates_at),
    cache: (r.cache as RunLedgerCache | null) ?? null,
    error_code: (r.error_code as string | null) ?? null,
    stopped_by: (r.stopped_by as RunLedgerRow['stopped_by']) ?? null,
    backfilled: r.backfilled === true,
    ...(r.automation_id
      ? {
          automation: {
            automation_id: r.automation_id as string,
            trigger: (r.automation_trigger as AutomationTrigger | null) ?? 'schedule',
            outcome: (r.automation_outcome as AutomationOutcome | null) ?? null,
          },
        }
      : {}),
    ...(Array.isArray(r.compute_effects) && r.compute_effects.length
      ? { compute: r.compute_effects as ComputeEffect[] }
      : {}),
    // SC3b: the run read outside content, so what it sent out asked every time.
    ...(typeof r._taint_action === 'string'
      ? {
          taint: {
            sources: (Array.isArray(r._taint_sources) ? r._taint_sources : []) as RunTaint['sources'],
            first_action: r._taint_action,
            first_at: iso(r._taint_at) as string,
            carried_from: (r._taint_from as string | null) ?? null,
          },
        }
      : {}),
  };
}

/**
 * RL1c: an automation's row shows what it started. The children's money is added when the row is READ, never
 * written into the parent, so the sum of stored rows (the totals, Usage) counts each answer once.
 */
export function withChildren(row: RunLedgerRow, r: Row): RunLedgerRow {
  const kids = Number(r._children ?? 0);
  if (row.kind !== 'automation' || kids === 0) return row;
  const add = (own: number | null, kid: unknown): number | null => {
    const k = n(kid);
    return own === null && k === null ? null : (own ?? 0) + (k ?? 0);
  };
  const cost = add(row.cost_usd, r._ch_cost);
  const plan = add(row.plan_usd, r._ch_plan);
  const basis: CostBasis =
    row.cost_basis !== 'none'
      ? row.cost_basis
      : r._ch_estimated === true
        ? 'estimated'
        : (cost ?? 0) > 0
          ? 'reported'
          : (plan ?? 0) > 0
            ? 'plan'
            : 'none';
  return {
    ...row,
    children: kids,
    cost_usd: cost === null ? null : money(cost),
    plan_usd: plan === null ? null : money(plan),
    cost_basis: basis,
    input_tokens: add(row.input_tokens, r._ch_in),
    output_tokens: add(row.output_tokens, r._ch_out),
    cached_tokens: add(row.cached_tokens, r._ch_cached),
    models: [...new Set([...row.models, ...(Array.isArray(r._ch_models) ? (r._ch_models as string[]) : [])])],
  };
}

const engineOfKind = (kind: string, checkpoint?: unknown): string => {
  // EH1a: an engine over the Agent Client Protocol names itself in the run's checkpoint.
  if (kind === 'engine') {
    const id = isObj(checkpoint) && typeof checkpoint.engineId === 'string' ? checkpoint.engineId : 'unknown';
    return `acp:${id.replace(/[^\w.-]/g, '_').slice(0, 60)}`;
  }
  return kind === 'claude_code' ? 'claude_code' : kind === 'agent' ? 'lab' : 'gateway';
};

const errorCodeOf = (e: unknown): string | null =>
  isObj(e) && typeof e.code === 'string' ? e.code.slice(0, 80) : null;

/* ---- Postgres --------------------------------------------------------------- */

export interface PgRunLedgerOptions {
  /** Tell the bus a row moved (core publishes run.ledger.changed). Never throws into the store. */
  onChanged?: (c: { run: string; status: RunStatus; kind: LedgerKind }) => void;
  now?: () => number;
}

export class PgRunLedger implements RunLedgerHook<Sql> {
  /** The full check (a run with no row at all) is for start and every five minutes after; start asks for it itself. */
  private lastFull = Date.now();

  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
    private readonly opts: PgRunLedgerOptions = {},
  ) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /** Run `fn` under a savepoint: a fault rolls back to it and is logged, so the run's own write stands. */
  private async guarded(tx: Sql, what: string, fn: (q: Sql) => Promise<void>): Promise<void> {
    try {
      const t = tx as Sql & { savepoint?: <T>(f: (sp: Sql) => Promise<T>) => Promise<T> };
      if (t.savepoint) await t.savepoint((sp) => fn(sp));
      else await fn(tx);
    } catch (err) {
      log.warn({ err, what }, 'the run ledger could not be written; the run goes on');
    }
  }

  async created(tx: Sql, run: RunRecord): Promise<void> {
    await this.guarded(tx, 'created', async (q) => {
      await this.insertOpen(q, run);
    });
  }

  /** The open row for a run, made if it is missing. */
  private async insertOpen(q: Sql, run: RunRecord, backfilled = false): Promise<void> {
    await q`
      insert into core.run_ledger
        (run_id, workspace_id, kind, parent_run_id, notebook_id, thread_id, trace_id, status, queued_at, engine, backfilled)
      select ${run.id}, ${this.workspaceId}, ${run.kind}, r.parent_run_id,
        (select t.notebook_id from core.threads t where t.id = ${run.threadId}),
        ${run.threadId}, ${run.traceId}, ${run.status}, coalesce(${run.createdAt ?? null}::timestamptz, now()),
        ${engineOfKind(run.kind, run.checkpoint)}, ${backfilled}
      from (select 1) x left join core.runs r on r.id = ${run.id}
      on conflict (run_id) do nothing`;
  }

  async claimed(tx: Sql, runs: readonly RunRecord[]): Promise<void> {
    for (const run of runs) {
      await this.guarded(tx, 'claimed', async (q) => {
        await this.insertOpen(q, { ...run, status: 'running' });
        await q`
          update core.run_ledger set status = 'running', stalled = false,
            started_at = coalesce(started_at, now()), running_since = now(), updated_at = now()
          where run_id = ${run.id} and settled_at is null`;
      });
    }
  }

  async moved(tx: Sql, run: RunRecord): Promise<void> {
    await this.guarded(tx, 'moved', async (q) => {
      if (SETTLE_NOW.has(run.status)) await this.settle(q, run);
      else await this.sync(q, run);
    });
  }

  /**
   * The light path: status and the watchdog's mark, and the running clock. A checkpoint save of a run that
   * is still running changes nothing and writes nothing.
   */
  private async sync(q: Sql, run: RunRecord): Promise<void> {
    const running = run.status === 'running';
    const stalled = !!run.stalledAt;
    const update = () => q`
      update core.run_ledger set status = ${run.status}, stalled = ${stalled},
        started_at = case when ${running} then coalesce(started_at, now()) else started_at end,
        running_since = case when ${running} then coalesce(running_since, now()) else null end,
        active_ms = case when ${running} or running_since is null then active_ms
          else coalesce(active_ms, 0) + (extract(epoch from (now() - running_since)) * 1000)::bigint end,
        updated_at = now()
      where run_id = ${run.id} and settled_at is null
        and (status is distinct from ${run.status} or stalled is distinct from ${stalled}
          or (${running} and running_since is null))
      returning run_id`;
    if ((await update()).length) return;
    // No row yet (the run predates the ledger, or its row was lost): make it, then move it.
    const [have] = await q`select 1 as x from core.run_ledger where run_id = ${run.id}`;
    if (!have) {
      await this.insertOpen(q, run);
      await update();
    }
  }

  /**
   * Settle the row from what the database holds now. The row for an ended run is final: a later call
   * (the sweeper, a retry of a write) finds `settled_at` set and writes nothing.
   */
  async settle(
    q: Sql,
    run: RunRecord,
    opts: { backfilled?: boolean; error?: string | null } = {},
  ): Promise<void> {
    const ended = ENDED.has(run.status);
    let [prior] = await q<{ settled_at: Date | null; backfilled: boolean }[]>`
      select settled_at, backfilled from core.run_ledger where run_id = ${run.id}`;
    if (!prior) {
      await this.insertOpen(q, run, opts.backfilled ?? false);
      prior = { settled_at: null, backfilled: opts.backfilled ?? false };
    }
    if (prior.settled_at) return;
    const facts = await this.gather(q, run);
    const figures = assemble(facts, { backfilled: opts.backfilled ?? prior?.backfilled ?? false });
    const code = opts.error !== undefined ? opts.error : errorCodeOf(run.error);
    await q`
      update core.run_ledger set
        status = ${run.status}, stalled = false,
        ended_at = case when ${ended} then coalesce(ended_at, now()) else ended_at end,
        settled_at = case when ${ended} then now() else null end,
        running_since = null,
        active_ms = case when running_since is null then active_ms
          else coalesce(active_ms, 0) + (extract(epoch from (now() - running_since)) * 1000)::bigint end,
        engine = ${figures.engine}, models = ${q.json(figures.models as never)},
        rounds = ${figures.rounds}, tool_calls = ${figures.tool_calls}, approvals = ${figures.approvals},
        effects_total = ${figures.effects_total},
        input_tokens = ${figures.input_tokens}, output_tokens = ${figures.output_tokens},
        cached_tokens = ${figures.cached_tokens}, cache_write_tokens = ${figures.cache_write_tokens},
        cost_usd = ${figures.cost_usd}, plan_usd = ${figures.plan_usd}, cost_basis = ${figures.cost_basis},
        rates_at = ${figures.rates_at}::timestamptz,
        cache = ${figures.cache ? q.json(figures.cache as never) : null},
        error_code = ${code}, updated_at = now()
      where run_id = ${run.id}`;
  }

  /** Everything a row's figures come from, read inside the same transaction as the write. */
  private async gather(q: Sql, run: RunRecord): Promise<LedgerFacts> {
    const [answers, calls, cache, steps, approvals] = await Promise.all([
      q<{ created_at: Date; model_id: string | null; usage: unknown; provenance: unknown; cc: boolean }[]>`
        select m.created_at, m.model_id, m.usage, m.provenance,
          (m.provenance ? 'claude_code' or ${run.kind === 'claude_code'} or coalesce(m.model_id like 'claude-code%', false)) as cc
        from core.messages m where m.run_id = ${run.id} and m.usage is not null order by m.created_at, m.id`,
      q<Row[]>`
        select model_id, engine, input_tokens, output_tokens, cached_tokens, cost_usd
        from core.model_calls where run_id = ${run.id} order by id`,
      q<Row[]>`
        select hit_tokens, miss_tokens, write_tokens, cost_if_cold_usd, reason, saved
        from core.cache_ledger where run_id = ${run.id} order by id`,
      q<{ n: number }[]>`
        select count(*)::int as n from core.run_steps where run_id = ${run.id} and kind = 'tool_call'`,
      q<{ n: number }[]>`select count(*)::int as n from core.approvals where run_id = ${run.id}`,
    ]);
    return {
      kind: run.kind,
      answers: answers.map((a) => ({
        createdAt: a.created_at.toISOString(),
        modelId: a.model_id,
        usage: a.usage,
        claudeCode: a.cc === true,
      })),
      calls: calls.map((c) => ({
        modelId: (c.model_id as string | null) ?? null,
        engine: c.engine === 'claude_code' ? 'claude_code' : 'gateway',
        inputTokens: Number(c.input_tokens),
        outputTokens: Number(c.output_tokens),
        cachedTokens: Number(c.cached_tokens),
        costUsd: Number(c.cost_usd),
      })),
      cache: cache.map((c) => ({
        hit: n(c.hit_tokens),
        miss: n(c.miss_tokens),
        write: n(c.write_tokens),
        coldUsd: Number(c.cost_if_cold_usd),
        reason: (c.reason as string | null) ?? null,
        saved: (c.saved as CacheSaved | null) ?? null,
      })),
      toolCalls: steps[0]?.n ?? 0,
      approvals: approvals[0]?.n ?? 0,
      effectsTotal: run.interruption?.effects_total ?? null,
    };
  }

  /** Tell the bus a ledger-only row (a firing, a compute action) moved. */
  private changed(run: string, kind: LedgerKind, status: RunStatus): void {
    try {
      this.opts.onChanged?.({ run, status, kind });
    } catch {
      // A listener's fault is not the run's.
    }
  }

  announce(runs: readonly RunRecord[]): void {
    for (const r of runs) {
      try {
        this.opts.onChanged?.({ run: r.id, status: r.status, kind: r.kind as LedgerKind });
      } catch {
        // A listener's fault is not the run's.
      }
    }
  }

  /**
   * The sweeper's beat. Cheap check always: rows still open whose run has ended, moved on, or vanished.
   * The full check (a run with no row at all) at most every five minutes, and once at start (`backfill`).
   * Returns how many rows it wrote.
   */
  async reconcile(opts: { full?: boolean; limit?: number } = {}): Promise<number> {
    const limit = opts.limit ?? 100;
    let written = 0;
    const open = await this.sql<{ run_id: string; l_status: string; r: Row | null }[]>`
      select l.run_id, l.status as l_status, to_jsonb(r) as r
      from core.run_ledger l left join core.runs r on r.id = l.run_id
      where l.settled_at is null and l.kind not in ('automation', 'compute')
        and (r.id is null or r.status in ('succeeded','failed','cancelled') or r.status <> l.status)
      limit ${limit}`;
    for (const o of open) {
      const changed = await this.sql
        .begin(async (t) => {
          const tx = t as unknown as Sql;
          if (!o.r) {
            await this.settleVanished(tx, o.run_id);
            return { id: o.run_id, status: 'failed' as RunStatus, kind: await this.kindOf(tx, o.run_id) };
          }
          const run = runFromJson(o.r);
          if (SETTLE_NOW.has(run.status)) await this.settle(tx, run);
          else await this.sync(tx, run);
          return { id: run.id, status: run.status, kind: run.kind as LedgerKind };
        })
        .catch((err) => {
          log.warn({ err, run_id: o.run_id }, 'could not settle a run ledger row');
          return null;
        });
      if (changed) {
        written++;
        this.opts.onChanged?.({ run: changed.id, status: changed.status, kind: changed.kind });
      }
    }
    written += await this.settleStaleFirings().catch(() => 0);
    const t = this.now();
    if (opts.full || t - this.lastFull > 5 * 60_000) {
      this.lastFull = t;
      written += await this.backfill(limit);
    }
    return written;
  }

  private async kindOf(q: Sql, runId: string): Promise<LedgerKind> {
    const [r] = await q<{ kind: LedgerKind }[]>`select kind from core.run_ledger where run_id = ${runId}`;
    return r?.kind ?? 'chat_turn';
  }

  /** The run's row is gone: the ledger row settles as Failed, with the words that say why. */
  private async settleVanished(q: Sql, runId: string): Promise<void> {
    await q`
      update core.run_ledger set status = 'failed', stalled = false, ended_at = coalesce(ended_at, now()),
        settled_at = now(), running_since = null, error_code = ${VANISHED_CODE}, updated_at = now()
      where run_id = ${runId} and settled_at is null`;
  }

  /**
   * Runs with no ledger row (they predate the ledger, or a write was lost): one row each, marked
   * `backfilled`, settled if the run ended. Batches of `limit`; returns rows written.
   */
  async backfill(limit = 200): Promise<number> {
    let total = 0;
    for (;;) {
      const missing = await this.sql<Row[]>`
        select to_jsonb(r) as r from core.runs r
        where not exists (select 1 from core.run_ledger l where l.run_id = r.id)
          -- A run a thread purge kept for its approval (thread, message and checkpoint cleared) is not
          -- brought back: its thread's ledger rows were deleted on purpose.
          and not (r.thread_id is null and r.checkpoint is null)
        order by r.created_at limit ${limit}`;
      if (!missing.length) return total;
      let batch = 0;
      for (const m of missing) {
        const run = runFromJson(m.r as Row);
        const done = await this.sql
          .begin(async (t) => {
            const tx = t as unknown as Sql;
            await this.insertOpen(tx, run, true);
            await tx`update core.run_ledger set backfilled = true where run_id = ${run.id}`;
            if (SETTLE_NOW.has(run.status)) await this.settle(tx, run, { backfilled: true });
            else if (run.status === 'running')
              await tx`update core.run_ledger set status = 'running', started_at = coalesce(started_at, ${run.updatedAt ?? null}::timestamptz) where run_id = ${run.id}`;
            return true;
          })
          .catch((err) => {
            log.warn({ err, run_id: run.id }, 'could not backfill a run ledger row');
            return false;
          });
        if (done) batch++;
      }
      total += batch;
      // A batch that wrote nothing would repeat for ever.
      if (batch === 0 || missing.length < limit) return total;
    }
  }

  /* ---- reading ------------------------------------------------------------- */

  /** Newest first. A notebook in Recently deleted is hidden, and its rows come back when it is restored. */
  /**
   * RL1b: who stopped these runs. Only a run that has not already succeeded or failed on its own, and only
   * where nothing has been recorded yet, so the first reason stands. A fault is logged and never blocks a stop.
   */
  async markStopped(runIds: readonly string[], by: StoppedBy): Promise<void> {
    if (!runIds.length) return;
    try {
      await this.sql`
        update core.run_ledger set stopped_by = ${by}, updated_at = now()
        where run_id in ${this.sql(runIds as string[])} and stopped_by is null
          and status not in ('succeeded', 'failed')`;
    } catch (err) {
      log.warn({ err }, 'the run ledger could not record who stopped a run');
    }
  }

  /** The columns of a row, and (for an automation) what its children cost, read together. */
  private selectRows() {
    return this.sql`
      l.*, ch.n as _children, ch.cost as _ch_cost, ch.plan as _ch_plan, ch.est as _ch_estimated,
      ch.in_t as _ch_in, ch.out_t as _ch_out, ch.cached as _ch_cached, ch.models as _ch_models,
      tt.sources as _taint_sources, tt.first_action as _taint_action, tt.first_at as _taint_at,
      tt.carried_from as _taint_from
      from core.run_ledger l
      left join core.notebooks n on n.id = l.notebook_id
      left join core.run_taint tt on tt.kind = 'run' and tt.ref_id = l.run_id
      left join lateral (
        select count(*)::int as n, sum(c.cost_usd) as cost, sum(c.plan_usd) as plan,
          coalesce(bool_or(c.cost_basis = 'estimated'), false) as est,
          sum(c.input_tokens) as in_t, sum(c.output_tokens) as out_t, sum(c.cached_tokens) as cached,
          (select coalesce(jsonb_agg(distinct m), '[]'::jsonb)
             from core.run_ledger c2, jsonb_array_elements_text(c2.models) m where c2.parent_run_id = l.run_id) as models
        from core.run_ledger c where l.kind = 'automation' and c.parent_run_id = l.run_id
      ) ch on true`;
  }

  async list(q: RunLedgerQuery): Promise<RunLedgerPage> {
    const [cAt, cId] = q.cursor ? q.cursor.split('|') : [undefined, undefined];
    const where = this.sql`
      l.workspace_id = ${this.workspaceId}
      and (n.id is null or n.deleted_at is null)
      and (${q.notebook ?? null}::text is null or l.notebook_id = ${q.notebook ?? null})
      and (${q.kind ?? null}::text is null or l.kind = ${q.kind ?? null})
      and (${q.status ?? null}::text is null or l.status = ${q.status ?? null})
      and (${q.parent ?? null}::text is null or l.parent_run_id = ${q.parent ?? null})
      and (${q.model ?? null}::text is null or l.models ? ${q.model ?? ''})
      and (${q.from ?? null}::timestamptz is null or l.queued_at >= ${q.from ?? null}::timestamptz)
      and (${q.to ?? null}::timestamptz is null or l.queued_at < ${q.to ?? null}::timestamptz)`;
    const rows = await this.sql<Row[]>`
      select ${this.selectRows()}
      where ${where}
        and (${cAt ?? null}::timestamptz is null
          or (date_trunc('milliseconds', l.queued_at), l.run_id) < (${cAt ?? null}::timestamptz, ${cId ?? ''}))
      order by date_trunc('milliseconds', l.queued_at) desc, l.run_id desc limit ${q.limit + 1}`;
    const page = rows.slice(0, q.limit).map((r) => withChildren(toLedgerRow(r), r));
    const last = page.at(-1);
    // Totals sum the stored rows, so a parent (which stores no cost of its own) never adds its child's twice.
    const [t] = await this.sql<Row[]>`
      select count(*)::int as runs,
        coalesce(sum(l.cost_usd), 0)::float8 as cost_usd,
        coalesce(sum(l.cost_usd) filter (where l.cost_basis = 'estimated'), 0)::float8 as estimated_usd,
        coalesce(sum(l.plan_usd), 0)::float8 as plan_usd,
        count(*) filter (where l.input_tokens is null and l.status in ('succeeded','failed','cancelled')
          and l.kind not in ('automation', 'compute'))::int as unrecorded
      from core.run_ledger l left join core.notebooks n on n.id = l.notebook_id where ${where}`;
    const [older] = await this.sql<{ has: boolean }[]>`
      select exists (select 1 from core.run_ledger_days d where d.workspace_id = ${this.workspaceId}) as has`;
    return {
      rows: page,
      next_cursor: rows.length > q.limit && last ? `${last.queued_at}|${last.run_id}` : null,
      totals: {
        runs: Number(t?.runs ?? 0),
        cost_usd: money(Number(t?.cost_usd ?? 0)),
        estimated_usd: money(Number(t?.estimated_usd ?? 0)),
        plan_usd: money(Number(t?.plan_usd ?? 0)),
        unrecorded: Number(t?.unrecorded ?? 0),
      },
      kept_days: RUN_LEDGER_DAYS,
      has_older: older?.has === true,
    };
  }

  async get(runId: string): Promise<RunLedgerRow | null> {
    const [r] = await this.sql<Row[]>`
      select ${this.selectRows()}
      where l.workspace_id = ${this.workspaceId} and l.run_id = ${runId} and (n.id is null or n.deleted_at is null)`;
    return r ? withChildren(toLedgerRow(r), r) : null;
  }

  /* ---- RL1c: automation firings ---------------------------------------------- */

  /**
   * An automation fires: its parent run opens now (a firing that starts nothing still has a row). The parent has
   * no core.runs row; it is settled by `endFiring`, or by the sweeper when Core stopped in the middle of it.
   */
  async beginFiring(f: { automationId: string; trigger: AutomationTrigger }): Promise<string | null> {
    const id = `run_${ulid()}`;
    try {
      await this.sql`
        insert into core.run_ledger
          (run_id, workspace_id, kind, trace_id, status, queued_at, started_at, engine, automation_id, automation_trigger)
        values (${id}, ${this.workspaceId}, 'automation', ${'0'.repeat(32)}, 'running', now(), now(), 'gateway',
          ${f.automationId}, ${f.trigger})`;
      this.changed(id, 'automation', 'running');
      return id;
    } catch (err) {
      log.warn({ err }, 'the run ledger could not open a run for an automation; the automation goes on');
      return null;
    }
  }

  /** The firing ended. `failed` only when the automation itself threw; a skipped or unchanged firing succeeded. */
  async endFiring(runId: string, outcome: AutomationOutcome, errorCode: string | null = null): Promise<void> {
    const status = outcome === 'failed' ? 'failed' : 'succeeded';
    try {
      await this.sql`
        update core.run_ledger set status = ${status}, automation_outcome = ${outcome}, error_code = ${errorCode},
          ended_at = now(), settled_at = now(), running_since = null,
          active_ms = (extract(epoch from (now() - started_at)) * 1000)::bigint, updated_at = now()
        where run_id = ${runId} and kind = 'automation' and settled_at is null`;
      this.changed(runId, 'automation', status);
    } catch (err) {
      log.warn({ err }, 'the run ledger could not close an automation run');
    }
  }

  /** The chat turn an automation started is the parent's child: its cost rolls up when the row is read. */
  async link(childRunId: string, parentRunId: string): Promise<void> {
    try {
      await this.sql.begin(async (t) => {
        const tx = t as unknown as Sql;
        await tx`update core.runs set parent_run_id = ${parentRunId} where id = ${childRunId}`;
        await tx`update core.run_ledger set parent_run_id = ${parentRunId}, updated_at = now() where run_id = ${childRunId}`;
        // The firing belongs where its answer went.
        await tx`
          update core.run_ledger p set notebook_id = c.notebook_id, updated_at = now()
          from core.run_ledger c where p.run_id = ${parentRunId} and c.run_id = ${childRunId}
            and p.notebook_id is null and c.notebook_id is not null`;
      });
    } catch (err) {
      log.warn({ err }, 'the run ledger could not link an automation run to its answer');
    }
  }

  /** A firing left open for longer than any firing can last (Core stopped in the middle of it) settles as Failed. */
  private async settleStaleFirings(): Promise<number> {
    const r = await this.sql`
      update core.run_ledger set status = 'failed', automation_outcome = 'failed', error_code = ${VANISHED_CODE},
        ended_at = coalesce(ended_at, now()), settled_at = now(), running_since = null, updated_at = now()
      where kind = 'automation' and settled_at is null and queued_at < now() - interval '30 minutes'`;
    return r.count;
  }

  /* ---- RL1c: compute -------------------------------------------------------- */

  /**
   * A compute action. Asked for by a tool: an effect on that tool's run (its row exists while it runs). Otherwise
   * (a person's action from the Compute screen, or a run with no row) a small settled row of kind `compute`.
   * A fault is logged and never stops the action.
   */
  async recordCompute(c: {
    runId: string | null;
    threadId: string | null;
    effect: ComputeEffect;
  }): Promise<void> {
    try {
      if (c.runId) {
        const upd = await this.sql`
          update core.run_ledger set compute_effects = coalesce(compute_effects, '[]'::jsonb) || ${this.sql.json([c.effect] as never)},
            updated_at = now()
          where run_id = ${c.runId} and workspace_id = ${this.workspaceId}`;
        if (upd.count) return;
      }
      const id = `cmp_${ulid()}`;
      await this.sql`
        insert into core.run_ledger
          (run_id, workspace_id, kind, notebook_id, thread_id, trace_id, status, queued_at, started_at, ended_at, settled_at,
           engine, cost_basis, compute_effects)
        select ${id}, ${this.workspaceId}, 'compute', (select t.notebook_id from core.threads t where t.id = ${c.threadId}),
          ${c.threadId}, ${'0'.repeat(32)}, 'succeeded', ${c.effect.at}::timestamptz, ${c.effect.at}::timestamptz,
          ${c.effect.at}::timestamptz, ${c.effect.at}::timestamptz, 'local', 'none', ${this.sql.json([c.effect] as never)}`;
      this.changed(id, 'compute', 'succeeded');
    } catch (err) {
      log.warn({ err }, 'the run ledger could not record a compute action');
    }
  }

  /**
   * The Controller's total for a node that is no longer running is known: settle the estimate. Only when one
   * row touched the node (the total cannot be split between two runs without guessing); then its first
   * create or start effect carries the total and the others carry 0, so the row adds up once.
   */
  async settleNodes(nodes: readonly { node_id: string; compute_cost: number }[]): Promise<number> {
    let changed = 0;
    for (const nd of nodes) {
      try {
        const rows = await this.sql<{ run_id: string; compute_effects: ComputeEffect[] }[]>`
          select run_id, compute_effects from core.run_ledger
          where workspace_id = ${this.workspaceId} and compute_effects @> ${this.sql.json([{ node_id: nd.node_id }] as never)}`;
        if (rows.length !== 1 || !rows[0]) continue;
        const row = rows[0];
        const mine = row.compute_effects.filter((e) => e.node_id === nd.node_id && e.estimated_usd !== null);
        if (!mine.length || mine.every((e) => e.settled_usd !== null)) continue;
        const first = mine[0];
        const next = row.compute_effects.map((e) =>
          e.node_id === nd.node_id && e.estimated_usd !== null
            ? { ...e, settled_usd: e === first ? money(nd.compute_cost) : 0 }
            : e,
        );
        await this
          .sql`update core.run_ledger set compute_effects = ${this.sql.json(next as never)}, updated_at = now() where run_id = ${row.run_id}`;
        changed++;
      } catch (err) {
        log.warn({ err }, 'the run ledger could not settle a node total');
      }
    }
    return changed;
  }

  /* ---- RL1c: the daily roll-up ------------------------------------------------ */

  /**
   * Per-run rows older than `keepDays` roll into one row per day, kind, engine, model (the first that answered)
   * and notebook, and are removed. One statement, so a row is counted once whatever fails; a second pass the same
   * day finds nothing older to move and changes nothing. Only settled rows move: a run waiting for you stays.
   * Days are UTC. Returns how many runs moved.
   * TODO(phase-6): Pro seam.
   */
  async rollUp(opts: { keepDays?: number; now?: Date } = {}): Promise<number> {
    const keep = opts.keepDays ?? RUN_LEDGER_DAYS;
    const cutoff = new Date((opts.now ?? new Date(this.now())).getTime() - keep * 86_400_000);
    const moved = await this.sql<{ n: number }[]>`
      with old as (
        delete from core.run_ledger l
        where l.workspace_id = ${this.workspaceId} and l.settled_at is not null and l.queued_at < ${cutoff}
        returning l.queued_at, l.kind, l.engine, l.models, l.notebook_id, l.status, l.input_tokens, l.output_tokens,
          l.cached_tokens, l.cost_usd, l.plan_usd, l.cost_basis
      ), agg as (
        select (queued_at at time zone 'UTC')::date as day, kind, engine, coalesce(models->>0, '') as model,
          coalesce(notebook_id, '') as notebook_id,
          count(*)::int as runs,
          (count(*) filter (where status = 'succeeded'))::int as succeeded,
          (count(*) filter (where status = 'failed'))::int as failed,
          (count(*) filter (where status = 'cancelled'))::int as stopped,
          coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens,
          coalesce(sum(cached_tokens), 0) as cached_tokens,
          coalesce(sum(cost_usd) filter (where cost_basis = 'reported'), 0) as reported_usd,
          coalesce(sum(cost_usd) filter (where cost_basis = 'estimated'), 0) as estimated_usd,
          coalesce(sum(plan_usd), 0) as plan_usd,
          (count(*) filter (where input_tokens is null and kind not in ('automation', 'compute')))::int as unrecorded
        from old group by 1, 2, 3, 4, 5
      ), put as (
        insert into core.run_ledger_days
          (workspace_id, day, kind, engine, model, notebook_id, runs, succeeded, failed, stopped, input_tokens, output_tokens,
           cached_tokens, reported_usd, estimated_usd, plan_usd, unrecorded)
        select ${this.workspaceId}, day, kind, engine, model, notebook_id, runs, succeeded, failed, stopped, input_tokens,
          output_tokens, cached_tokens, reported_usd, estimated_usd, plan_usd, unrecorded from agg
        on conflict (workspace_id, day, kind, engine, model, notebook_id) do update set
          runs = core.run_ledger_days.runs + excluded.runs,
          succeeded = core.run_ledger_days.succeeded + excluded.succeeded,
          failed = core.run_ledger_days.failed + excluded.failed,
          stopped = core.run_ledger_days.stopped + excluded.stopped,
          input_tokens = core.run_ledger_days.input_tokens + excluded.input_tokens,
          output_tokens = core.run_ledger_days.output_tokens + excluded.output_tokens,
          cached_tokens = core.run_ledger_days.cached_tokens + excluded.cached_tokens,
          reported_usd = core.run_ledger_days.reported_usd + excluded.reported_usd,
          estimated_usd = core.run_ledger_days.estimated_usd + excluded.estimated_usd,
          plan_usd = core.run_ledger_days.plan_usd + excluded.plan_usd,
          unrecorded = core.run_ledger_days.unrecorded + excluded.unrecorded,
          updated_at = now()
        returning 1
      )
      select (select count(*) from old)::int as n, (select count(*) from put) as p`;
    return Number(moved[0]?.n ?? 0);
  }

  /** Daily totals, newest first. A notebook in Recently deleted is hidden; its days come back with it. */
  async days(q: RunLedgerDaysQuery): Promise<RunLedgerDays> {
    const where = this.sql`
      d.workspace_id = ${this.workspaceId}
      and (d.notebook_id = '' or n.id is null or n.deleted_at is null)
      and (${q.notebook ?? null}::text is null or d.notebook_id = ${q.notebook ?? null})
      and (${q.kind ?? null}::text is null or d.kind = ${q.kind ?? null})
      and (${q.model ?? null}::text is null or d.model = ${q.model ?? null})
      and (${q.from ?? null}::date is null or d.day >= ${q.from ?? null}::date)
      and (${q.to ?? null}::date is null or d.day <= ${q.to ?? null}::date)`;
    const rows = await this.sql<Row[]>`
      select to_char(d.day, 'YYYY-MM-DD') as day, d.kind, d.engine, d.model, d.notebook_id, d.runs, d.succeeded, d.failed,
        d.stopped, d.input_tokens, d.output_tokens, d.cached_tokens, d.reported_usd, d.estimated_usd, d.plan_usd, d.unrecorded
      from core.run_ledger_days d left join core.notebooks n on n.id = nullif(d.notebook_id, '')
      where ${where} order by d.day desc, d.kind, d.model, d.notebook_id limit ${q.limit}`;
    const [t] = await this.sql<Row[]>`
      select coalesce(sum(d.runs), 0)::int as runs,
        coalesce(sum(d.reported_usd + d.estimated_usd), 0)::float8 as cost_usd,
        coalesce(sum(d.estimated_usd), 0)::float8 as estimated_usd,
        coalesce(sum(d.plan_usd), 0)::float8 as plan_usd, coalesce(sum(d.unrecorded), 0)::int as unrecorded
      from core.run_ledger_days d left join core.notebooks n on n.id = nullif(d.notebook_id, '') where ${where}`;
    const days: RunLedgerDay[] = rows.map((r) => ({
      day: r.day as string,
      kind: r.kind as LedgerKind,
      engine: r.engine as string,
      model: r.model as string,
      notebook_id: (r.notebook_id as string) || null,
      runs: Number(r.runs),
      succeeded: Number(r.succeeded),
      failed: Number(r.failed),
      stopped: Number(r.stopped),
      input_tokens: Number(r.input_tokens),
      output_tokens: Number(r.output_tokens),
      cached_tokens: Number(r.cached_tokens),
      reported_usd: money(Number(r.reported_usd)),
      estimated_usd: money(Number(r.estimated_usd)),
      plan_usd: money(Number(r.plan_usd)),
      unrecorded: Number(r.unrecorded),
    }));
    return {
      days,
      totals: {
        runs: Number(t?.runs ?? 0),
        cost_usd: money(Number(t?.cost_usd ?? 0)),
        estimated_usd: money(Number(t?.estimated_usd ?? 0)),
        plan_usd: money(Number(t?.plan_usd ?? 0)),
        unrecorded: Number(t?.unrecorded ?? 0),
      },
      kept_days: RUN_LEDGER_DAYS,
    };
  }
}

/** A `to_jsonb(core.runs)` row to the run record the ledger needs. */
function runFromJson(r: Row): RunRecord {
  return {
    id: r.id as string,
    kind: r.kind as RunRecord['kind'],
    status: r.status as RunStatus,
    attempt: Number(r.attempt ?? 0),
    stepCursor: Number(r.step_cursor ?? 0),
    checkpoint: null,
    traceId: r.trace_id as string,
    threadId: (r.thread_id as string | null) ?? null,
    messageId: (r.message_id as string | null) ?? null,
    error: r.error ?? null,
    interruption: (r.interruption as RunRecord['interruption']) ?? null,
    stalledAt: (r.stalled_at as string | null) ?? null,
    createdAt: (r.created_at as string | undefined) ?? undefined,
    updatedAt: (r.updated_at as string | undefined) ?? undefined,
  };
}

/* ---- Memory (tests, and the offline harness) -------------------------------- */

/** A ledger with no database: it records the moves it is told about, settling with whatever facts it is given. */
export class MemoryRunLedger implements RunLedgerHook<void> {
  readonly rows = new Map<
    string,
    { run: RunRecord; settled: boolean; moves: string[]; figures: LedgerFigures | null }
  >();
  readonly announced: { run: string; status: string }[] = [];
  /** Facts for a run, when a test has any. */
  facts: (run: RunRecord) => LedgerFacts = (run) => ({
    kind: run.kind,
    answers: [],
    calls: [],
    cache: [],
    toolCalls: 0,
    approvals: 0,
    effectsTotal: run.interruption?.effects_total ?? null,
  });

  async created(_: void, run: RunRecord): Promise<void> {
    this.rows.set(run.id, { run: { ...run }, settled: false, moves: [run.status], figures: null });
  }

  async claimed(_: void, runs: readonly RunRecord[]): Promise<void> {
    for (const run of runs) this.touch({ ...run, status: 'running' });
  }

  async moved(_: void, run: RunRecord): Promise<void> {
    const row = this.touch(run);
    if (SETTLE_NOW.has(run.status) && !row.settled) {
      row.figures = assemble(this.facts(run), { backfilled: false });
      row.settled = ENDED.has(run.status);
    }
  }

  private touch(run: RunRecord) {
    const row = this.rows.get(run.id) ?? { run, settled: false, moves: [], figures: null };
    if (!row.settled) {
      row.run = { ...run };
      row.moves.push(run.status);
    }
    this.rows.set(run.id, row);
    return row;
  }

  readonly stoppedBy = new Map<string, StoppedBy>();

  /** RL1c: compute actions recorded (tests read them back). */
  readonly compute: { runId: string | null; threadId: string | null; effect: ComputeEffect }[] = [];
  readonly settled: { node_id: string; compute_cost: number }[] = [];

  async recordCompute(c: {
    runId: string | null;
    threadId: string | null;
    effect: ComputeEffect;
  }): Promise<void> {
    this.compute.push(c);
  }

  async settleNodes(nodes: readonly { node_id: string; compute_cost: number }[]): Promise<number> {
    this.settled.push(...nodes);
    return nodes.length;
  }

  async markStopped(runIds: readonly string[], by: StoppedBy): Promise<void> {
    for (const id of runIds) {
      const row = this.rows.get(id);
      if (!row || this.stoppedBy.has(id) || ['succeeded', 'failed'].includes(row.run.status)) continue;
      this.stoppedBy.set(id, by);
    }
  }

  announce(runs: readonly RunRecord[]): void {
    for (const r of runs) this.announced.push({ run: r.id, status: r.status });
  }
}
