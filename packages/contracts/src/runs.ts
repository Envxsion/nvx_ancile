/**
 * ------------------------------------------------------------------
 *  Title    |  The run ledger: one row per run
 *  Ref      |  ROADMAP.md RL1 · migration 0063
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every run, of every kind, has one line: what it was,
 *           |  where, which models, how long, what it cost and how it
 *           |  ended. The row holds no content (no prompt, no answer,
 *           |  no file text), only ids, counts, money and times.
 *  How      |  core.run_ledger is written by one function at each move
 *           |  of the run and settled when it ends. Cost is attribution
 *           |  of what Usage already counts (message usage and the call
 *           |  ledger), never a fourth source: the figures here add up
 *           |  to the run-attributed share of Settings > Usage.
 *  Note     |  A figure Ancile does not have is null ("not recorded"),
 *           |  never 0. A plan run carries tokens and `plan_usd` (the
 *           |  list price of what the plan covered), never `cost_usd`.
 *           |  `stopped_by` is filled by RL1b (Stop everything).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { CacheMissReason, CacheSaved } from './cache-ledger';
import { RunStatus } from './events';
import { RunTaint } from './safety';

/**
 * How the money on a row was worked out.
 * reported: the provider's own figures priced at the rates in force (or the amount it billed);
 * estimated: Ancile's estimate (a stopped answer, a Claude Code turn at API list price);
 * plan: a subscription covered it, so there is no money (see `plan_usd`);
 * local: a model on this computer or a node paid by the hour, so there is no per-token money;
 * none: nothing was spent, or nothing is known.
 */
export const COST_BASES = ['reported', 'estimated', 'plan', 'local', 'none'] as const;
export const CostBasis = z.enum(COST_BASES);
export type CostBasis = z.infer<typeof CostBasis>;

/** Run kinds the ledger carries. `compute` and `extension` are reserved for RL1c and XP6. */
export const LEDGER_KINDS = [
  'chat_turn',
  'agent',
  'research',
  'factcheck',
  'automation',
  'diagnostic',
  'flow_try',
  'claude_code',
  'compute',
  'extension',
  'engine',
] as const;
export const LedgerKind = z.enum(LEDGER_KINDS);
export type LedgerKind = z.infer<typeof LedgerKind>;

/** Which engine ran it. `acp:<id>` is an engine driven over the Agent Client Protocol (EH1a); `ext:<id>` is reserved for XP6. */
export const LedgerEngine = z.string().regex(/^(gateway|claude_code|lab|local|ext:[\w.-]+|acp:[\w.-]+)$/);

/** Who or what stopped a run (RL1b fills this; the column exists now). */
export const STOPPED_BY = ['person', 'stop_all', 'budget', 'watchdog', 'permission'] as const;
export const StoppedBy = z.enum(STOPPED_BY);
export type StoppedBy = z.infer<typeof StoppedBy>;

/** What caching did over a run's calls, from the cache ledger's rows that name the run. Null on the row: no cache row. */
export const RunLedgerCache = z.object({
  /** Null when no call reported cache figures: "not reported", never 0. */
  hit_tokens: z.number().int().nonnegative().nullable(),
  miss_tokens: z.number().int().nonnegative().nullable(),
  write_tokens: z.number().int().nonnegative().nullable(),
  cost_if_cold_usd: z.number().nonnegative(),
  /** The most common reason a call read less than it could. */
  top_miss_reason: CacheMissReason.nullable(),
  /** TX1: what the Saver kept out, summed over the calls. */
  saved: CacheSaved.nullable(),
});
export type RunLedgerCache = z.infer<typeof RunLedgerCache>;

const count = z.number().int().nonnegative();

/** RL1c: why an automation fired. `late` is a schedule that came due while the computer was off or asleep. */
export const AUTOMATION_TRIGGERS = ['schedule', 'run_now', 'late', 'event'] as const;
export const AutomationTrigger = z.enum(AUTOMATION_TRIGGERS);
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

/**
 * RL1c: how a firing ended. sent: it started an answer or did its job; busy: skipped because the last run was
 * still going; unchanged: the answer matched the last one and was taken back; skipped: it could not run (not set
 * up, a target gone); failed: it threw.
 */
export const AUTOMATION_OUTCOMES = ['sent', 'busy', 'unchanged', 'skipped', 'failed'] as const;
export const AutomationOutcome = z.enum(AUTOMATION_OUTCOMES);
export type AutomationOutcome = z.infer<typeof AutomationOutcome>;

/** The parent run of an automation firing. Holds ids and words from a fixed list, never the prompt or the answer. */
export const RunLedgerAutomation = z.object({
  automation_id: z.string(),
  trigger: AutomationTrigger,
  outcome: AutomationOutcome.nullable(),
});
export type RunLedgerAutomation = z.infer<typeof RunLedgerAutomation>;

/** RL1c: what a compute action did to a node, as an effect of a run or as a person's action. */
export const COMPUTE_ACTIONS_LEDGER = ['create', 'start', 'restart', 'stop', 'terminate'] as const;
export const ComputeEffect = z.object({
  at: z.string(),
  action: z.enum(COMPUTE_ACTIONS_LEDGER),
  by: z.enum(['agent', 'person']),
  node_id: z.string().nullable(),
  node_name: z.string().nullable(),
  /** The listed rate in US dollars an hour when the action was asked for. */
  rate_usd_hour: z.number().nonnegative().nullable(),
  /** Hours the agent said it expected to need (create, start). */
  expected_hours: z.number().nonnegative().nullable(),
  /** Node spend from the listed rate until the Controller's total is known. */
  estimated_usd: z.number().nonnegative().nullable(),
  /** The Controller's own total once known; the estimate stops counting. */
  settled_usd: z.number().nonnegative().nullable(),
  /** Why, in the words the agent or the person gave (a short line, no content from a thread). */
  reason: z.string().max(500),
  note: z.string().max(200),
});
export type ComputeEffect = z.infer<typeof ComputeEffect>;

/**
 * What a row's compute actions cost in node time: the Controller's own totals once known, else the estimate from
 * the listed rate. `null` when no action carried a figure. Pure; the Cockpit and the tests use the same sum.
 */
export function nodeSpend(effects: readonly ComputeEffect[] | undefined): {
  usd: number | null;
  basis: 'estimated' | 'reported' | null;
} {
  let usd: number | null = null;
  let settled = false;
  for (const e of effects ?? []) {
    const v = e.settled_usd ?? e.estimated_usd;
    if (v === null) continue;
    usd = (usd ?? 0) + v;
    if (e.settled_usd !== null) settled = true;
  }
  return {
    usd: usd === null ? null : Math.round(usd * 1e7) / 1e7,
    basis: usd === null ? null : settled ? 'reported' : 'estimated',
  };
}

export const RunLedgerRow = z.object({
  run_id: z.string(),
  kind: LedgerKind,
  parent_run_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  thread_id: z.string().nullable(),
  trace_id: z.string(),
  /** IB1's principal for whoever started it; null until IB1 stamps runs. */
  principal: z.string().nullable(),
  /** XP6: the extension that ran it. Null for everything built in. */
  extension_id: z.string().nullable(),
  extension_version: z.string().nullable(),
  manifest_hash: z.string().nullable(),

  /** The run's own status, as the state machine has it. The words (Working, Needs you…) are the screen's. */
  status: RunStatus,
  /** The watchdog has marked it stalled (RL7). */
  stalled: z.boolean(),
  queued_at: z.string(),
  started_at: z.string().nullable(),
  ended_at: z.string().nullable(),
  /** Time spent running, excluding time waiting for a person or a node. Null until it has run. */
  active_ms: count.nullable(),

  engine: LedgerEngine,
  /** Models that answered, in the order they were first used. */
  models: z.array(z.string()),
  rounds: count.nullable(),
  tool_calls: count.nullable(),
  approvals: count.nullable(),
  /** RL8: how many effects an interrupted run had caused. */
  effects_total: count.nullable(),

  input_tokens: count.nullable(),
  output_tokens: count.nullable(),
  cached_tokens: count.nullable(),
  cache_write_tokens: count.nullable(),
  /** Money, in US dollars. Null on a plan run and when nothing is recorded. */
  cost_usd: z.number().nonnegative().nullable(),
  /** What a subscription covered, at list price. Not money. */
  plan_usd: z.number().nonnegative().nullable(),
  cost_basis: CostBasis,
  /** When the rates used were in force; a settled row is never repriced. */
  rates_at: z.string().nullable(),
  cache: RunLedgerCache.nullable(),

  error_code: z.string().nullable(),
  stopped_by: StoppedBy.nullable(),
  /** Made from older records (before the ledger existed): a figure it lacks is "not recorded". */
  backfilled: z.boolean(),

  /** RL1c: set on the parent run of an automation firing. */
  automation: RunLedgerAutomation.nullable().optional(),
  /** RL1c: how many runs this one started (an automation's answer). Its cost above includes theirs. */
  children: count.optional(),
  /** RL1c: compute actions this run asked for, or the person's one action on a `compute` row. */
  compute: z.array(ComputeEffect).optional(),
  /** SC3b: the run read outside content (a web page, a tool server's output, mail), so what it sends asks every time. */
  taint: RunTaint.nullable().optional(),
});
export type RunLedgerRow = z.infer<typeof RunLedgerRow>;

/** Filters for GET /runs. Newest first, by `queued_at`; `cursor` is the last row's `queued_at|run_id`. */
export const RunLedgerQuery = z.object({
  notebook: z.string().optional(),
  model: z.string().optional(),
  kind: LedgerKind.optional(),
  status: RunStatus.optional(),
  /** RL1c: only the runs this run started (an automation firing's answers). */
  parent: z.string().optional(),
  /** Inclusive start, exclusive end (ISO). */
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type RunLedgerQuery = z.infer<typeof RunLedgerQuery>;

export const RunLedgerTotals = z.object({
  runs: count,
  /** Money of the rows in the filter (reported and estimated). */
  cost_usd: z.number().nonnegative(),
  /** Of that, the part that is an estimate. */
  estimated_usd: z.number().nonnegative(),
  plan_usd: z.number().nonnegative(),
  /** Rows with no recorded figure; the total is of the others. */
  unrecorded: count,
});
export type RunLedgerTotals = z.infer<typeof RunLedgerTotals>;

export const RunLedgerPage = z.object({
  rows: z.array(RunLedgerRow),
  /** Null on the last page. */
  next_cursor: z.string().nullable(),
  totals: RunLedgerTotals,
  /** Per-run rows are kept this many days (Free); older runs are daily totals (RL1c). */
  kept_days: z.number().int().positive(),
  /** True when older runs exist only as daily totals (GET /runs/days). */
  has_older: z.boolean().optional(),
});
export type RunLedgerPage = z.infer<typeof RunLedgerPage>;

/** RL1c: one day of runs that aged out of the per-run list, per kind, engine, model and notebook. No thread, no content. */
export const RunLedgerDay = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: LedgerKind,
  engine: LedgerEngine,
  /** '' when the run named no model. */
  model: z.string(),
  notebook_id: z.string().nullable(),
  runs: count,
  succeeded: count,
  failed: count,
  stopped: count,
  input_tokens: count,
  output_tokens: count,
  cached_tokens: count,
  /** Money by basis; plan is the list price a plan covered and is never shown as money. */
  reported_usd: z.number().nonnegative(),
  estimated_usd: z.number().nonnegative(),
  plan_usd: z.number().nonnegative(),
  /** Rows that had no recorded figure when they rolled up. */
  unrecorded: count,
});
export type RunLedgerDay = z.infer<typeof RunLedgerDay>;

/** GET /runs/days: daily totals, newest first. */
export const RunLedgerDaysQuery = z.object({
  notebook: z.string().optional(),
  model: z.string().optional(),
  kind: LedgerKind.optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type RunLedgerDaysQuery = z.infer<typeof RunLedgerDaysQuery>;

export const RunLedgerDays = z.object({
  days: z.array(RunLedgerDay),
  totals: RunLedgerTotals,
  kept_days: z.number().int().positive(),
});
export type RunLedgerDays = z.infer<typeof RunLedgerDays>;

/** Free keeps per-run ledger rows this long. Pro keeps them longer. TODO(phase-6): Pro seam. */
export const RUN_LEDGER_DAYS = 90;
