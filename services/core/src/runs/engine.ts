/**
 * ------------------------------------------------------------------
 *  Title    |  Run engine: records and contracts
 *  Ref      |  DESIGN.md §5.5, §7.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Execute runs so that a crash, a restart or a pause for
 *           |  approval never loses or repeats work.
 *  How      |  - claim(): take a queued run with a lease (SELECT … FOR
 *           |    UPDATE SKIP LOCKED), renewed every 10 s (worker.ts).
 *           |  - a handler runs the whole run, saving its checkpoint at
 *           |    each boundary; side-effecting steps (tool calls) are
 *           |    recorded in run_steps under a deterministic key and
 *           |    replayed from there, never executed twice.
 *           |  - a step that needs a person returns `pause`: the run
 *           |    moves to waiting_approval and releases its lease.
 *           |  - the sweeper reclaims runs whose lease lapsed.
 *           |  - every status write is a compare-and-set on the status
 *           |    (and lease owner) the writer last saw, so a cancel, a
 *           |    sweep and a worker can never overwrite each other.
 * ------------------------------------------------------------------
 */

import { AncileError, type Interruption, type RunEffect, type RunStatus } from '@nvx/contracts';
import type { RunEventLog } from './events';
import { type RunEventKind, transition } from './machine';

export type RunKind =
  | 'chat_turn'
  | 'agent'
  | 'research'
  | 'factcheck'
  | 'automation'
  | 'diagnostic'
  | 'flow_try'
  | 'claude_code'
  | 'engine';

export interface RunRecord {
  id: string;
  kind: RunKind;
  status: RunStatus;
  attempt: number;
  stepCursor: number;
  checkpoint: unknown;
  traceId: string;
  threadId: string | null;
  messageId: string | null;
  error?: unknown;
  /** The worker holding the lease while running; null otherwise. */
  leaseOwner?: string | null;
  /**
   * HD1: the fencing number. Every claim adds one, and the claiming worker names it on every write to the
   * run, its steps and its events, so a worker whose lease was taken is refused even if the same process took
   * the run back.
   */
  fence?: number;
  /** RL8: why an interrupted run stopped, and what it had already caused. Null otherwise. */
  interruption?: Interruption | null;
  /** RL7: the watchdog saw no progress for longer than this kind of run is given. */
  stalledAt?: string | null;
  /** RL7: the person chose to wait; the watchdog looks again after this. */
  stallWaitUntil?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type StepStatus = 'in_progress' | 'waiting' | 'succeeded' | 'failed' | 'skipped' | 'uncertain';

export interface StepRecord {
  runId: string;
  seq: number;
  kind: string;
  idempotencyKey: string;
  status: StepStatus;
  input: unknown;
  output: unknown;
  /** R1: run, tool, canonical arguments and occurrence (runs/callKey.ts); unique per run. */
  callKey?: string | null;
}

/** What a writer expects the stored run to still be; save() writes nothing otherwise. */
export interface Expected {
  status: RunStatus;
  /** string: the lease must be this owner's; null: no owner; omitted: not checked. */
  owner?: string | null;
  /** The lease must have lapsed before this instant (the sweeper). */
  leaseExpiredBy?: Date;
  /** The fencing number the writer claimed the run with; a run claimed since by anyone is refused. */
  fence?: number;
}

export type NewRun = Pick<RunRecord, 'id' | 'kind' | 'traceId' | 'threadId' | 'messageId' | 'checkpoint'>;

export interface RunStore {
  create(run: NewRun): Promise<RunRecord>;
  get(id: string): Promise<RunRecord | undefined>;
  /** Claim one queued run for this worker; null when none. */
  claim(owner: string, leaseMs: number): Promise<RunRecord | null>;
  /** Up to `n` queued runs in one statement, oldest first (a burst is not claimed one round trip at a time). */
  claimMany?(owner: string, leaseMs: number, n: number): Promise<RunRecord[]>;
  /**
   * Is any run queued? A read. The worker asks this before it claims, because a claim that finds nothing
   * is still an UPDATE statement, and an idle Core must send the database no writes (EF1).
   */
  hasQueued?(): Promise<boolean>;
  renew(id: string, owner: string, leaseMs: number, fence?: number): Promise<boolean>;
  /**
   * Persist status, attempt, cursor, checkpoint and error, but only while the
   * stored run still matches `expected` (compare-and-set). Clears the lease
   * when the run leaves `running`. False means someone else moved the run
   * first (a cancel, the sweeper, another worker): the caller has lost it.
   */
  save(run: RunRecord, expected: Expected): Promise<boolean>;
  /** Runs whose lease lapsed while running. */
  expiredLeases(now: Date): Promise<RunRecord[]>;
  /** Non-terminal runs in a thread, newest first. */
  activeForThread(threadId: string): Promise<RunRecord[]>;
  /** RL1b: every non-terminal run in the workspace, oldest first (Stop everything). */
  allActive?(): Promise<RunRecord[]>;
  /** Every run in a thread of one kind, oldest first. */
  forThread(threadId: string, kind: RunKind): Promise<RunRecord[]>;
  /** Runs in one status, oldest first (the reconciler). */
  withStatus(status: RunStatus, limit?: number): Promise<RunRecord[]>;
  /** RL8: the runs in a thread that were interrupted and wait for a person, newest first. */
  interruptedForThread?(threadId: string): Promise<RunRecord[]>;
  step(runId: string, seq: number): Promise<StepRecord | undefined>;
  /** R1: the run's step with this call key, at whatever number it was recorded. */
  stepByCallKey?(runId: string, key: string): Promise<StepRecord | undefined>;
  /**
   * Record a step. With `fence`, only while the run is still the one that fence was claimed for: a worker
   * whose lease was taken gets RunOwnershipLost and nothing is written.
   */
  putStep(step: StepRecord, fence?: number): Promise<void>;
  /** HD1: of these claims, the ones still held (running, same owner, same fence). One read, however many. */
  owned?(claims: readonly { id: string; owner: string; fence: number }[]): Promise<Set<string>>;
  /**
   * RL7: set (a time) or clear (null) the watchdog's mark on a run this worker holds. False when the run is
   * no longer this worker's.
   */
  markStalled?(
    id: string,
    claim: { owner: string; fence: number },
    stalledAt: Date | null,
    waitUntil?: Date | null,
  ): Promise<boolean>;
}

/** What a handler returns when it stops running. */
export type RunOutcome =
  | { kind: 'done' }
  | { kind: 'pause'; reason: 'approval' | 'compute'; checkpoint: unknown }
  | { kind: 'failed'; error: { code: string; title: string; hint: string } }
  | { kind: 'cancelled' };

/** RL8: what a run had already caused, as far as its handler can tell from its own records. */
export type EffectsOf = (run: RunRecord) => Promise<{ effects: RunEffect[]; total: number }>;

/**
 * QF14: a whole-state write (a file) that may run again after a crash only when nothing else changed the state.
 * `snapshot` is recorded with the step before it runs; on resume the step runs again only if `unchanged` says the
 * state still equals that record, is skipped if `alreadyDone` finds its effect in place, and is otherwise uncertain.
 */
export interface StepGuard {
  snapshot(): Promise<string>;
  unchanged(recorded: string): Promise<boolean>;
  /** The step's result when its effect is already in place, else undefined. */
  alreadyDone(): Promise<unknown>;
}

export interface RunContext {
  run: RunRecord;
  events: RunEventLog;
  signal: AbortSignal;
  /** Persist progress so a restart resumes from here. */
  checkpoint(state: unknown): Promise<void>;
  /**
   * A recorded side effect: replays its output if this key already succeeded.
   * A step left in progress by a crash is not run again unless `rerunnable`
   * (a read); it is marked uncertain and StepUncertain is thrown instead.
   * With `bindInput`, a saved output is replayed only for the input it was
   * saved for: another input under the same key is StepChanged, and nothing runs.
   * R1: with `callKey` (run, tool, canonical arguments, occurrence), a step
   * recorded under the same key at another number (a retry that numbered
   * its steps differently) is never run again: unless `rerunnable`, it is
   * StepUncertain, and the person decides.
   */
  once<T>(
    seq: number,
    kind: string,
    input: unknown,
    effect: () => Promise<T>,
    opts?: { rerunnable?: boolean; bindInput?: boolean; callKey?: string; guard?: StepGuard },
  ): Promise<T>;
}

export interface RunHandler {
  execute(ctx: RunContext): Promise<RunOutcome>;
  /**
   * RL8: what the run had already caused (files written, messages sent, approved tool calls). A handler that
   * answers this opts in to the interruption rule: when its run's lease ends while it is working, a run with
   * nothing caused retries once by itself, and any other waits as Interrupted for a person. A handler that
   * does not answer keeps the older rule (put back in the queue, up to five times).
   */
  effects?: EffectsOf;
  /** RL8: a run was marked Interrupted (it has `interruption`): tidy what the person sees (the half-written message). */
  interrupted?(run: RunRecord): Promise<void>;
  /** Tidy up when a run is cancelled while it is not executing (queued or waiting). */
  cancelled?(run: RunRecord): Promise<void>;
  /** Tidy up when a run fails without its handler (the sweeper gave up on it). */
  failed?(run: RunRecord, error: RunError): Promise<void>;
}

export interface RunError {
  code: string;
  title: string;
  hint: string;
}

/** This worker no longer owns the run (lease lost, cancelled elsewhere): stop without writing. */
export class RunOwnershipLost extends Error {
  constructor(readonly runId: string) {
    super(`run ${runId} is no longer owned by this worker`);
    this.name = 'RunOwnershipLost';
  }
}

/** A saved step is for another call than the one now asking for it (a step number reused for other input). */
export class StepChanged extends AncileError {
  constructor(
    readonly runId: string,
    readonly seq: number,
  ) {
    super({
      code: 'run.step_changed',
      title: 'A saved step belongs to a different call',
      hint: 'Nothing was run. Ask for it again if it is still needed.',
      status: 409,
      errorClass: 'permanent',
      context: { run_id: runId, seq },
    });
  }
}

/** A side effect may or may not have happened before a restart (DESIGN.md §5.5). */
export class StepUncertain extends AncileError {
  constructor(
    readonly runId: string,
    readonly seq: number,
  ) {
    super({
      code: 'run.step_uncertain',
      title: 'A tool may or may not have run before a restart',
      hint: 'Check the result, then ask again if it is needed.',
      status: 409,
      errorClass: 'permanent',
      context: { run_id: runId, seq },
    });
  }
}

export function applyEvent(run: RunRecord, event: RunEventKind): RunRecord {
  const next = transition({ status: run.status, attempt: run.attempt }, event);
  return { ...run, status: next.status, attempt: next.attempt };
}

/** Deterministic idempotency key: the same step of the same run is the same key forever. */
export function stepKey(runId: string, seq: number): string {
  return `${runId}:${seq}`;
}

export const LEASE_MS = 30_000;
export const RENEW_EVERY_MS = 10_000;

export const GAVE_UP: RunError = {
  code: 'run.crashed',
  title: 'This run stopped unexpectedly',
  hint: 'It stopped its worker several times, so Ancile gave up. Try again; the trace has the details.',
};

export interface SweepResult {
  /** Back in the queue. */
  requeued: string[];
  /** Out of attempts: failed, still to be finalised (see RunWorker). */
  failed: RunRecord[];
  /** RL8: waiting for a person ("Retry after review"), with what they had already caused. */
  interrupted: RunRecord[];
}

/** RL8: what a sweep needs to know to tell a run that can safely start again from one that must wait. */
export interface SweepPolicy {
  /** The handler's `effects` for a kind of run, when it has one. Without one the older rule applies. */
  effectsOf?: (kind: RunKind) => EffectsOf | undefined;
  /** How many times a run that has caused nothing is put back by itself. Default once. */
  selfRetries?: number;
  /**
   * SB16: asked before Core puts a run back in the queue by itself. Returns how many differences the resume
   * check found (0 = none, put it back). Above 0 the run stays interrupted, with its lines, for a person.
   * If it throws, the run is left for the next sweep: a question that could not be asked is never a pass.
   */
  beforeRequeue?: (run: RunRecord) => Promise<number>;
}

/** A run that lost its lease and had caused nothing, and has not retried yet, is simply tried again. */
export const SELF_RETRIES = 1;

/** The most effects a record lists (the contract's cap); `effects_total` says how many there were. */
const LISTED_EFFECTS = 50;

/**
 * Reclaim runs whose worker died. Called on boot and every half minute.
 * Each write is a compare-and-set on the stale lease, so a worker that
 * renews in the meantime keeps its run.
 *
 * RL8: for a kind of run whose handler can say what a run had already caused, a run that caused nothing
 * and has not retried yet goes back in the queue, once; any other is Interrupted and waits for a person.
 * A kind with no such handler goes back in the queue, as before, up to five times. A run whose effects
 * cannot be read now is left for the next sweep: guessing "nothing" could repeat something.
 */
export async function sweep(
  store: RunStore,
  now = new Date(),
  policy: SweepPolicy = {},
): Promise<SweepResult> {
  const out: SweepResult = { requeued: [], failed: [], interrupted: [] };
  for (const run of await store.expiredLeases(now)) {
    const effectsOf = policy.effectsOf?.(run.kind);
    let next: RunRecord;
    if (effectsOf) {
      let seen: Awaited<ReturnType<EffectsOf>>;
      try {
        seen = await effectsOf(run);
      } catch {
        continue;
      }
      let held = 0;
      const again = seen.total === 0 && run.attempt < (policy.selfRetries ?? SELF_RETRIES);
      if (again && policy.beforeRequeue) {
        try {
          held = await policy.beforeRequeue(run);
        } catch {
          continue;
        }
      }
      if (again && held === 0) {
        next = applyEvent(run, 'lease_expired');
      } else {
        next = {
          ...applyEvent(run, 'interrupt'),
          interruption: {
            at: now.toISOString(),
            reason: 'lease_lost',
            attempts: run.attempt,
            effects: seen.effects.slice(0, LISTED_EFFECTS),
            effects_total: seen.total,
            ...(held > 0 && { held }),
          },
        };
      }
    } else {
      next = applyEvent(run, 'lease_expired');
      if (next.status !== 'failed' && policy.beforeRequeue) {
        let held = 0;
        try {
          held = await policy.beforeRequeue(run);
        } catch {
          continue;
        }
        if (held > 0)
          next = {
            ...applyEvent(run, 'interrupt'),
            interruption: {
              at: now.toISOString(),
              reason: 'lease_lost',
              attempts: run.attempt,
              effects: [],
              effects_total: 0,
              held,
            },
          };
      }
      if (next.status === 'failed') next = { ...next, error: GAVE_UP };
    }
    const won = await store.save(next, {
      status: 'running',
      owner: run.leaseOwner ?? null,
      leaseExpiredBy: now,
    });
    if (!won) continue;
    if (next.status === 'failed') out.failed.push(next);
    else if (next.status === 'interrupted') out.interrupted.push(next);
    else out.requeued.push(run.id);
  }
  return out;
}
