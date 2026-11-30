/**
 * ------------------------------------------------------------------
 *  Title    |  Run stores
 *  Ref      |  DESIGN.md §7.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Where runs and their recorded steps live. PgRunStore is
 *           |  the real one; MemoryRunStore has the same semantics for
 *           |  unit tests (one claimer at a time, leases by clock).
 *  How      |  claim() is one UPDATE over a SKIP LOCKED subselect, so
 *           |  two workers can never take the same run. save() is a
 *           |  compare-and-set on the status (and lease) the writer saw,
 *           |  and clears the lease whenever the run leaves `running`.
 *           |  A thread has at most one live run: a partial unique index
 *           |  (0002_run_safety.sql) that create() turns into
 *           |  run.already_running. The memory store checks the same.
 * ------------------------------------------------------------------
 */

import { AncileError, type Interruption, type RunStatus } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { pgSafe } from '../db/json';
import {
  type Expected,
  type NewRun,
  type RunKind,
  RunOwnershipLost,
  type RunRecord,
  type RunStore,
  type StepRecord,
} from './engine';
import type { RunLedgerHook } from './ledger';

interface RunRow {
  id: string;
  kind: RunKind;
  status: RunStatus;
  attempt: number;
  step_cursor: number;
  checkpoint: unknown;
  trace_id: string;
  thread_id: string | null;
  message_id: string | null;
  error: unknown;
  lease_owner: string | null;
  /** bigint: postgres.js hands it back as text. */
  fence: string | number;
  interruption: Interruption | null;
  stalled_at: Date | null;
  stall_wait_until: Date | null;
  created_at: Date;
  updated_at: Date;
}

const fromRow = (r: RunRow): RunRecord => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  attempt: r.attempt,
  stepCursor: r.step_cursor,
  checkpoint: r.checkpoint,
  traceId: r.trace_id,
  threadId: r.thread_id,
  messageId: r.message_id,
  error: r.error,
  leaseOwner: r.lease_owner,
  fence: Number(r.fence),
  interruption: r.interruption,
  stalledAt: r.stalled_at ? r.stalled_at.toISOString() : null,
  stallWaitUntil: r.stall_wait_until ? r.stall_wait_until.toISOString() : null,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

/** The thread already has a live run: one at a time, enforced by the store. */
export function alreadyRunning(runId?: string): AncileError {
  return new AncileError({
    code: 'run.already_running',
    title: 'This thread is already answering',
    hint: 'Wait for it, or stop it first.',
    status: 409,
    errorClass: 'permanent',
    ...(runId && { context: { run_id: runId } }),
  });
}

const ACTIVE = ['queued', 'running', 'waiting_approval', 'waiting_compute'] as const;
/** A run that holds its thread: the same statuses as the partial unique index (an interrupted run does not). */
const LIVE: ReadonlySet<RunStatus> = new Set(ACTIVE);

export class PgRunStore implements RunStore {
  /**
   * `ledger` (RL1a): written inside the transaction of every write that makes, claims or moves a run, so the
   * ledger row and the run never disagree. Absent, the store is what it was.
   */
  constructor(
    private readonly sql: Sql,
    private readonly ledger?: RunLedgerHook<Sql>,
  ) {}

  /** Run `write`, and when there is a ledger, in a transaction it can join. */
  private async withLedger<T>(write: (q: Sql) => Promise<T>): Promise<T> {
    if (!this.ledger) return write(this.sql);
    return (await this.sql.begin((tx) => write(tx as unknown as Sql))) as T;
  }

  async create(run: NewRun): Promise<RunRecord> {
    try {
      const made = await this.withLedger(async (q) => {
        const rows = await q<RunRow[]>`
          insert into core.runs (id, kind, thread_id, message_id, status, checkpoint, trace_id)
          values (${run.id}, ${run.kind}, ${run.threadId}, ${run.messageId}, 'queued', ${q.json(pgSafe(run.checkpoint) as never)}, ${run.traceId})
          returning *`;
        const row = fromRow(rows[0] as RunRow);
        await this.ledger?.created(q, row);
        return row;
      });
      this.ledger?.announce([made]);
      return made;
    } catch (err) {
      const e = err as { code?: string; constraint_name?: string };
      if (e.code === '23505' && e.constraint_name === 'runs_one_active_per_thread') {
        const live = run.threadId ? (await this.activeForThread(run.threadId))[0] : undefined;
        throw alreadyRunning(live?.id);
      }
      throw err;
    }
  }

  async get(id: string): Promise<RunRecord | undefined> {
    const rows = await this.sql<RunRow[]>`select * from core.runs where id = ${id}`;
    return rows[0] ? fromRow(rows[0]) : undefined;
  }

  async claim(owner: string, leaseMs: number): Promise<RunRecord | null> {
    const claimed = await this.withLedger(async (q) => {
      const rows = await q<RunRow[]>`
        update core.runs set status = 'running', lease_owner = ${owner}, fence = fence + 1,
          lease_until = now() + ${leaseMs} * interval '1 millisecond', updated_at = now()
        where id = (
          select id from core.runs where status = 'queued'
          order by created_at for update skip locked limit 1
        )
        returning *`;
      const got = rows[0] ? fromRow(rows[0]) : null;
      if (got) await this.ledger?.claimed(q, [got]);
      return got;
    });
    if (claimed) this.ledger?.announce([claimed]);
    return claimed;
  }

  async hasQueued(): Promise<boolean> {
    const [row] = await this.sql<{ queued: boolean }[]>`
      select exists (select 1 from core.runs where status = 'queued') as queued`;
    return row?.queued === true;
  }

  async claimMany(owner: string, leaseMs: number, n: number): Promise<RunRecord[]> {
    const claimed = await this.withLedger(async (q) => {
      const rows = await q<RunRow[]>`
        update core.runs set status = 'running', lease_owner = ${owner}, fence = fence + 1,
          lease_until = now() + ${leaseMs} * interval '1 millisecond', updated_at = now()
        where id in (
          select id from core.runs where status = 'queued'
          order by created_at, id for update skip locked limit ${n}
        )
        returning *`;
      // Oldest first; runs made in the same instant keep their (monotonic) id order.
      const got = rows
        .map(fromRow)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
      if (got.length) await this.ledger?.claimed(q, got);
      return got;
    });
    if (claimed.length) this.ledger?.announce(claimed);
    return claimed;
  }

  async renew(id: string, owner: string, leaseMs: number, fence?: number): Promise<boolean> {
    const rows = await this.sql`
      update core.runs set lease_until = now() + ${leaseMs} * interval '1 millisecond'
      where id = ${id} and lease_owner = ${owner} and status = 'running'
        and (${fence ?? null}::bigint is null or fence = ${fence ?? null}::bigint)
      returning id`;
    return rows.length > 0;
  }

  async save(run: RunRecord, expected: Expected): Promise<boolean> {
    const keepLease = run.status === 'running';
    const checkOwner = expected.owner !== undefined;
    const owner = expected.owner ?? null;
    const expiredBy = expected.leaseExpiredBy?.toISOString() ?? null;
    const fence = expected.fence ?? null;
    const setInterruption = run.interruption !== undefined && run.interruption !== null;
    const update = (q: Sql) => q`
      update core.runs set status = ${run.status}, attempt = ${run.attempt}, step_cursor = ${run.stepCursor},
        checkpoint = ${q.json(pgSafe(run.checkpoint ?? null) as never)},
        error = ${run.error === undefined || run.error === null ? null : q.json(pgSafe(run.error) as never)},
        interruption = case when ${setInterruption} then ${q.json(pgSafe(run.interruption ?? null) as never)} else interruption end,
        lease_owner = case when ${keepLease} then lease_owner else null end,
        lease_until = case when ${keepLease} then lease_until else null end,
        stalled_at = case when ${keepLease} then stalled_at else null end,
        stall_wait_until = case when ${keepLease} then stall_wait_until else null end,
        updated_at = now()
      where id = ${run.id} and status = ${expected.status}
        and (not ${checkOwner} or lease_owner is not distinct from ${owner}::text)
        and (${expiredBy}::timestamptz is null or lease_until is null or lease_until < ${expiredBy}::timestamptz)
        and (${fence}::bigint is null or fence = ${fence}::bigint)
      returning id`;
    const rows = await this.guardUnique(
      this.withLedger(async (q) => {
        const won = await update(q);
        if (won.length) await this.ledger?.moved(q, run);
        return won;
      }),
      run.threadId,
    );
    // A checkpoint save of a run that is still running moves nothing the ledger shows.
    if (rows.length && run.status !== expected.status) this.ledger?.announce([run]);
    return rows.length > 0;
  }

  /** An interrupted run put back in the queue while its thread has another live run: the one-live-run rule, in words. */
  private async guardUnique<T>(query: PromiseLike<T>, threadId: string | null): Promise<T> {
    try {
      return await query;
    } catch (err) {
      const e = err as { code?: string; constraint_name?: string };
      if (e.code === '23505' && e.constraint_name === 'runs_one_active_per_thread') {
        const live = threadId ? (await this.activeForThread(threadId))[0] : undefined;
        throw alreadyRunning(live?.id);
      }
      throw err;
    }
  }

  async owned(claims: readonly { id: string; owner: string; fence: number }[]): Promise<Set<string>> {
    if (!claims.length) return new Set();
    const rows = await this.sql<{ id: string }[]>`
      select r.id from core.runs r
      join unnest(${this.sql.array(claims.map((c) => c.id))}::text[], ${this.sql.array(claims.map((c) => c.owner))}::text[],
        ${this.sql.array(claims.map((c) => String(c.fence)))}::text[]) as c(id, owner, fence) on r.id = c.id
      where r.status = 'running' and r.lease_owner = c.owner and r.fence = c.fence::bigint`;
    return new Set(rows.map((r) => r.id));
  }

  async markStalled(
    id: string,
    claim: { owner: string; fence: number },
    stalledAt: Date | null,
    waitUntil: Date | null = null,
  ): Promise<boolean> {
    const rows = await this.sql`
      update core.runs set stalled_at = ${stalledAt?.toISOString() ?? null}::timestamptz,
        stall_wait_until = ${waitUntil?.toISOString() ?? null}::timestamptz
      where id = ${id} and status = 'running' and lease_owner = ${claim.owner} and fence = ${String(claim.fence)}::bigint
      returning id`;
    return rows.length > 0;
  }

  async interruptedForThread(threadId: string): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where thread_id = ${threadId} and status = 'interrupted' order by updated_at desc`;
    return rows.map(fromRow);
  }

  async expiredLeases(now: Date): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where status = 'running' and (lease_until is null or lease_until < ${now.toISOString()}::timestamptz)`;
    return rows.map(fromRow);
  }

  async activeForThread(threadId: string): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where thread_id = ${threadId}
        and status in ${this.sql(ACTIVE)}
      order by created_at desc`;
    return rows.map(fromRow);
  }

  async allActive(): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where status in ${this.sql(ACTIVE)} order by created_at, id`;
    return rows.map(fromRow);
  }

  async forThread(threadId: string, kind: RunKind): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where thread_id = ${threadId} and kind = ${kind} order by created_at, id`;
    return rows.map(fromRow);
  }

  async withStatus(status: RunStatus, limit = 200): Promise<RunRecord[]> {
    const rows = await this.sql<RunRow[]>`
      select * from core.runs where status = ${status} order by updated_at limit ${limit}`;
    return rows.map(fromRow);
  }

  async step(runId: string, seq: number): Promise<StepRecord | undefined> {
    const rows = await this.sql<
      {
        seq: number;
        kind: string;
        idempotency_key: string;
        status: StepRecord['status'];
        input: unknown;
        output: unknown;
        call_key: string | null;
      }[]
    >`
      select seq, kind, idempotency_key, status, input, output, call_key from core.run_steps where run_id = ${runId} and seq = ${seq}`;
    const r = rows[0];
    return r
      ? {
          runId,
          seq: r.seq,
          kind: r.kind,
          idempotencyKey: r.idempotency_key,
          status: r.status,
          input: r.input,
          output: r.output,
          callKey: r.call_key,
        }
      : undefined;
  }

  async stepByCallKey(runId: string, key: string): Promise<StepRecord | undefined> {
    const rows = await this.sql<
      {
        seq: number;
        kind: string;
        idempotency_key: string;
        status: StepRecord['status'];
        input: unknown;
        output: unknown;
      }[]
    >`
      select seq, kind, idempotency_key, status, input, output from core.run_steps
      where run_id = ${runId} and call_key = ${key}`;
    const r = rows[0];
    return r
      ? {
          runId,
          seq: r.seq,
          kind: r.kind,
          idempotencyKey: r.idempotency_key,
          status: r.status,
          input: r.input,
          output: r.output,
          callKey: key,
        }
      : undefined;
  }

  async putStep(s: StepRecord, fence?: number): Promise<void> {
    const done = s.status !== 'in_progress' && s.status !== 'waiting';
    // With a fence the row is written only while the run is still the one that fence was claimed for, in the
    // same statement: a worker whose lease was taken cannot slip a step in between a check and a write.
    const rows = await this.sql`
      insert into core.run_steps (id, run_id, seq, kind, idempotency_key, status, input, output, ended_at, call_key)
      select ${`stp_${ulid()}`}, ${s.runId}, ${s.seq}, ${s.kind}, ${s.idempotencyKey}, ${s.status},
        ${this.sql.json(pgSafe(s.input ?? null) as never)}, ${this.sql.json(pgSafe(s.output ?? null) as never)}, ${done ? new Date().toISOString() : null}::timestamptz,
        ${s.callKey ?? null}
      where ${fence ?? null}::bigint is null
        or exists (select 1 from core.runs where id = ${s.runId} and fence = ${fence ?? null}::bigint and status = 'running')
      on conflict (run_id, seq) do update set status = excluded.status, output = excluded.output, ended_at = excluded.ended_at,
        call_key = coalesce(core.run_steps.call_key, excluded.call_key)
      returning id`;
    if (rows.length === 0) throw new RunOwnershipLost(s.runId);
  }
}

type MemoryRun = RunRecord & { leaseOwner: string | null; leaseUntil: number | null };

export class MemoryRunStore implements RunStore {
  readonly runs = new Map<string, MemoryRun>();
  readonly steps = new Map<string, StepRecord>();
  now = () => Date.now();
  /** RL1a: a ledger to tell about every move, as PgRunStore does inside its transactions. */
  ledger?: RunLedgerHook<void>;

  async create(run: NewRun): Promise<RunRecord> {
    // Mirrors the partial unique index runs_one_active_per_thread.
    for (const r of this.runs.values())
      if (run.threadId && r.threadId === run.threadId && LIVE.has(r.status)) throw alreadyRunning(r.id);
    const at = new Date(this.now()).toISOString();
    const rec: MemoryRun = {
      ...run,
      checkpoint: structuredClone(run.checkpoint),
      status: 'queued' as const,
      attempt: 0,
      stepCursor: 0,
      leaseOwner: null,
      leaseUntil: null,
      fence: 0,
      interruption: null,
      stalledAt: null,
      stallWaitUntil: null,
      createdAt: at,
      updatedAt: at,
    };
    this.runs.set(run.id, rec);
    if (this.ledger) await this.ledger.created(undefined, { ...rec });
    this.ledger?.announce([{ ...rec }]);
    return { ...rec };
  }

  async get(id: string) {
    const r = this.runs.get(id);
    return r ? { ...r } : undefined;
  }

  async claim(owner: string, leaseMs: number) {
    for (const r of this.runs.values()) {
      if (r.status !== 'queued') continue;
      Object.assign(r, {
        status: 'running',
        leaseOwner: owner,
        leaseUntil: this.now() + leaseMs,
        fence: (r.fence ?? 0) + 1,
      });
      if (this.ledger) await this.ledger.claimed(undefined, [{ ...r }]);
      this.ledger?.announce([{ ...r }]);
      return { ...r };
    }
    return null;
  }

  async hasQueued() {
    for (const r of this.runs.values()) if (r.status === 'queued') return true;
    return false;
  }

  async claimMany(owner: string, leaseMs: number, n: number) {
    const out: RunRecord[] = [];
    for (let i = 0; i < n; i++) {
      const r = await this.claim(owner, leaseMs);
      if (!r) break;
      out.push(r);
    }
    return out;
  }

  async renew(id: string, owner: string, leaseMs: number, fence?: number) {
    const r = this.runs.get(id);
    if (!r || r.leaseOwner !== owner || r.status !== 'running') return false;
    if (fence !== undefined && r.fence !== fence) return false;
    r.leaseUntil = this.now() + leaseMs;
    return true;
  }

  async save(run: RunRecord, expected: Expected) {
    const r = this.runs.get(run.id);
    if (!r || r.status !== expected.status) return false;
    if (expected.owner !== undefined && r.leaseOwner !== expected.owner) return false;
    if (expected.leaseExpiredBy && r.leaseUntil !== null && r.leaseUntil >= expected.leaseExpiredBy.getTime())
      return false;
    if (expected.fence !== undefined && r.fence !== expected.fence) return false;
    // Mirrors the partial unique index: an interrupted run put back in the queue needs the thread free.
    if (r.threadId && LIVE.has(run.status) && !LIVE.has(r.status))
      for (const other of this.runs.values())
        if (other.id !== r.id && other.threadId === r.threadId && LIVE.has(other.status))
          throw alreadyRunning(other.id);
    const keep = run.status === 'running';
    // The store's own fence and watchdog marks are never taken from the caller's copy of the run.
    const {
      leaseOwner: _o,
      fence: _f,
      stalledAt: _s,
      stallWaitUntil: _w,
      interruption,
      ...fields
    } = run as MemoryRun;
    const { leaseUntil: _u, ...rest } = fields as Partial<MemoryRun>;
    Object.assign(r, structuredClone(rest), {
      ...(interruption ? { interruption: structuredClone(interruption) } : {}),
      leaseOwner: keep ? r.leaseOwner : null,
      leaseUntil: keep ? r.leaseUntil : null,
      ...(keep ? {} : { stalledAt: null, stallWaitUntil: null }),
      updatedAt: new Date(this.now()).toISOString(),
    });
    if (this.ledger) await this.ledger.moved(undefined, { ...r });
    if (run.status !== expected.status) this.ledger?.announce([{ ...r }]);
    return true;
  }

  async owned(claims: readonly { id: string; owner: string; fence: number }[]) {
    return new Set(
      claims
        .filter((c) => {
          const r = this.runs.get(c.id);
          return r?.status === 'running' && r.leaseOwner === c.owner && r.fence === c.fence;
        })
        .map((c) => c.id),
    );
  }

  async markStalled(
    id: string,
    claim: { owner: string; fence: number },
    stalledAt: Date | null,
    waitUntil: Date | null = null,
  ) {
    const r = this.runs.get(id);
    if (r?.status !== 'running' || r.leaseOwner !== claim.owner || r.fence !== claim.fence) return false;
    r.stalledAt = stalledAt ? stalledAt.toISOString() : null;
    r.stallWaitUntil = waitUntil ? waitUntil.toISOString() : null;
    return true;
  }

  async interruptedForThread(threadId: string) {
    return [...this.runs.values()]
      .filter((r) => r.threadId === threadId && r.status === 'interrupted')
      .reverse()
      .map((r) => ({ ...r }));
  }

  async expiredLeases(now: Date) {
    return [...this.runs.values()]
      .filter((r) => r.status === 'running' && (r.leaseUntil === null || r.leaseUntil < now.getTime()))
      .map((r) => ({ ...r }));
  }

  async activeForThread(threadId: string) {
    return [...this.runs.values()]
      .filter((r) => r.threadId === threadId && LIVE.has(r.status))
      .reverse()
      .map((r) => ({ ...r }));
  }

  async allActive() {
    return [...this.runs.values()].filter((r) => LIVE.has(r.status)).map((r) => ({ ...r }));
  }

  async forThread(threadId: string, kind: RunKind) {
    return [...this.runs.values()]
      .filter((r) => r.threadId === threadId && r.kind === kind)
      .map((r) => ({ ...r }));
  }

  async withStatus(status: RunStatus, limit = 200) {
    return [...this.runs.values()]
      .filter((r) => r.status === status)
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async step(runId: string, seq: number) {
    return this.steps.get(`${runId}:${seq}`);
  }

  async stepByCallKey(runId: string, key: string) {
    for (const s of this.steps.values()) if (s.runId === runId && s.callKey === key) return { ...s };
    return undefined;
  }

  async putStep(s: StepRecord, fence?: number) {
    // Mirrors PgRunStore: with a fence, only while the run is still the one that fence was claimed for.
    if (fence !== undefined) {
      const r = this.runs.get(s.runId);
      if (r?.status !== 'running' || r.fence !== fence) throw new RunOwnershipLost(s.runId);
    }
    const had = this.steps.get(`${s.runId}:${s.seq}`);
    this.steps.set(`${s.runId}:${s.seq}`, { ...s, callKey: had?.callKey ?? s.callKey ?? null });
  }
}
