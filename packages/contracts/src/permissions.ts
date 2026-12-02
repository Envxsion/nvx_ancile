/**
 * The permission vocabulary (DESIGN.md §5). Shared so the Cockpit can render
 * grants and decisions with the same types Core enforces them with.
 */
import { z } from 'zod';
import { DecisionRung, Unjudged } from './auto';
import { Tier } from './events';

export { Tier };

export const Principal = z.union([
  z.literal('user'),
  z.string().regex(/^agent:[a-z0-9_-]+$/),
  z.string().regex(/^external:[a-z0-9_.-]+$/),
]);

export const GrantScope = z.enum(['thread', 'notebook', 'workspace', 'always']);
export type GrantScope = z.infer<typeof GrantScope>;

/** "once" is a decision scope, not a grant: nothing is remembered. */
export const DecisionScope = z.enum(['once', 'thread', 'notebook', 'workspace', 'always']);

export const Grant = z.object({
  id: z.string(),
  principal: Principal,
  action_pattern: z.string(),
  resource_pattern: z.string(),
  effect: z.enum(['allow', 'deny']),
  scope: GrantScope,
  scope_ref: z.string().nullable(),
  expires_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  uses: z.number().int(),
  last_used_at: z.string().nullable(),
  created_from_approval_id: z.string().nullable(),
  created_at: z.string(),
});
export type Grant = z.infer<typeof Grant>;

export const ApprovalDecisionRequest = z
  .object({
    decision: z.enum(['approve', 'deny']),
    scope: DecisionScope.default('once'),
    /** Edited or chosen pattern; must be at least as narrow as allowed by policy. */
    pattern: z.string().optional(),
    ttl_seconds: z.number().int().positive().optional(),
    reason: z.string().max(500).optional(),
    /**
     * Approve with changed arguments: the tool runs with these instead of the
     * ones it asked for, and the permission is checked again on them. Only
     * with decision "approve" and scope "once", and only when the approval
     * says args_editable.
     */
    updated_args: z.unknown().optional(),
    /**
     * R1: approve and allow similar calls (the approval's `similar` offer, which Core works out again from
     * the real call; the client's word for the pattern is never used). Only with decision "approve"; refused
     * with autonomy.similar_not_offered when the approval offers none.
     */
    similar: z.boolean().optional(),
  })
  .strict();

/**
 * PATCH /grants/:id. A new pattern must be no wider than the one granted;
 * a scope must be one the preset allows. ttl_seconds null never expires.
 */
export const PatchGrantRequest = z
  .object({
    ttl_seconds: z.number().int().positive().nullable().optional(),
    resource_pattern: z.string().min(1).max(1000).optional(),
    scope: GrantScope.optional(),
  })
  .strict();
export type PatchGrantRequest = z.infer<typeof PatchGrantRequest>;

export const DecisionOutcome = z.enum(['auto', 'grant', 'approved', 'denied', 'policy_deny', 'expired']);

export const Decision = z.object({
  id: z.string(),
  at: z.string(),
  principal: Principal,
  action: z.string(),
  resource: z.string(),
  tier: Tier,
  outcome: DecisionOutcome,
  grant_id: z.string().nullable(),
  approval_id: z.string().nullable(),
  policy_id: z.string().nullable(),
  run_id: z.string().nullable(),
  trace_id: z.string(),
  /** SC7: the rung that decided it (null on decisions recorded before SC7). */
  rung: DecisionRung.nullable().default(null),
  /** SC7: rungs of Auto mode's ladder that could not run for it, and why. */
  unjudged: z.array(Unjudged).default([]),
  /**
   * AZ1: set on what Auto settled for itself where it would once have asked you: it did the step (`acted`), took the
   * safe choice (`declined`) or refused a hard stop (`refused`). Null on every other decision.
   */
  az: z.enum(['acted', 'declined', 'refused']).nullable().default(null),
  /** AZ1: why, in a sentence, for the morning summary. Never the arguments. */
  note: z.string().nullable().default(null),
  /** AZ1: the run's Undo can still put the step back. */
  undoable: z.boolean().default(false),
});
export type Decision = z.infer<typeof Decision>;

/** AZ1: how Auto settled a call that would once have asked you. */
export const AutoSettled = z.enum(['acted', 'declined', 'refused']);
export type AutoSettled = z.infer<typeof AutoSettled>;

/** AZ1: one line of the morning summary. */
export const AutoSummaryItem = z.object({
  id: z.string(),
  at: z.string(),
  settled: AutoSettled,
  action: z.string(),
  /** A short form of what it was on (a path, a command, an address), cut to 120 characters. */
  what: z.string(),
  why: z.string(),
  run_id: z.string().nullable(),
  /** The run's Undo can still put it back. */
  undoable: z.boolean(),
  /** The rule that decided, for the Why view (`az.no_undo`, `floor.protected_read`, ...). */
  rule: z.string().nullable(),
});
export type AutoSummaryItem = z.infer<typeof AutoSummaryItem>;

/** AZ1: what Auto decided in a stretch of time, grouped by how it settled. */
export const AutoSummary = z.object({
  since: z.string(),
  until: z.string(),
  counts: z.object({ acted: z.number().int(), declined: z.number().int(), refused: z.number().int() }),
  items: z.array(AutoSummaryItem),
});
export type AutoSummary = z.infer<typeof AutoSummary>;

export const PermissionPreset = z.enum(['careful', 'balanced', 'hands_off', 'auto']);
export type PermissionPreset = z.infer<typeof PermissionPreset>;

/**
 * SC3a: the numbers behind the fixed harm floors (services/core/src/permissions/harm.ts). A floor is a
 * rule no model, preset, Auto mode or grant can lower; only the person, from the paired browser, can
 * raise one of these caps, and every change is logged (PUT /permissions/safety-caps).
 */
export const SAFETY_CAP_DEFAULTS = {
  /** Requests to one host from one run in a minute; past it the call is refused (floor.rate_host). */
  rate_per_host_per_min: 120,
  /** Distinct recipients in one send; past it the call asks, with the count (floor.recipients). */
  recipients_ask: 20,
  /** Distinct recipients in one send; past it the call is refused (floor.recipients). */
  recipients_max: 250,
  /** Failed sign-ins to one host from one run in a minute; at it the call is refused (floor.auth_attempts). */
  auth_failures_per_min: 8,
  /** Dollars of GPU time an agent may add to one day's spend; past it a create or start is refused, past half it asks (compute.daily_cap). */
  compute_usd_per_day: 5,
  /** GPU nodes running (or starting) at once when an agent wants another; at it a create or start is refused (compute.node_limit). */
  compute_nodes_max: 2,
} as const;

const capField = {
  rate_per_host_per_min: z.number().int().min(10).max(10_000),
  recipients_ask: z.number().int().min(1).max(1_000),
  recipients_max: z.number().int().min(1).max(5_000),
  auth_failures_per_min: z.number().int().min(3).max(100),
  compute_usd_per_day: z.number().min(0.5).max(500),
  compute_nodes_max: z.number().int().min(1).max(8),
};

export const SafetyCaps = z.object(capField).refine((c) => c.recipients_max >= c.recipients_ask, {
  message: 'The most recipients allowed must be at least the number that asks.',
  path: ['recipients_max'],
});
export type SafetyCaps = z.infer<typeof SafetyCaps>;

export const SafetyCapsUpdate = z.object(capField).partial().strict();
export type SafetyCapsUpdate = z.infer<typeof SafetyCapsUpdate>;

/** One logged change to a cap: what it was, what it is now, when. */
export const SafetyCapChange = z.object({
  at: z.string(),
  cap: z.enum([
    'rate_per_host_per_min',
    'recipients_ask',
    'recipients_max',
    'auth_failures_per_min',
    'compute_usd_per_day',
    'compute_nodes_max',
  ]),
  from: z.number(),
  to: z.number(),
});
export type SafetyCapChange = z.infer<typeof SafetyCapChange>;

export const SafetyCapsView = z.object({
  caps: SafetyCaps,
  defaults: SafetyCaps,
  changes: z.array(SafetyCapChange),
});
export type SafetyCapsView = z.infer<typeof SafetyCapsView>;
