/**
 * ------------------------------------------------------------------
 *  Title    |  Runs you can trust: nonces, interruptions, stalls,
 *           |  approval records and adapter repairs
 *  Ref      |  0.2.0 row RX1 (HD1, RL8, RL7, PV4) · docs/api.md ·
 *           |  docs/self-healing.md · docs/permissions.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes that let a repeat do nothing twice (a client
 *           |  nonce), let a cut-off run say what it had already done,
 *           |  let a stalled run say so, let every answer to an
 *           |  approval be read back as a record, and let a repaired
 *           |  provider call show in the Why panel.
 *  How      |  Zod schemas only. Core writes them, the Cockpit reads
 *           |  them; the words people read live in Core (one place).
 *  Note     |  Nothing here is a permission or a privacy value. An
 *           |  approval record is history, never authority: a run that
 *           |  replays an approved call still goes through
 *           |  permissions/decide on the real arguments.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- HD1: a repeat does nothing twice ------------------------------------------ */

/**
 * The header a client puts on a request that starts something (a send, a run, a backup). Made once per
 * intent and kept until the outcome is known: the same nonce on the same route returns the first result and
 * does nothing again. A request without it works as it always did.
 */
export const NONCE_HEADER = 'x-ancile-nonce';

/** Sixteen to 64 letters, digits, `_` or `-`. */
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** Set on an answer that is the first result handed back again, so a client can tell. */
export const REPLAYED_HEADER = 'x-ancile-replayed';

/* ---- RL8: an interrupted run says what it had already done --------------------- */

/** One thing a run had already caused when its lease ended. */
export const RunEffect = z
  .object({
    /** A file written or removed, a message sent, or any other approved tool call. */
    kind: z.enum(['file', 'message', 'tool']),
    /** Plain words for a list ("Wrote notes/plan.md"). Never the arguments themselves. */
    label: z.string().max(240),
    tool: z.string().max(120),
    /** The run's step number, so the list is in order. */
    step: z.number().int().nonnegative(),
    /** `done`: it finished. `started`: it began and may or may not have finished. */
    state: z.enum(['done', 'started']),
    /** A person approved this call. */
    approved: z.boolean(),
  })
  .strict();
export type RunEffect = z.infer<typeof RunEffect>;

/** Most effects a record lists; the count says how many there were. */
export const MAX_EFFECTS = 50;

/** Why and when a run stopped, and what it had already done. Stored with the run (core.runs.interruption). */
export const Interruption = z
  .object({
    at: z.string(),
    reason: z.literal('lease_lost'),
    /** Its attempts before this, so a run that already retried by itself is not retried again. */
    attempts: z.number().int().nonnegative(),
    effects: z.array(RunEffect).max(MAX_EFFECTS),
    /** The effects there were in all, when there were more than are listed. */
    effects_total: z.number().int().nonnegative(),
    /**
     * SB16: Core was about to put the run back by itself and the resume check found this many differences, so it
     * waits for a person instead. Absent when the run was interrupted because it had caused something.
     */
    held: z.number().int().positive().optional(),
  })
  .strict();
export type Interruption = z.infer<typeof Interruption>;

/* ---- RL7: a stalled or interrupted run is told in the thread -------------------- */

/** What the thread shows above the composer when a run needs a decision about it. */
export const RunAttention = z
  .object({
    run_id: z.string(),
    message_id: z.string().nullable(),
    state: z.enum(['stalled', 'interrupted']),
    /** When it stalled, or was interrupted. */
    since: z.string(),
    /** Stalled: how long it has been quiet, in seconds. */
    idle_s: z.number().int().nonnegative().optional(),
    /** Interrupted: what it had already done. Empty means nothing, and the run waits to be retried. */
    effects: z.array(RunEffect).max(MAX_EFFECTS).optional(),
    effects_total: z.number().int().nonnegative().optional(),
    /** SB16: the resume check held the run back; this many lines are waiting to be read. */
    held: z.number().int().positive().optional(),
  })
  .strict();
export type RunAttention = z.infer<typeof RunAttention>;

/** POST /runs/:id/wait: keep waiting; the watchdog looks again after this many seconds of quiet (default: twice the threshold). */
export const WaitRequest = z.object({ seconds: z.number().int().min(10).max(3600).optional() }).strict();
export type WaitRequest = z.infer<typeof WaitRequest>;

/* ---- RL7: every answer to an approval is a record ------------------------------- */

/**
 * Which way an answer arrived. Core works it out from the request, never from what the client says about itself.
 * `browser`: the paired browser's Cockpit. `key`: a script with the install key. `desktop`: the desktop app's
 * own notification button. `notification`: another notification button. `remembered`: settled by an answer
 * the person remembered earlier. `batch`: Auto mode's grouped ask. `timeout`: nobody answered in time.
 * `system`: the run ended or was stopped, so the question was withdrawn.
 */
export const ApprovalSurface = z.enum([
  'browser',
  'key',
  'desktop',
  'notification',
  'remembered',
  'batch',
  'timeout',
  'system',
]);
export type ApprovalSurface = z.infer<typeof ApprovalSurface>;

/**
 * The audit record of one answer: who answered, what the call was (the hash of its arguments, never the
 * arguments), when, and from which surface. Written in the same statement as the answer and never changed.
 */
export const ApprovalAuditRecord = z
  .object({
    id: z.string(),
    approval_id: z.string(),
    run_id: z.string(),
    thread_id: z.string().nullable(),
    decision: z.enum(['approved', 'denied', 'expired', 'cancelled']),
    /** The person who answered; null for a timeout or a withdrawn question. */
    decided_by: z.string().nullable(),
    surface: ApprovalSurface,
    tool: z.string(),
    action: z.string(),
    resource: z.string(),
    tier: z.enum(['gated', 'critical']),
    /** SHA-256 of the canonical arguments the question asked about. Null for a question from before hashes. */
    args_hash: z.string().nullable(),
    /** The same for what was approved (their edited arguments, if they edited). Null unless approved. */
    approved_args_hash: z.string().nullable(),
    /** once, thread, notebook, workspace or always. */
    scope: z.string().nullable(),
    at: z.string(),
  })
  .strict();
export type ApprovalAuditRecord = z.infer<typeof ApprovalAuditRecord>;

export const ApprovalRecordList = z.object({
  items: z.array(ApprovalAuditRecord),
  next_cursor: z.string().nullable(),
});
export type ApprovalRecordList = z.infer<typeof ApprovalRecordList>;

/* ---- PV4: a repaired provider call shows in the Why panel ------------------------ */

/**
 * What the adapter fixed so the call could go through:
 * - `dropped_field`: the provider named an optional field it does not take; it was left out and the call asked again;
 * - `tool_name_shortened`: a tool name broke the provider's rules, so it went out under a short stand-in and came back as itself;
 * - `orphan_result_dropped`: a tool result with no call in front of it was left out;
 * - `missing_result_filled`: a tool call with no result got a plain "no result was recorded" one.
 */
export const REPAIR_KINDS = [
  'dropped_field',
  'tool_name_shortened',
  'orphan_result_dropped',
  'missing_result_filled',
] as const;
export const RepairKind = z.enum(REPAIR_KINDS);
export type RepairKind = z.infer<typeof RepairKind>;
