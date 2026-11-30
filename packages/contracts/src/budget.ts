/**
 * ------------------------------------------------------------------
 *  Title    |  Spend caps and free-allowance margins
 *  Ref      |  roadmap BG1 · fabric.ts, decisions.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What you say about money before a call is made: the
 *           |  most a provider, a route or a model may cost in a day or
 *           |  a month, what happens at that cap (switch to the next
 *           |  route, ask first, or stop), and how close to the edge of
 *           |  a free allowance Ancile moves on. Plus the view Settings
 *           |  and the status bar read.
 *  How      |  Schemas for GET and PUT /budget, and POST /budget/allow
 *           |  (one answer to an ask). A cap names a scope: a provider
 *           |  is every model of that provider, a route is a payment
 *           |  source (fabric/sources.ts), a model is one model id.
 *  Note     |  Per-notebook caps and the live price ranking are Pro
 *           |  (TODO(phase-6): Pro seam.) A cap never opens an account or
 *           |  adds a route; it only decides among what is connected.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';

export const CAP_SCOPES = ['provider', 'route', 'model'] as const;
export const CapScope = z.enum(CAP_SCOPES);
export type CapScope = z.infer<typeof CapScope>;

export const CAP_PERIODS = ['day', 'month'] as const;
export const CapPeriod = z.enum(CAP_PERIODS);
export type CapPeriod = z.infer<typeof CapPeriod>;

/** What happens when a call would go past the cap. */
export const CAP_ACTIONS = ['switch', 'ask', 'stop'] as const;
export const CapAction = z.enum(CAP_ACTIONS);
export type CapAction = z.infer<typeof CapAction>;

export const SpendCap = z.object({
  /** Stable id, so an answer to an ask names the cap it was about. */
  id: z.string().min(1).max(60),
  scope: CapScope,
  /** The provider id, the payment source id or the model id. */
  key: z.string().min(1).max(120),
  per: CapPeriod,
  usd: z.number().positive().max(100_000),
  at_cap: CapAction.default('switch'),
});
export type SpendCap = z.infer<typeof SpendCap>;

export const MAX_CAPS = 40;

export const BudgetSettings = z.object({
  caps: z.array(SpendCap).max(MAX_CAPS).default([]),
  /**
   * Free allowance id to the most Ancile counts before it moves on (the margin is the limit less this).
   * Absent: the provider's default (Workers AI: 9,950 of 10,000 neurons).
   */
  margins: z.record(z.string(), z.number().nonnegative()).default({}),
});
export type BudgetSettings = z.infer<typeof BudgetSettings>;

export const PutBudgetRequest = BudgetSettings.partial().strict();
export type PutBudgetRequest = z.infer<typeof PutBudgetRequest>;

/** A cap's reading: under it, near it (90% or more), or at it. */
export const CAP_NEAR_AT = 0.9;
export const CapState = z.enum(['under', 'near', 'at']);
export type CapState = z.infer<typeof CapState>;

export const CapMeter = z.object({
  cap: SpendCap,
  used_usd: z.number().nonnegative(),
  share: z.number().nonnegative(),
  state: CapState,
  /** When the period ends and the count starts again. */
  resets_at: z.string(),
  /** In words: "$3.10 of $5.00 today". Ancile's own count: use of the same key elsewhere is not seen. */
  words: z.string(),
  /** A grant is in force: calls past the cap are allowed until it ends. */
  allowed_until: z.string().nullable(),
});
export type CapMeter = z.infer<typeof CapMeter>;

export const AllowanceState = z.enum(['under', 'near', 'at_margin', 'used_up']);
export type AllowanceState = z.infer<typeof AllowanceState>;

export const AllowanceView = z.object({
  id: z.string(),
  label: z.string(),
  unit: z.string(),
  used: z.number().nonnegative(),
  limit: z.number().positive(),
  /** Where Ancile moves on: the limit less your margin. */
  ceiling: z.number().nonnegative(),
  state: AllowanceState,
  resets_at: z.string(),
  /** The reset as the provider keeps it: "00:00 UTC". */
  reset_rule: z.string(),
  /** Where the figure comes from: Ancile's count, or the provider's own report. */
  from: z.enum(['ancile_count', 'provider_report']),
  /** The number may be lower than the truth (use elsewhere is not seen). */
  may_be_lower: z.boolean(),
  source: z.string(),
});
export type AllowanceView = z.infer<typeof AllowanceView>;

export const BUDGET_SWITCH_CAUSES = ['cap', 'allowance', 'out_of_credit'] as const;
export const BudgetSwitchCause = z.enum(BUDGET_SWITCH_CAUSES);
export type BudgetSwitchCause = z.infer<typeof BudgetSwitchCause>;

/** One time a call moved to another route because of money (the status bar's note, the Why line). */
export const BudgetSwitch = z.object({
  at: z.string(),
  cause: BudgetSwitchCause,
  from: z.string(),
  to: z.string().nullable(),
  /** Plain words, with the weaker-fallback note when it applies. */
  words: z.string(),
  /** The fallback is a lower tier than the model it replaced (noted in Why). */
  weaker: z.boolean(),
});
export type BudgetSwitch = z.infer<typeof BudgetSwitch>;

export const BudgetStatus = z.object({
  settings: BudgetSettings,
  caps: z.array(CapMeter),
  allowances: z.array(AllowanceView),
  /** Daily dollar caps the decision models keep (decisions.ts); shown so every cap is in one list. */
  decision_caps: z.array(
    z.object({
      scope: CapScope,
      key: z.string(),
      usd_per_day: z.number(),
    }),
  ),
  /** Asks waiting on you: a cap with "ask" was reached and a call is held until you answer. */
  asks: z
    .array(z.object({ cap_id: z.string(), words: z.string(), model: z.string(), at: z.string() }))
    .max(40),
  /** Switches in the last day, newest first (at most 20). */
  switches: z.array(BudgetSwitch).max(20),
  at: z.string(),
});
export type BudgetStatus = z.infer<typeof BudgetStatus>;

/** The answer to an ask: one more turn, or until the period resets. A click, never a default. */
export const AllowCapRequest = z.object({
  cap_id: z.string().min(1).max(60),
  /** `keep` closes the ask and leaves the cap standing. */
  for: z.enum(['turn', 'period', 'keep']),
});
export type AllowCapRequest = z.infer<typeof AllowCapRequest>;

/** Words for a cap, lower case: "$5.00 a day for openrouter". */
export function capWords(c: Pick<SpendCap, 'per' | 'usd' | 'key'>): string {
  return `$${c.usd.toFixed(2)} a ${c.per} for ${c.key}`;
}

/** The error codes a cap raises (documented in docs/errors.md). */
export const BUDGET_ERRORS = {
  stop: 'budget.cap_stop',
  ask: 'budget.cap_ask',
  invalid: 'budget.cap_invalid',
} as const;
