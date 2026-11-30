/**
 * ------------------------------------------------------------------
 *  Title    |  Grants, approvals and decisions at rest
 *  Ref      |  DESIGN.md §5.3–§5.6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Grants are what "remember this" leaves behind; approvals
 *           |  are the questions a run is waiting on; decisions are the
 *           |  audit trail of every allow, deny and ask. All three
 *           |  survive a restart, which is what lets a run paused on an
 *           |  approval finish after Core comes back.
 *  How      |  PermissionStore is the interface; PgPermissionStore and
 *           |  MemoryPermissionStore implement it. decide() only reads
 *           |  grants (GrantSource); everything else is written by the
 *           |  conductor and the approval routes.
 *  Note     |  RL7: every answer to an approval (an approve, a decline,
 *           |  an expiry, a withdrawal) is also an append-only record
 *           |  (core.approval_records): who, the hash of the arguments,
 *           |  when, and the surface it came from. The record is
 *           |  written in the same statement as the answer. It is
 *           |  history, never authority: nothing reads it to decide.
 * ------------------------------------------------------------------
 */

import {
  type Approval,
  type ApprovalAuditRecord,
  type ApprovalSurface,
  type Decision,
  DecisionRung,
  type Grant,
  type NeedToKnowInfo,
  type SimilarOffer,
  type Tier,
  Unjudged,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { pgSafe } from '../db/json';
import { type OwnerAction, requireOwnerAction } from '../http/owner';
import { hashArgs } from './argsHash';
import type { GrantLike, GrantSource } from './decide';
import { APPROVAL_USE_MS, type ApprovalNoteKind } from './notes';
import { defaultRung } from './rung';
import { type ReplaySample, sampleStep } from './tidy';

export interface NewApproval {
  runId: string;
  stepSeq: number;
  threadId: string | null;
  callId: string;
  principal: string;
  tool: string;
  action: string;
  resource: string;
  args: unknown;
  argsPreview: unknown;
  tier: 'gated' | 'critical';
  suggestions: string[];
  expiresAt?: string | null;
  /**
   * The hash of the arguments, when the caller makes it (a tool that names volatile fields leaves them out:
   * argsHash.ts). Absent: the hash of the arguments as given.
   */
  argsHash?: string;
  /** Why this is not the plain first question (an earlier try ran, part ran, or failed). Absent: nothing to say. */
  note?: ApprovalNoteKind;
  /** The earlier approval whose try may have half run: this one runs under the same idempotency key. */
  retryOf?: string;
  /** SC34: the rule that made the gate ask, and its sentence (taint.outward, ntk.ask, floor.…). */
  why?: { rule: string; text: string } | null;
  /** SC4: the need-to-know check that asked: kinds of detail, never the text. */
  needToKnow?: NeedToKnowInfo | null;
}

/** What became of the call an approval allowed. */
export type RanStatus = 'started' | 'done' | 'failed';

export interface ApprovalRecord extends Approval {
  principal: string;
  step_seq: number;
  call_id: string | null;
  args: unknown;
  /** SHA-256 of the canonical arguments the approval asked about; null on one made before hashes (0047). */
  args_hash: string | null;
  /** The same for what the person approved (their edited arguments, if any); null until approved. */
  approved_args_hash: string | null;
  /**
   * R1: the full action the person approved (the real arguments, or the ones they edited), beside the hash.
   * Null until approved, and on an approval answered before 0074.
   */
  approved_args: unknown;
  /** R1: what "Allow similar" covered, when the person chose it (the grant it became). */
  similar: SimilarOffer | null;
  decision_scope: string | null;
  decision_pattern: string | null;
  reason: string | null;
  /** When it was answered; null while it is pending. */
  decided_at: string | null;
  /** The call it allowed: null until it starts; `started` with nothing after it means it may have part ran (0049). */
  ran_status: RanStatus | null;
  ran_at: string | null;
  /** What the call returned (small results only), so the same call asked again can be answered from it. */
  result: unknown;
  /** Why this question is not the plain first one (docs/permissions.md). */
  note_kind: ApprovalNoteKind | null;
  retry_of: string | null;
}

export interface NewGrant {
  userId: string;
  principal: string;
  actionPattern: string;
  resourcePattern: string;
  effect: 'allow' | 'deny';
  scope: GrantLike['scope'];
  scopeRef: string | null;
  expiresAt: string | null;
  fromApprovalId: string | null;
}

export interface GrantPatch {
  resourcePattern?: string;
  scope?: GrantLike['scope'];
  scopeRef?: string | null;
  expiresAt?: string | null;
}

const GRANT_OWNER = 'A permission can only be added or changed by you.';

export interface NewDecision {
  userId: string;
  principal: string;
  action: string;
  resource: string;
  tier: Tier;
  outcome: Decision['outcome'];
  grantId?: string | null;
  approvalId?: string | null;
  policyId?: string | null;
  runId?: string | null;
  traceId: string;
  /** SC7: the rung that decided it; absent: read from the outcome and the rule (rung.ts defaultRung). */
  rung?: DecisionRung | null;
  /** SC7: Auto mode's rungs that could not run for it, and why. */
  unjudged?: Unjudged[];
}

export interface PermissionStore extends GrantSource {
  /** A grant widens what runs without asking, so only the person can make one (SC3a): an OwnerAction is required. */
  createGrant(g: NewGrant, owner: OwnerAction): Promise<Grant>;
  listGrants(): Promise<Grant[]>;
  revokeGrant(id: string): Promise<boolean>;
  extendGrant(id: string, expiresAt: string | null, owner: OwnerAction): Promise<Grant | undefined>;
  /** Change an active grant in place; absent fields stay as they are. */
  updateGrant(id: string, patch: GrantPatch, owner: OwnerAction): Promise<Grant | undefined>;
  /** Take back a revocation made within `withinMs`; older ones stay revoked. */
  restoreGrant(id: string, withinMs: number): Promise<Grant | undefined>;
  recordGrantUse(id: string): Promise<void>;

  /**
   * Idempotent on (run, call, tool, action, arguments): asking again for the same call with the same
   * content returns the first approval. The same call asked again with other content is a new question: the
   * old approval is retired (a pending one is cancelled) and a new one made, so an answer never covers
   * what it was not given for. So is an answer that was never used and has run out (an hour, from the yes),
   * and one whose call ran and failed: each is a new question that says why (`note_kind`).
   */
  createApproval(a: NewApproval): Promise<ApprovalRecord>;
  /**
   * Note what became of the call an approval allowed: `started` just before it runs, then `done` (with its
   * result, kept only when small) or `failed`. An approval is for one run of one call.
   */
  markRan(id: string, status: RanStatus, result?: unknown): Promise<void>;
  /**
   * The approved calls with exactly this content (tool, action, resource and approved arguments hash) that
   * began since `since`, in this run or this thread, newest first. How a retry is told from a first try.
   */
  ranBefore(q: {
    runId: string;
    threadId: string | null;
    principal: string;
    tool: string;
    action: string;
    resource: string;
    argsHash: string;
    since: Date;
  }): Promise<ApprovalRecord[]>;
  getApproval(id: string): Promise<ApprovalRecord | undefined>;
  pendingApprovals(): Promise<ApprovalRecord[]>;
  approvalsForRun(runId: string): Promise<ApprovalRecord[]>;
  /** Pending approvals past their expiry become `expired`; returns them. */
  expireDue(now: Date): Promise<ApprovalRecord[]>;
  /** Pending → approved/denied/cancelled. Returns false if it was no longer pending. */
  resolveApproval(
    id: string,
    r: {
      status: 'approved' | 'denied' | 'expired' | 'cancelled';
      decidedBy?: string;
      scope?: string;
      pattern?: string | null;
      reason?: string | null;
      /** With status approved: the hash of the arguments approved (argsHash.ts). Without it the approval vouches for nothing. */
      approvedArgsHash?: string;
      /** RL7: which way the answer arrived (the record says so). Absent: the system's own (a withdrawal). */
      surface?: ApprovalSurface;
      /** R1: with status approved, the full arguments approved (kept beside the hash). */
      approvedArgs?: unknown;
      /** R1: the "Allow similar" offer the person chose, when they chose it. */
      similar?: SimilarOffer | null;
    },
  ): Promise<boolean>;
  cancelApprovalsForRun(runId: string): Promise<string[]>;
  /** RL7: the audit records of answers, newest first, for one run or all. Read-only; the API exposes them. */
  approvalRecords(q?: { runId?: string; limit?: number }): Promise<ApprovalAuditRecord[]>;

  recordDecision(d: NewDecision): Promise<Decision>;
  listDecisions(limit?: number): Promise<Decision[]>;
  /** Every decision a run caused, oldest first (the "why" view). */
  decisionsForRun(runId: string): Promise<Decision[]>;
  /**
   * G3: the decisions since `since` for "What would this have allowed", with the thread and notebook each
   * happened in when known. A window longer than `max` rows is sampled evenly (one in `step`).
   */
  decisionsSince(since: Date, max: number): Promise<ReplaySample>;
}

const grantToLike = (g: Grant): GrantLike => ({
  id: g.id,
  principal: g.principal,
  actionPattern: g.action_pattern,
  resourcePattern: g.resource_pattern,
  effect: g.effect,
  scope: g.scope,
  scopeRef: g.scope_ref,
  expiresAt: g.expires_at,
  revokedAt: g.revoked_at,
});

/* ---- Postgres ------------------------------------------------------------- */

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

interface GrantRow {
  id: string;
  principal: string;
  action_pattern: string;
  resource_pattern: string;
  effect: 'allow' | 'deny';
  scope: Grant['scope'];
  scope_ref: string | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  uses: number;
  last_used_at: Date | null;
  created_from_approval_id: string | null;
  created_at: Date;
}

const grantFromRow = (r: GrantRow): Grant => ({
  id: r.id,
  principal: r.principal as Grant['principal'],
  action_pattern: r.action_pattern,
  resource_pattern: r.resource_pattern,
  effect: r.effect,
  scope: r.scope,
  scope_ref: r.scope_ref,
  expires_at: iso(r.expires_at),
  revoked_at: iso(r.revoked_at),
  uses: r.uses,
  last_used_at: iso(r.last_used_at),
  created_from_approval_id: r.created_from_approval_id,
  created_at: r.created_at.toISOString(),
});

interface ApprovalRow {
  id: string;
  run_id: string;
  step_seq: number;
  thread_id: string | null;
  call_id: string | null;
  principal: string;
  tool: string;
  action: string;
  resource: string;
  args: unknown;
  args_hash: string | null;
  approved_args_hash: string | null;
  approved_args?: unknown;
  similar_offer?: unknown;
  args_preview: unknown;
  suggestions: string[];
  tier: 'gated' | 'critical';
  status: Approval['status'];
  decision_scope: string | null;
  decision_pattern: string | null;
  reason: string | null;
  expires_at: Date | null;
  created_at: Date;
  decided_at: Date | null;
  ran_status: RanStatus | null;
  ran_at: Date | null;
  result: unknown;
  note_kind: ApprovalNoteKind | null;
  retry_of: string | null;
  why?: unknown;
  need_to_know?: unknown;
}

const approvalFromRow = (r: ApprovalRow): ApprovalRecord => ({
  id: r.id,
  run_id: r.run_id,
  step_seq: r.step_seq,
  thread_id: r.thread_id,
  call_id: r.call_id,
  principal: r.principal,
  tool: r.tool,
  action: r.action,
  resource: r.resource,
  args: r.args,
  args_hash: r.args_hash,
  approved_args_hash: r.approved_args_hash,
  approved_args: r.approved_args ?? null,
  similar: (r.similar_offer as SimilarOffer | null | undefined) ?? null,
  args_preview: r.args_preview,
  suggestions: r.suggestions ?? [],
  tier: r.tier,
  status: r.status,
  decision_scope: r.decision_scope,
  decision_pattern: r.decision_pattern,
  reason: r.reason,
  created_at: r.created_at.toISOString(),
  expires_at: iso(r.expires_at),
  decided_at: iso(r.decided_at),
  ran_status: r.ran_status,
  ran_at: iso(r.ran_at),
  result: r.result ?? null,
  note_kind: r.note_kind,
  retry_of: r.retry_of,
  why: (r.why as ApprovalRecord['why']) ?? null,
  need_to_know: (r.need_to_know as ApprovalRecord['need_to_know']) ?? null,
});

interface RecordRow {
  id: string;
  approval_id: string;
  run_id: string;
  thread_id: string | null;
  decision: ApprovalAuditRecord['decision'];
  decided_by: string | null;
  surface: ApprovalSurface;
  tool: string;
  action: string;
  resource: string;
  tier: ApprovalAuditRecord['tier'];
  args_hash: string | null;
  approved_args_hash: string | null;
  scope: string | null;
  at: Date;
}

const recordFromRow = (r: RecordRow): ApprovalAuditRecord => ({
  id: r.id,
  approval_id: r.approval_id,
  run_id: r.run_id,
  thread_id: r.thread_id,
  decision: r.decision,
  decided_by: r.decided_by,
  surface: r.surface,
  tool: r.tool,
  action: r.action,
  resource: r.resource,
  tier: r.tier,
  args_hash: r.args_hash,
  approved_args_hash: r.approved_args_hash,
  scope: r.scope,
  at: r.at.toISOString(),
});

/** The most of a result that is kept to answer a retry from; a bigger one is not kept (the retry then asks). */
export const RESULT_KEEP_CHARS = 64_000;

/** The result as it is kept (in an envelope, so a result of null is not mistaken for none), or undefined when it cannot be. */
export function keepResult(result: unknown): { v: unknown } | undefined {
  try {
    const text = JSON.stringify(pgSafe(result ?? null));
    return text !== undefined && text.length <= RESULT_KEEP_CHARS ? { v: JSON.parse(text) } : undefined;
  } catch {
    return undefined;
  }
}

/** What an approved call returned, when it was kept; null when it was not (too big, or it did not finish). */
export function savedResult(a: Pick<ApprovalRecord, 'result'>): { value: unknown } | null {
  const r = a.result;
  return r !== null && typeof r === 'object' && 'v' in r ? { value: (r as { v: unknown }).v } : null;
}

/**
 * An approved answer that is no longer good for its call, and why: it was given for other content, the call it
 * allowed already ran for another step (a call id reused in a later round), it ran and failed, or it was never
 * used and has run out. Null when it is still the question's answer; `legacy` for one that vouches for nothing
 * (from before hashes), which is replaced without a word.
 */
export function staleAnswer(
  row: Pick<
    ApprovalRecord,
    | 'args_hash'
    | 'approved_args_hash'
    | 'status'
    | 'tool'
    | 'action'
    | 'step_seq'
    | 'decided_at'
    | 'ran_status'
  >,
  a: { tool: string; action: string; stepSeq: number },
  hash: string,
  now: number,
): ApprovalNoteKind | null | 'legacy' {
  if (row.args_hash === null) return 'legacy';
  if (row.args_hash !== hash || row.tool !== a.tool || row.action !== a.action) return 'changed';
  if (row.status !== 'approved') return null;
  // Answered without a hash: it vouches for nothing, and says nothing about why.
  if (row.approved_args_hash === null) return 'legacy';
  if (row.approved_args_hash !== hash) return 'changed';
  if (row.ran_status !== null && row.step_seq !== a.stepSeq)
    return row.ran_status === 'started' ? 'partial' : row.ran_status === 'failed' ? 'failed' : 'repeat';
  if (row.ran_status === 'failed') return 'failed';
  const decided = row.decided_at ? Date.parse(row.decided_at) : Number.NaN;
  if (row.ran_status === null && Number.isFinite(decided) && now - decided > APPROVAL_USE_MS) return 'lapsed';
  return null;
}

interface DecisionRow {
  id: string;
  at: Date;
  principal: string;
  action: string;
  resource: string;
  tier: Tier;
  outcome: Decision['outcome'];
  grant_id: string | null;
  approval_id: string | null;
  policy_id: string | null;
  run_id: string | null;
  trace_id: string;
  rung: string | null;
  unjudged: unknown;
}

/** Only the rungs and reasons the contract knows: an unknown value (a newer Core's) reads as not recorded. */
const rungFrom = (v: string | null): DecisionRung | null => {
  const r = DecisionRung.safeParse(v);
  return r.success ? r.data : null;
};
const unjudgedFrom = (v: unknown): Unjudged[] =>
  Array.isArray(v)
    ? v.flatMap((u) => {
        const r = Unjudged.safeParse(u);
        return r.success ? [r.data] : [];
      })
    : [];

const decisionFromRow = (r: DecisionRow): Decision => ({
  id: r.id,
  at: r.at.toISOString(),
  principal: r.principal as Decision['principal'],
  action: r.action,
  resource: r.resource,
  tier: r.tier,
  outcome: r.outcome,
  grant_id: r.grant_id,
  approval_id: r.approval_id,
  policy_id: r.policy_id,
  run_id: r.run_id,
  trace_id: r.trace_id,
  rung: rungFrom(r.rung),
  unjudged: unjudgedFrom(r.unjudged),
});

export class PgPermissionStore implements PermissionStore {
  constructor(
    private readonly sql: Sql,
    /** The clock an answer's age is read with (tests move it). */
    private readonly now: () => number = Date.now,
  ) {}

  async forPrincipal(principal: string): Promise<GrantLike[]> {
    const rows = await this.sql<GrantRow[]>`
      select * from core.grants where principal = ${principal} and revoked_at is null
        and (expires_at is null or expires_at > now())`;
    return rows.map(grantFromRow).map(grantToLike);
  }

  async createGrant(g: NewGrant, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const rows = await this.sql<GrantRow[]>`
      insert into core.grants (id, user_id, principal, action_pattern, resource_pattern, effect, scope, scope_ref, expires_at, created_from_approval_id)
      values (${`gnt_${ulid()}`}, ${g.userId}, ${g.principal}, ${g.actionPattern}, ${g.resourcePattern}, ${g.effect}, ${g.scope},
        ${g.scopeRef}, ${g.expiresAt}, ${g.fromApprovalId})
      returning *`;
    return grantFromRow(rows[0] as GrantRow);
  }

  async listGrants() {
    const rows = await this.sql<
      GrantRow[]
    >`select * from core.grants where revoked_at is null order by created_at desc`;
    return rows.map(grantFromRow);
  }

  async revokeGrant(id: string) {
    const rows = await this
      .sql`update core.grants set revoked_at = now() where id = ${id} and revoked_at is null returning id`;
    return rows.length > 0;
  }

  async extendGrant(id: string, expiresAt: string | null, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const rows = await this.sql<GrantRow[]>`
      update core.grants set expires_at = ${expiresAt} where id = ${id} and revoked_at is null returning *`;
    return rows[0] ? grantFromRow(rows[0]) : undefined;
  }

  async updateGrant(id: string, p: GrantPatch, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const rows = await this.sql<GrantRow[]>`
      update core.grants set
        resource_pattern = coalesce(${p.resourcePattern ?? null}::text, resource_pattern),
        scope = coalesce(${p.scope ?? null}::text, scope),
        scope_ref = case when ${'scopeRef' in p}::boolean then ${p.scopeRef ?? null}::text else scope_ref end,
        expires_at = case when ${'expiresAt' in p}::boolean then ${p.expiresAt ?? null}::timestamptz else expires_at end
      where id = ${id} and revoked_at is null returning *`;
    return rows[0] ? grantFromRow(rows[0]) : undefined;
  }

  async restoreGrant(id: string, withinMs: number) {
    const rows = await this.sql<GrantRow[]>`
      update core.grants set revoked_at = null
      where id = ${id} and revoked_at is not null
        and revoked_at > now() - make_interval(secs => ${withinMs / 1000})
      returning *`;
    return rows[0] ? grantFromRow(rows[0]) : undefined;
  }

  async recordGrantUse(id: string) {
    await this.sql`update core.grants set uses = uses + 1, last_used_at = now() where id = ${id}`;
  }

  async createApproval(a: NewApproval) {
    const hash = a.argsHash ?? hashArgs(a.args);
    let why: ApprovalNoteKind | undefined;
    // A second try is only for a retired approval racing us; a third means something is badly wrong.
    for (let attempt = 0; attempt < 3; attempt++) {
      const note = a.note ?? why ?? null;
      const rows = await this.sql<ApprovalRow[]>`
        insert into core.approvals (id, run_id, step_seq, thread_id, call_id, principal, tool, action, resource, args, args_hash,
          args_preview, suggestions, tier, status, expires_at, note_kind, retry_of, why, need_to_know)
        values (${`apr_${ulid()}`}, ${a.runId}, ${a.stepSeq}, ${a.threadId}, ${a.callId}, ${a.principal}, ${a.tool}, ${a.action},
          ${a.resource}, ${this.sql.json(pgSafe(a.args ?? null) as never)}, ${hash},
          ${this.sql.json(pgSafe(a.argsPreview ?? null) as never)},
          ${this.sql.json(pgSafe(a.suggestions) as never)}, ${a.tier}, 'pending', ${a.expiresAt ?? null},
          ${note}, ${a.retryOf ?? null}, ${a.why ? this.sql.json(pgSafe(a.why) as never) : null},
          ${a.needToKnow ? this.sql.json(pgSafe(a.needToKnow) as never) : null})
        on conflict (run_id, call_id) do nothing
        returning *`;
      if (rows[0]) return approvalFromRow(rows[0]);
      const existing = await this.sql<ApprovalRow[]>`
        select * from core.approvals where run_id = ${a.runId} and call_id = ${a.callId}`;
      const row = existing[0];
      if (!row) continue;
      const rec = approvalFromRow(row);
      // The same call with the same content: the question already asked (retry after a crash), or its answer.
      // An answer that was given for other content (edited arguments), that ran out unused, or whose call
      // failed is not an answer to this call.
      const stale = staleAnswer(rec, a, hash, this.now());
      if (stale === null) return rec;
      // A new question: the old one is retired out of the way (a pending one is cancelled), never reused
      // for what it was not given for.
      why = stale === 'legacy' ? undefined : stale;
      // A question retired for a changed call is a withdrawn question: it leaves a record, as any answer does.
      await this.sql`
        with upd as (
          update core.approvals a set
            status = case when o.was = 'pending' then 'cancelled' else a.status end,
            decided_at = case when o.was = 'pending' then now() else a.decided_at end,
            call_id = a.call_id || '~' || a.id
          from (select id, status as was from core.approvals where id = ${row.id}) o
          where a.id = o.id
          returning a.*, o.was
        )
        insert into core.approval_records (id, approval_id, run_id, thread_id, decision, decided_by, surface, tool, action,
          resource, tier, args_hash, approved_args_hash, scope)
        select ${`apv_${ulid()}`}, id, run_id, thread_id, 'cancelled', null, 'system', tool, action, resource, tier,
          args_hash, approved_args_hash, null
        from upd where was = 'pending'`;
    }
    throw new Error('An approval could not be made for this call');
  }

  async markRan(id: string, status: RanStatus, result?: unknown) {
    if (status === 'started') {
      await this.sql`
        update core.approvals set ran_status = 'started', ran_at = now()
        where id = ${id} and status = 'approved'`;
      return;
    }
    const kept = keepResult(result);
    await this.sql`
      update core.approvals set ran_status = ${status}, ran_at = coalesce(ran_at, now()),
        result = ${kept === undefined ? null : this.sql.json(kept as never)}
      where id = ${id} and status = 'approved'`;
  }

  async ranBefore(q: Parameters<PermissionStore['ranBefore']>[0]) {
    const rows = await this.sql<ApprovalRow[]>`
      select * from core.approvals
      where principal = ${q.principal} and tool = ${q.tool} and action = ${q.action} and resource = ${q.resource}
        and status = 'approved' and approved_args_hash = ${q.argsHash}
        and ran_status is not null and ran_at > ${q.since.toISOString()}::timestamptz
        and (run_id = ${q.runId} or (${q.threadId}::text is not null and thread_id = ${q.threadId}))
      order by ran_at desc limit 20`;
    return rows.map(approvalFromRow);
  }

  async getApproval(id: string) {
    const rows = await this.sql<ApprovalRow[]>`select * from core.approvals where id = ${id}`;
    return rows[0] ? approvalFromRow(rows[0]) : undefined;
  }

  async pendingApprovals() {
    const rows = await this.sql<
      ApprovalRow[]
    >`select * from core.approvals where status = 'pending' order by created_at`;
    return rows.map(approvalFromRow);
  }

  async approvalsForRun(runId: string) {
    const rows = await this.sql<ApprovalRow[]>`
      select * from core.approvals where run_id = ${runId} order by created_at`;
    return rows.map(approvalFromRow);
  }

  async expireDue(now: Date) {
    // Look first, with a read: an UPDATE that finds no row is still a write statement, and this runs
    // every few seconds for as long as Core is open (EF1: no writes at rest).
    const [due] = await this.sql<{ due: boolean }[]>`
      select exists (
        select 1 from core.approvals
        where status = 'pending' and expires_at is not null and expires_at <= ${now.toISOString()}::timestamptz
      ) as due`;
    if (due?.due !== true) return [];
    // Each expiry leaves its record in the same statement (RL7).
    const rows = await this.sql<ApprovalRow[]>`
      with upd as (
        update core.approvals set status = 'expired', decided_at = now()
        where status = 'pending' and expires_at is not null and expires_at <= ${now.toISOString()}::timestamptz
        returning *
      ), rec as (
        insert into core.approval_records (id, approval_id, run_id, thread_id, decision, decided_by, surface, tool, action,
          resource, tier, args_hash, approved_args_hash, scope)
        select 'apv_' || id, id, run_id, thread_id, 'expired', null, 'timeout', tool, action, resource, tier,
          args_hash, approved_args_hash, null
        from upd
      )
      select * from upd`;
    return rows.map(approvalFromRow);
  }

  async resolveApproval(id: string, r: Parameters<PermissionStore['resolveApproval']>[1]) {
    // The answer and its record are one statement: there is no answer without a record, and no record without one.
    const rows = await this.sql`
      with upd as (
        update core.approvals set status = ${r.status}, decided_by = ${r.decidedBy ?? null}, decided_at = now(),
          decision_scope = ${r.scope ?? null}, decision_pattern = ${r.pattern ?? null}, reason = ${r.reason ?? null},
          approved_args_hash = ${r.status === 'approved' ? (r.approvedArgsHash ?? null) : null},
          approved_args = ${r.status === 'approved' && r.approvedArgs !== undefined ? this.sql.json(pgSafe(r.approvedArgs ?? null) as never) : null},
          similar_offer = ${r.status === 'approved' && r.similar ? this.sql.json(pgSafe(r.similar) as never) : null}
        where id = ${id} and status = 'pending'
        returning id, run_id, thread_id, status, decided_by, decision_scope, tool, action, resource, tier, args_hash,
          approved_args_hash
      ), rec as (
        insert into core.approval_records (id, approval_id, run_id, thread_id, decision, decided_by, surface, tool, action,
          resource, tier, args_hash, approved_args_hash, scope)
        select ${`apv_${ulid()}`}, id, run_id, thread_id, status, decided_by, ${r.surface ?? 'system'}, tool, action,
          resource, tier, args_hash, approved_args_hash, decision_scope
        from upd
      )
      select id from upd`;
    return rows.length > 0;
  }

  async cancelApprovalsForRun(runId: string) {
    const rows = await this.sql<{ id: string }[]>`
      with upd as (
        update core.approvals set status = 'cancelled', decided_at = now()
        where run_id = ${runId} and status = 'pending'
        returning *
      ), rec as (
        insert into core.approval_records (id, approval_id, run_id, thread_id, decision, decided_by, surface, tool, action,
          resource, tier, args_hash, approved_args_hash, scope)
        select 'apv_' || id, id, run_id, thread_id, 'cancelled', null, 'system', tool, action, resource, tier,
          args_hash, approved_args_hash, null
        from upd
      )
      select id from upd`;
    return rows.map((r) => r.id);
  }

  async approvalRecords(q: { runId?: string; limit?: number } = {}) {
    const limit = Math.min(500, Math.max(1, q.limit ?? 200));
    const rows = await this.sql<RecordRow[]>`
      select * from core.approval_records
      where (${q.runId ?? null}::text is null or run_id = ${q.runId ?? null})
      order by at desc, id desc limit ${limit}`;
    return rows.map(recordFromRow);
  }

  async recordDecision(d: NewDecision) {
    const rows = await this.sql<DecisionRow[]>`
      insert into core.decisions (id, user_id, principal, action, resource, tier, outcome, grant_id, approval_id, policy_id, run_id, trace_id, rung, unjudged)
      values (${`dec_${ulid()}`}, ${d.userId}, ${d.principal}, ${d.action}, ${d.resource}, ${d.tier}, ${d.outcome},
        ${d.grantId ?? null}, ${d.approvalId ?? null}, ${d.policyId ?? null}, ${d.runId ?? null}, ${d.traceId},
        ${d.rung ?? defaultRung(d)}, ${this.sql.json((d.unjudged ?? []) as never)})
      returning *`;
    return decisionFromRow(rows[0] as DecisionRow);
  }

  async listDecisions(limit = 200) {
    const rows = await this.sql<DecisionRow[]>`select * from core.decisions order by at desc limit ${limit}`;
    return rows.map(decisionFromRow);
  }

  async decisionsForRun(runId: string) {
    const rows = await this.sql<DecisionRow[]>`
      select * from core.decisions where run_id = ${runId} order by at asc, id asc limit 500`;
    return rows.map(decisionFromRow);
  }

  async decisionsSince(since: Date, max: number): Promise<ReplaySample> {
    const counted = await this.sql<{ n: number }[]>`
      select count(*)::int as n from core.decisions where at >= ${since}`;
    const total = counted[0]?.n ?? 0;
    const step = sampleStep(total, max);
    // A big log is read one decision in `step`, picked by a hash of its id, so the sample is even and repeatable.
    const rows = await this.sql<
      (Pick<DecisionRow, 'principal' | 'action' | 'resource' | 'tier' | 'outcome' | 'policy_id'> & {
        thread_id: string | null;
        notebook_id: string | null;
      })[]
    >`
      select d.principal, d.action, d.resource, d.tier, d.outcome, d.policy_id, r.thread_id, t.notebook_id
      from core.decisions d
      left join core.runs r on r.id = d.run_id
      left join core.threads t on t.id = r.thread_id
      where d.at >= ${since} and (${step}::int = 1 or mod(abs(hashtext(d.id)), ${step}::int) = 0)
      order by d.at desc limit ${max}`;
    return {
      total,
      step,
      rows: rows.map((r) => ({
        decision: {
          principal: r.principal as Decision['principal'],
          action: r.action,
          resource: r.resource,
          tier: r.tier,
          outcome: r.outcome,
          policy_id: r.policy_id,
        },
        threadId: r.thread_id,
        notebookId: r.notebook_id,
      })),
    };
  }
}

/* ---- Memory (unit tests) -------------------------------------------------- */

export class MemoryPermissionStore implements PermissionStore {
  readonly grants = new Map<string, Grant & { userId: string }>();
  readonly approvals = new Map<string, ApprovalRecord>();
  readonly decisions: Decision[] = [];
  /** RL7: the append-only record of every answer, oldest first. */
  readonly records: ApprovalAuditRecord[] = [];
  private n = 0;
  private id(prefix: string) {
    return `${prefix}_${String(++this.n).padStart(26, '0')}`;
  }
  now = () => Date.now();

  /** Write the record of an answer (mirrors PgPermissionStore: one per approval). */
  private record(
    a: ApprovalRecord,
    decision: ApprovalAuditRecord['decision'],
    by: string | null,
    surface: ApprovalSurface,
  ): void {
    if (this.records.some((x) => x.approval_id === a.id)) return;
    this.records.push({
      id: this.id('apv'),
      approval_id: a.id,
      run_id: a.run_id,
      thread_id: a.thread_id,
      decision,
      decided_by: by,
      surface,
      tool: a.tool,
      action: a.action,
      resource: a.resource,
      tier: a.tier,
      args_hash: a.args_hash,
      approved_args_hash: a.approved_args_hash,
      scope: a.decision_scope,
      at: new Date(this.now()).toISOString(),
    });
  }

  async forPrincipal(principal: string) {
    const now = this.now();
    return [...this.grants.values()]
      .filter(
        (g) =>
          g.principal === principal && !g.revoked_at && (!g.expires_at || Date.parse(g.expires_at) > now),
      )
      .map(grantToLike);
  }

  async createGrant(g: NewGrant, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const rec = {
      id: this.id('gnt'),
      userId: g.userId,
      principal: g.principal as Grant['principal'],
      action_pattern: g.actionPattern,
      resource_pattern: g.resourcePattern,
      effect: g.effect,
      scope: g.scope,
      scope_ref: g.scopeRef,
      expires_at: g.expiresAt,
      revoked_at: null,
      uses: 0,
      last_used_at: null,
      created_from_approval_id: g.fromApprovalId,
      created_at: new Date(this.now()).toISOString(),
    };
    this.grants.set(rec.id, rec);
    const { userId: _u, ...out } = rec;
    return out;
  }

  async listGrants() {
    return [...this.grants.values()].filter((g) => !g.revoked_at).map(({ userId: _u, ...g }) => g);
  }

  async revokeGrant(id: string) {
    const g = this.grants.get(id);
    if (!g || g.revoked_at) return false;
    g.revoked_at = new Date(this.now()).toISOString();
    return true;
  }

  async extendGrant(id: string, expiresAt: string | null, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const g = this.grants.get(id);
    if (!g || g.revoked_at) return undefined;
    g.expires_at = expiresAt;
    const { userId: _u, ...out } = g;
    return out;
  }

  async updateGrant(id: string, p: GrantPatch, owner: OwnerAction) {
    requireOwnerAction(owner, GRANT_OWNER);
    const g = this.grants.get(id);
    if (!g || g.revoked_at) return undefined;
    if (p.resourcePattern !== undefined) g.resource_pattern = p.resourcePattern;
    if (p.scope !== undefined) g.scope = p.scope;
    if ('scopeRef' in p) g.scope_ref = p.scopeRef ?? null;
    if ('expiresAt' in p) g.expires_at = p.expiresAt ?? null;
    const { userId: _u, ...out } = g;
    return out;
  }

  async restoreGrant(id: string, withinMs: number) {
    const g = this.grants.get(id);
    if (!g?.revoked_at || this.now() - Date.parse(g.revoked_at) > withinMs) return undefined;
    g.revoked_at = null;
    const { userId: _u, ...out } = g;
    return out;
  }

  async recordGrantUse(id: string) {
    const g = this.grants.get(id);
    if (g) {
      g.uses += 1;
      g.last_used_at = new Date(this.now()).toISOString();
    }
  }

  async createApproval(a: NewApproval) {
    const hash = a.argsHash ?? hashArgs(a.args);
    let why: ApprovalNoteKind | undefined;
    // Mirrors the unique index approvals_one_per_call, and PgPermissionStore's retiring of an approval
    // that was asked about other content, ran out unused, or whose call failed.
    for (const e of this.approvals.values()) {
      if (e.run_id !== a.runId || e.call_id !== a.callId) continue;
      const stale = staleAnswer(e, a, hash, this.now());
      if (stale === null) return structuredClone(e);
      why = stale === 'legacy' ? undefined : stale;
      if (e.status === 'pending') {
        e.status = 'cancelled';
        e.decided_at = new Date(this.now()).toISOString();
        this.record(e, 'cancelled', null, 'system');
      }
      e.call_id = `${e.call_id}~${e.id}`;
    }
    const rec: ApprovalRecord = {
      id: this.id('apr'),
      run_id: a.runId,
      step_seq: a.stepSeq,
      thread_id: a.threadId,
      call_id: a.callId,
      principal: a.principal,
      tool: a.tool,
      action: a.action,
      resource: a.resource,
      args: structuredClone(a.args),
      args_hash: hash,
      approved_args_hash: null,
      approved_args: null,
      similar: null,
      args_preview: a.argsPreview,
      suggestions: a.suggestions,
      tier: a.tier,
      status: 'pending',
      decision_scope: null,
      decision_pattern: null,
      reason: null,
      created_at: new Date(this.now()).toISOString(),
      expires_at: a.expiresAt ?? null,
      decided_at: null,
      ran_status: null,
      ran_at: null,
      result: null,
      note_kind: a.note ?? why ?? null,
      retry_of: a.retryOf ?? null,
      why: a.why ?? null,
      need_to_know: a.needToKnow ?? null,
    };
    this.approvals.set(rec.id, rec);
    return structuredClone(rec);
  }

  async markRan(id: string, status: RanStatus, result?: unknown) {
    const a = this.approvals.get(id);
    if (a?.status !== 'approved') return;
    a.ran_status = status;
    if (status === 'started') a.ran_at = new Date(this.now()).toISOString();
    else {
      a.ran_at ??= new Date(this.now()).toISOString();
      a.result = keepResult(result) ?? null;
    }
  }

  async ranBefore(q: Parameters<PermissionStore['ranBefore']>[0]) {
    return [...this.approvals.values()]
      .filter(
        (a) =>
          a.principal === q.principal &&
          a.tool === q.tool &&
          a.action === q.action &&
          a.resource === q.resource &&
          a.status === 'approved' &&
          a.approved_args_hash === q.argsHash &&
          a.ran_status !== null &&
          a.ran_at !== null &&
          Date.parse(a.ran_at) > q.since.getTime() &&
          (a.run_id === q.runId || (q.threadId !== null && a.thread_id === q.threadId)),
      )
      .sort((x, y) => Date.parse(y.ran_at ?? '') - Date.parse(x.ran_at ?? ''))
      .slice(0, 20)
      .map((a) => structuredClone(a));
  }

  async getApproval(id: string) {
    const a = this.approvals.get(id);
    return a ? structuredClone(a) : undefined;
  }

  async pendingApprovals() {
    return [...this.approvals.values()].filter((a) => a.status === 'pending').map((a) => structuredClone(a));
  }

  async approvalsForRun(runId: string) {
    return [...this.approvals.values()].filter((a) => a.run_id === runId).map((a) => structuredClone(a));
  }

  async expireDue(now: Date) {
    const out: ApprovalRecord[] = [];
    for (const a of this.approvals.values()) {
      if (a.status === 'pending' && a.expires_at && Date.parse(a.expires_at) <= now.getTime()) {
        a.status = 'expired';
        this.record(a, 'expired', null, 'timeout');
        out.push(structuredClone(a));
      }
    }
    return out;
  }

  async resolveApproval(id: string, r: Parameters<PermissionStore['resolveApproval']>[1]) {
    const a = this.approvals.get(id);
    if (a?.status !== 'pending') return false;
    a.status = r.status;
    a.decided_at = new Date(this.now()).toISOString();
    a.decision_scope = r.scope ?? null;
    a.decision_pattern = r.pattern ?? null;
    a.reason = r.reason ?? null;
    a.approved_args_hash = r.status === 'approved' ? (r.approvedArgsHash ?? null) : null;
    a.approved_args =
      r.status === 'approved' && r.approvedArgs !== undefined ? structuredClone(r.approvedArgs) : null;
    a.similar = r.status === 'approved' && r.similar ? structuredClone(r.similar) : null;
    this.record(a, r.status, r.decidedBy ?? null, r.surface ?? 'system');
    return true;
  }

  async cancelApprovalsForRun(runId: string) {
    const ids: string[] = [];
    for (const a of this.approvals.values()) {
      if (a.run_id === runId && a.status === 'pending') {
        a.status = 'cancelled';
        this.record(a, 'cancelled', null, 'system');
        ids.push(a.id);
      }
    }
    return ids;
  }

  async approvalRecords(q: { runId?: string; limit?: number } = {}) {
    return this.records
      .filter((x) => !q.runId || x.run_id === q.runId)
      .slice()
      .reverse()
      .slice(0, Math.min(500, Math.max(1, q.limit ?? 200)))
      .map((x) => structuredClone(x));
  }

  async recordDecision(d: NewDecision) {
    const rec: Decision = {
      id: this.id('dec'),
      at: new Date(this.now()).toISOString(),
      principal: d.principal as Decision['principal'],
      action: d.action,
      resource: d.resource,
      tier: d.tier,
      outcome: d.outcome,
      grant_id: d.grantId ?? null,
      approval_id: d.approvalId ?? null,
      policy_id: d.policyId ?? null,
      run_id: d.runId ?? null,
      trace_id: d.traceId,
      rung: d.rung ?? defaultRung(d),
      unjudged: d.unjudged ?? [],
    };
    this.decisions.unshift(rec);
    return rec;
  }

  async listDecisions(limit = 200) {
    return this.decisions.slice(0, limit);
  }

  async decisionsForRun(runId: string) {
    return this.decisions.filter((d) => d.run_id === runId).reverse();
  }

  /** Where a decision's run happened, for tests that replay a thread or notebook scope. */
  placeOf: (d: Decision) => { threadId: string | null; notebookId: string | null } = () => ({
    threadId: null,
    notebookId: null,
  });

  async decisionsSince(since: Date, max: number): Promise<ReplaySample> {
    const all = this.decisions.filter((d) => Date.parse(d.at) >= since.getTime());
    const step = sampleStep(all.length, max);
    return {
      total: all.length,
      step,
      rows: all.filter((_, i) => i % step === 0).map((decision) => ({ decision, ...this.placeOf(decision) })),
    };
  }
}
