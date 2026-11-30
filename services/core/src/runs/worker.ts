/**
 * ------------------------------------------------------------------
 *  Title    |  Run worker
 *  Ref      |  DESIGN.md §7.5 · 0.2.0 rows HD1, RL8, RL7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Pick up queued runs, execute them under a lease, and
 *           |  turn whatever happens (done, paused for a person,
 *           |  failed, cancelled, crashed) into exactly one legal state
 *           |  transition, announced on the run's stream and globally.
 *  How      |  kick() claims immediately when a run is queued; a slow
 *           |  poll (every 30 s, and only a read while nothing waits)
 *           |  catches anything else (a run another Core released).
 *           |  Each executing run renews its lease every 10 s; the
 *           |  sweeper puts lapsed leases back in the queue, so a
 *           |  killed process loses nothing.
 *           |  Every status write is a compare-and-set (RunStore.save):
 *           |  a worker that loses the race (a cancel, the sweeper)
 *           |  stops instead of overwriting. An answer that arrives
 *           |  while the run is still saving its pause is remembered
 *           |  and applied as soon as the pause is saved; the
 *           |  reconcile hook is the backstop for anything missed.
 *           |  After the computer sleeps every lease looks lapsed:
 *           |  wake() (system/wake.ts), or a sweeper beat that comes
 *           |  far too late, renews this worker's own runs first, then
 *           |  sweeps, so runs carry on rather than starting again.
 *           |
 *           |  HD1, fencing: every claim adds one to the run's fence
 *           |  and the worker writes with the number it claimed with,
 *           |  to the run, to its steps and (in the process) to its
 *           |  events, so a worker whose lease was taken is refused,
 *           |  even when the same process took the run back.
 *           |  HD1, one second: while any run is executing, a watch
 *           |  beat (500 ms) asks the store in one read which of this
 *           |  worker's runs it still holds, and aborts the ones it
 *           |  does not; the sweeper aborts the ones it takes itself
 *           |  at once. Permission is asked on the same beat
 *           |  (lostPermission): a run that lost it is stopped like a
 *           |  Stop. Nothing ticks while nothing executes.
 *           |  HD1, overload: "too many connections" is not a crash.
 *           |  The claim loop, the sweeper and the reconciler back off
 *           |  with jitter (db/overload.ts), say so once, and carry on
 *           |  when the database answers. A run that was working is
 *           |  left to its lease, not failed for it.
 *           |  RL8: a run whose lease ends after it caused something is
 *           |  Interrupted (engine.ts sweep) and waits; retry() is the
 *           |  person's "Retry after review".
 *           |  RL7: the watch beat also looks for a run that has made
 *           |  no progress (an event, a checkpoint, a step) for longer
 *           |  than its kind is given, marks it stalled and says so;
 *           |  wait() is the person's "Wait".
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import type { RunStatus } from '@nvx/contracts';
import { runWithContext } from '../context';
import { isOverload, OverloadBackoff } from '../db/overload';
import type { EventBus } from '../events/bus';
import { logFor } from '../obs/logger';
import { startSpan, withSpan } from '../obs/spans';
import { hashArgs } from '../permissions/argsHash';
import {
  applyEvent,
  type Expected,
  LEASE_MS,
  RENEW_EVERY_MS,
  type RunContext,
  type RunError,
  type RunHandler,
  type RunKind,
  RunOwnershipLost,
  type RunRecord,
  type RunStore,
  StepChanged,
  type StepGuard,
  StepUncertain,
  stepKey,
  sweep,
} from './engine';
import type { RunEventInput, RunEventLog } from './events';
import { canTransition, TERMINAL } from './machine';

/** Runs claimed per statement when several are queued. */
const CLAIM_BATCH = 8;
/**
 * The safety nets, not the way work arrives: whatever queues a run kicks the worker, and a pause that is
 * answered resumes it. Each look is a read, so an idle Core sends the database no writes and wakes rarely.
 */
const POLL_MS = 30_000;
const RECONCILE_MS = 30_000;
/** The watch beat: how often a worker with runs executing asks which of them it still holds. */
export const WATCH_MS = 500;
const log = logFor('runs');

/**
 * RL7: how long a run of each kind may go without any progress before it is called stalled. A chat turn
 * streams, so silence is unusual (but longer than a tool's own timeout, which is 60 s); the kinds that wait
 * on a tool, a session or a whole pipeline are given longer. "Wait" is there for the run that is slow, not stuck.
 */
export const STALL_MS: Record<RunKind, number> = {
  chat_turn: 120_000,
  diagnostic: 120_000,
  flow_try: 240_000,
  factcheck: 300_000,
  automation: 300_000,
  research: 600_000,
  agent: 600_000,
  claude_code: 600_000,
  engine: 600_000,
};

const CRASHED: RunError = {
  code: 'run.crashed',
  title: 'This run stopped unexpectedly',
  hint: 'Try again. If it keeps happening, the trace has the details.',
};

export interface WorkerOptions {
  store: RunStore;
  events: RunEventLog;
  bus?: EventBus;
  handlers: Partial<Record<RunKind, RunHandler>>;
  concurrency?: number;
  pollMs?: number;
  sweepMs?: number;
  leaseMs?: number;
  /** Housekeeping on its own timer (approvals: expiry, stale ones, missed resumes). */
  reconcile?: () => Promise<void>;
  reconcileMs?: number;
  /**
   * RL1a: on each sweeper beat, settle ledger rows left open for a run that ended or vanished (a vanished run is
   * Failed, never Done). `full` also gives a row to every run that has none (start-up backfill).
   */
  reconcileLedger?: (opts?: { full?: boolean }) => Promise<unknown>;
  /** Called once a run reaches a terminal state, whoever moved it there. */
  onSettled?: (run: RunRecord) => Promise<void>;
  /** The run's state moved: `seq` is the last event in its own log, where the record is (IB1: run.state.changed). */
  onState?: (runId: string, seq: number) => void | Promise<void>;
  /**
   * HO2a: a mirror of the worker's own step bookkeeping into the task-state log. run_steps stays the gate
   * (it is written first and decides what may run again); this is the record beside it, so the "starting"
   * mark is durable in the state log before the effect runs. A fault in it is the hook's to swallow: it never
   * blocks or fails a run.
   */
  steps?: {
    starting(runId: string, seq: number, key: string, kind: string): Promise<unknown>;
    settled(runId: string, seq: number, key: string, outcome: 'ok' | 'failed'): Promise<unknown>;
  };
  /** The clock the sweeper uses to notice it slept (tests pass a fake one). */
  now?: () => number;
  /** HD1: the watch beat, ms. Default 500: a run that lost its lease or its permission stops within a second. */
  watchMs?: number;
  /**
   * HD1: of these executing runs, the ones that lost the permission to go on (the thread or notebook was
   * deleted, say). Asked on the watch beat, in one call. A run it names is stopped like a Stop. It reads; it
   * grants nothing.
   */
  lostPermission?: (
    runs: readonly { id: string; kind: RunKind; threadId: string | null }[],
  ) => Promise<ReadonlySet<string>>;
  /** RL7: per-kind stall thresholds, ms (tests and Settings; the defaults are STALL_MS). */
  stallMs?: Partial<Record<RunKind, number>>;
  /** RL8: how many times a run that caused nothing is put back by itself. Default once. */
  selfRetries?: number;
  /** SB16: the resume check before Core puts a run back by itself (see SweepPolicy.beforeRequeue). */
  beforeRequeue?: (run: RunRecord) => Promise<number>;
  /** HD1: the overload back-off (tests pass a deterministic one). */
  backoff?: OverloadBackoff;
}

/** One run executing in this worker. */
interface Exec {
  controller: AbortController;
  kind: RunKind;
  threadId: string | null;
  /** The fence this execution claimed the run with. */
  fence: number | undefined;
  /** When the run last made progress, by the worker's clock. */
  progress: number;
  /** The watchdog has called it stalled (and said so). */
  stalled: boolean;
  /** The person chose to wait: not stalled again before this. */
  waitUntil: number;
}

export class RunWorker {
  readonly owner = `core-${process.pid}-${randomBytes(3).toString('hex')}`;
  private readonly active = new Map<string, Exec>();
  /** Answers that arrived while the run was still running (see resume()). */
  private readonly resumeAfterPause = new Set<string>();
  private readonly idle = new Set<() => void>();
  private poll?: ReturnType<typeof setInterval>;
  private sweeper?: ReturnType<typeof setInterval>;
  private reconciler?: ReturnType<typeof setInterval>;
  private watcher?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private readonly backoff: OverloadBackoff;
  private claiming = false;
  private again = false;
  private reconciling = false;
  private watching = false;
  private stopped = false;
  private lastSweep = 0;

  constructor(private readonly opts: WorkerOptions) {
    this.backoff = opts.backoff ?? new OverloadBackoff(() => this.now());
  }

  async start(): Promise<void> {
    await this.sweepNow('resumed runs left running by a previous Core');
    // Runs from before the ledger get a row, in the background: start does not wait for a long history.
    void Promise.resolve(this.opts.reconcileLedger?.({ full: true })).catch((err) =>
      log.warn({ err }, 'could not backfill the run ledger'),
    );
    this.poll = setInterval(() => this.kick(), this.opts.pollMs ?? POLL_MS);
    this.lastSweep = this.now();
    this.sweeper = setInterval(
      () => void this.sweepTick(),
      // Every 10 s, so a run cut off by a restart resumes within a lease plus 10 s.
      this.opts.sweepMs ?? 10_000,
    );
    if (this.opts.reconcile) {
      this.reconciler = setInterval(() => void this.reconcileNow(), this.opts.reconcileMs ?? RECONCILE_MS);
      void this.reconcileNow();
    }
    this.kick();
  }

  /** Stop claiming; abort nothing. Runs in flight keep their lease until the process exits. */
  stop(): void {
    this.stopped = true;
    clearInterval(this.poll);
    clearInterval(this.sweeper);
    clearInterval(this.reconciler);
    clearInterval(this.watcher);
    clearTimeout(this.retryTimer);
    this.watcher = undefined;
    this.retryTimer = undefined;
  }

  /** Resolves when no run is executing in this worker (tests, graceful shutdown). */
  async drain(): Promise<void> {
    if (this.active.size === 0 && !this.claiming) return;
    await new Promise<void>((r) => this.idle.add(r));
  }

  isExecuting(runId: string): boolean {
    return this.active.has(runId);
  }

  /** The database said it has too much to do: how long this worker waits before it asks again (ms; 0 when well). */
  overloadedFor(): number {
    return this.backoff.remaining();
  }

  kick(): void {
    if (this.stopped) return;
    // The database asked to be left alone: one timer waits it out, however many kicks come meanwhile.
    const wait = this.backoff.remaining();
    if (wait > 0) {
      if (!this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined;
          this.kick();
        }, wait);
        this.retryTimer.unref?.();
      }
      return;
    }
    // A kick during a claim pass is remembered, not dropped: the run queued
    // just after the pass found nothing would otherwise wait for the poll.
    if (this.claiming) {
      this.again = true;
      return;
    }
    this.claiming = true;
    this.again = false;
    void this.claimLoop()
      .catch((err) => log.error({ err }, 'claim loop failed'))
      .finally(() => {
        this.claiming = false;
        this.notifyIdle();
        if (this.again) this.kick();
      });
  }

  /** Run the reconcile hook now (also on its timer). Never throws. */
  async reconcileNow(): Promise<void> {
    if (!this.opts.reconcile || this.reconciling) return;
    // Left alone while the database asks for it.
    if (this.backoff.remaining() > 0) return;
    this.reconciling = true;
    try {
      await this.opts.reconcile();
    } catch (err) {
      if (isOverload(err)) this.noteOverload(err);
      else log.error({ err }, 'reconcile failed');
    } finally {
      this.reconciling = false;
    }
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** The database is overloaded: back off, and say so once per spell, not once per attempt. */
  private noteOverload(err: unknown): void {
    const first = this.backoff.streak === 0;
    const wait = this.backoff.hit();
    if (first)
      log.warn(
        { err: (err as Error).message, retry_in_ms: wait },
        'the database says it is overloaded; backing off until it answers',
      );
    else log.debug({ retry_in_ms: wait }, 'the database is still overloaded');
  }

  /** The database answered: if it had been failing, say it is back, once. */
  private noteWell(): void {
    if (this.backoff.ok()) log.info({}, 'the database answered again; carrying on');
  }

  /**
   * The sweeper's beat. After the computer slept, every lease here looks
   * lapsed; the runs this worker holds are renewed first, so the sweeper
   * does not take them from a worker that is still alive.
   */
  async sweepTick(): Promise<void> {
    if (this.backoff.remaining() > 0) return;
    const t = this.now();
    const slept = this.lastSweep > 0 && t - this.lastSweep > 3 * (this.opts.sweepMs ?? 10_000);
    this.lastSweep = t;
    if (slept) await this.renewActive();
    await this.sweepNow('reclaimed runs whose lease lapsed');
  }

  /**
   * The computer woke from sleep (system/wake.ts): keep this worker's runs,
   * put back any whose worker is gone, look for answers that arrived, and
   * claim what is queued.
   */
  async wake(): Promise<void> {
    if (this.stopped) return;
    this.lastSweep = this.now();
    await this.renewActive();
    await this.sweepNow('picked up runs again after the computer slept');
    await this.reconcileNow();
    this.kick();
  }

  /** Renew the lease of every run executing here; one that was taken meanwhile is stopped. */
  private async renewActive(): Promise<void> {
    const leaseMs = this.opts.leaseMs ?? LEASE_MS;
    for (const [id, exec] of [...this.active]) {
      const ok = await this.opts.store.renew(id, this.owner, leaseMs, exec.fence).catch(() => true);
      if (!ok && !exec.controller.signal.aborted) exec.controller.abort(new RunOwnershipLost(id));
    }
  }

  /** The policy a sweep uses to tell a run that may start again from one that must wait (RL8). */
  private sweepPolicy() {
    return {
      effectsOf: (kind: RunKind) => {
        const h = this.opts.handlers[kind];
        return h?.effects
          ? (run: RunRecord) => (h.effects as NonNullable<RunHandler['effects']>)(run)
          : undefined;
      },
      ...(this.opts.selfRetries !== undefined && { selfRetries: this.opts.selfRetries }),
      ...(this.opts.beforeRequeue && { beforeRequeue: this.opts.beforeRequeue }),
    };
  }

  private async sweepNow(message: string): Promise<void> {
    try {
      const { requeued, failed, interrupted } = await sweep(
        this.opts.store,
        new Date(this.now()),
        this.sweepPolicy(),
      );
      this.noteWell();
      if (requeued.length) log.warn({ runs: requeued }, message);
      // A run this very worker still executes was just taken from it: it stops now, not at its next write.
      for (const id of [...requeued, ...failed.map((r) => r.id), ...interrupted.map((r) => r.id)])
        this.lose(id);
      for (const run of failed) {
        log.error({ run_id: run.id, attempt: run.attempt }, 'gave up on a run that kept stopping its worker');
        await this.finishFailed(run, run.error as RunError);
      }
      for (const run of interrupted) {
        log.warn(
          { run_id: run.id, effects: run.interruption?.effects_total ?? 0 },
          'a run lost its lease after it had caused something; it waits for a person',
        );
        await this.finishInterrupted(run);
      }
      if (requeued.length) this.kick();
      await Promise.resolve(this.opts.reconcileLedger?.()).catch((err) =>
        log.warn({ err }, 'could not reconcile the run ledger'),
      );
    } catch (err) {
      if (isOverload(err)) this.noteOverload(err);
      else log.error({ err }, 'sweep failed');
    }
  }

  /** This worker no longer owns the run: abort its execution here, if it has one. */
  private lose(runId: string): void {
    const exec = this.active.get(runId);
    if (exec && !exec.controller.signal.aborted) {
      log.warn({ run_id: runId }, 'lost the lease on a run; stopping it here');
      exec.controller.abort(new RunOwnershipLost(runId));
    }
  }

  private notifyIdle() {
    if (this.active.size === 0 && !this.claiming) {
      for (const r of this.idle) r();
      this.idle.clear();
    }
  }

  private async claimLoop(): Promise<void> {
    // Runs mostly wait on providers, so many can share one process; a
    // small limit queued the 50th answer behind 46 others (Phase 6 load).
    const max = this.opts.concurrency ?? 64;
    const store = this.opts.store;
    const lease = this.opts.leaseMs ?? LEASE_MS;
    while (!this.stopped && this.active.size < max) {
      let batch: RunRecord[];
      try {
        // Look first, with a read: a claim that finds no run is still an UPDATE to the database.
        if (store.hasQueued && !(await store.hasQueued())) {
          this.noteWell();
          return;
        }
        // A burst is claimed several at a time, not one round trip per run.
        const room = Math.min(CLAIM_BATCH, max - this.active.size);
        batch = store.claimMany
          ? await store.claimMany(this.owner, lease, room)
          : [await store.claim(this.owner, lease)].filter((r): r is RunRecord => !!r);
        this.noteWell();
      } catch (err) {
        if (isOverload(err)) {
          this.noteOverload(err);
          // The next kick (the poll, or the retry timer) finds the wait and holds off.
          this.kick();
        } else log.error({ err }, 'could not claim a run');
        return;
      }
      if (!batch.length) return;
      for (const run of batch) this.launch(run);
    }
  }

  private launch(run: RunRecord) {
    const id = run.id;
    const exec: Exec = {
      controller: new AbortController(),
      kind: run.kind,
      threadId: run.threadId,
      fence: run.fence,
      progress: this.now(),
      stalled: false,
      waitUntil: 0,
    };
    this.active.set(id, exec);
    this.armWatch();
    void this.execute(run, exec)
      .catch((err) => log.error({ err, run_id: id }, 'run execution failed'))
      .finally(() => {
        // A run that lost its lease can be claimed again here while the
        // old execution winds down: only remove our own entry.
        if (this.active.get(id) === exec) this.active.delete(id);
        this.disarmWatch();
        this.notifyIdle();
        this.kick();
      });
  }

  /* ---- the watch beat: lease, permission and stall (HD1, RL7) ---- */

  private armWatch() {
    if (this.watcher || this.stopped) return;
    this.watcher = setInterval(() => void this.watchTick(), this.opts.watchMs ?? WATCH_MS);
    this.watcher.unref?.();
  }

  private disarmWatch() {
    if (this.watcher && this.active.size === 0) {
      clearInterval(this.watcher);
      this.watcher = undefined;
    }
  }

  /** One beat. Exposed so a test can take it without waiting. Never throws. */
  async watchTick(): Promise<void> {
    if (this.watching || this.active.size === 0) return;
    this.watching = true;
    try {
      const { store } = this.opts;
      const live = [...this.active].filter(([, e]) => !e.controller.signal.aborted);
      // 1. Which of these does this worker still hold? One read.
      if (store.owned) {
        const claims = live.flatMap(([id, e]) =>
          e.fence === undefined ? [] : [{ id, owner: this.owner, fence: e.fence }],
        );
        if (claims.length && this.backoff.remaining() === 0) {
          const held = await store.owned(claims);
          this.noteWell();
          for (const c of claims) if (!held.has(c.id)) this.lose(c.id);
        }
      }
      // 2. Which of them may no longer go on?
      if (this.opts.lostPermission) {
        const still = live.filter(([id]) => this.active.get(id)?.controller.signal.aborted === false);
        const gone = await this.opts.lostPermission(
          still.map(([id, e]) => ({ id, kind: e.kind, threadId: e.threadId })),
        );
        for (const id of gone) await this.stopForPermission(id);
      }
      // 3. Which of them have gone quiet?
      await this.watchdog();
    } catch (err) {
      if (isOverload(err)) this.noteOverload(err);
      else log.warn({ err: (err as Error).message }, 'the watch beat failed');
    } finally {
      this.watching = false;
    }
  }

  /** A run lost the permission to go on: it stops like a Stop, and the run's stream says why. */
  private async stopForPermission(runId: string): Promise<void> {
    const exec = this.active.get(runId);
    if (!exec || exec.controller.signal.aborted) return;
    log.warn({ run_id: runId }, 'a run lost the permission to go on; stopping it');
    await this.opts.events
      .append(runId, {
        type: 'warning',
        code: 'run.permission_lost',
        message: 'This run was stopped because it is no longer allowed to go on.',
      })
      .catch(() => undefined);
    await this.cancel(runId);
  }

  private stallAfterMs(kind: RunKind): number {
    return this.opts.stallMs?.[kind] ?? STALL_MS[kind];
  }

  /** RL7: mark the runs that have made no progress for longer than their kind is given, and clear the mark on those that moved. */
  private async watchdog(): Promise<void> {
    const now = this.now();
    for (const [id, exec] of [...this.active]) {
      if (exec.controller.signal.aborted) continue;
      const threshold = this.stallAfterMs(exec.kind);
      const idle = now - exec.progress;
      if (!exec.stalled && idle >= threshold && now >= exec.waitUntil) {
        exec.stalled = true;
        log.warn(
          { run_id: id, kind: exec.kind, idle_s: Math.round(idle / 1000) },
          'a run has made no progress',
        );
        await this.markStalled(id, exec, idle, threshold, true);
      } else if (exec.stalled && idle < threshold) {
        exec.stalled = false;
        await this.markStalled(id, exec, idle, threshold, false);
      }
    }
  }

  private async markStalled(id: string, exec: Exec, idleMs: number, thresholdMs: number, stalled: boolean) {
    const { store, events } = this.opts;
    if (store.markStalled && exec.fence !== undefined)
      await store
        .markStalled(
          id,
          { owner: this.owner, fence: exec.fence },
          stalled ? new Date(this.now()) : null,
          exec.waitUntil > this.now() ? new Date(exec.waitUntil) : null,
        )
        .catch((err: unknown) => log.warn({ err: (err as Error).message }, 'could not note a stall'));
    const e = await events
      .append(id, {
        type: 'run.stalled',
        stalled,
        idle_s: Math.round(idleMs / 1000),
        threshold_s: Math.max(1, Math.round(thresholdMs / 1000)),
      })
      .catch(() => undefined);
    const run = await store.get(id).catch(() => undefined);
    await this.opts.bus
      ?.publish({
        type: 'run.updated',
        run_id: id,
        status: run?.status ?? 'running',
        thread_id: exec.threadId,
      })
      .catch(() => undefined);
    if (e) await Promise.resolve(this.opts.onState?.(id, e.seq)).catch(() => undefined);
  }

  /**
   * RL7, "Wait": the person says a stalled (or slow) run is fine. The mark clears, and the watchdog looks again
   * only after this many seconds of quiet (default twice its kind's threshold). False when the run is not
   * executing here.
   */
  async wait(runId: string, seconds?: number): Promise<boolean> {
    const exec = this.active.get(runId);
    if (!exec) return false;
    const threshold = this.stallAfterMs(exec.kind);
    const now = this.now();
    exec.progress = now;
    exec.waitUntil = now + (seconds !== undefined ? seconds * 1000 : 2 * threshold);
    if (exec.stalled) {
      exec.stalled = false;
      await this.markStalled(runId, exec, 0, threshold, false);
    }
    return true;
  }

  /**
   * RL8, "Retry after review": an interrupted run goes back in the queue, to carry on from its checkpoint. Steps
   * that finished are not run again; one that may have part run is told to the model, not repeated.
   * False when the run is not interrupted. A thread that has another run live refuses (run.already_running).
   */
  async retry(runId: string): Promise<boolean> {
    for (let tries = 0; tries < 5; tries++) {
      const run = await this.opts.store.get(runId);
      if (run?.status !== 'interrupted') return false;
      const next = applyEvent(run, 'retry');
      // The thread may have taken another run while this one waited: the store says run.already_running.
      if (!(await this.opts.store.save(next, { status: 'interrupted' }))) continue;
      await this.announce(next, 'retried after review');
      this.kick();
      return true;
    }
    return false;
  }

  /**
   * Cancel wherever the run is: executing here (abort it, the handler
   * finalises), or queued/waiting/running elsewhere (move it with a
   * compare-and-set and let the handler tidy up). A run claimed between
   * the read and the write is read again, never overwritten.
   */
  async cancel(runId: string): Promise<RunStatus | null> {
    for (let tries = 0; tries < 20; tries++) {
      const local = this.active.get(runId);
      local?.controller.abort(new Error('cancelled'));
      const run = await this.opts.store.get(runId);
      if (!run) return null;
      // Executing here: the handler sees the abort and finalises. If it had
      // already saved a pause, the run is waiting and is cancelled below.
      if (local && run.status === 'running') return 'cancelled';
      if (TERMINAL.has(run.status) || !canTransition(run.status, 'cancel')) return run.status;
      if (run.status === 'running' && run.leaseOwner === this.owner) {
        // Claimed by this worker a moment ago; it is about to appear in `active`.
        await new Promise((r) => setTimeout(r, 5));
        continue;
      }
      const next = applyEvent(run, 'cancel');
      if (!(await this.opts.store.save(next, expectedOf(run)))) continue;
      await this.announce(next);
      await this.opts.handlers[run.kind]?.cancelled?.(next);
      await this.opts.events.append(run.id, { type: 'done', message_id: run.messageId });
      await this.settled(next);
      return 'cancelled';
    }
    log.warn({ run_id: runId }, 'could not cancel a run that kept changing');
    return (await this.opts.store.get(runId))?.status ?? null;
  }

  /**
   * Put a paused run back in the queue (an approval was answered). A run
   * that is still executing here (it asked, and is saving its pause) is
   * remembered and requeued as soon as the pause is saved.
   */
  async resume(runId: string, checkpoint?: unknown): Promise<boolean> {
    for (let tries = 0; tries < 5; tries++) {
      const run = await this.opts.store.get(runId);
      if (!run) return false;
      if (run.status === 'running' && this.active.has(runId)) {
        this.resumeAfterPause.add(runId);
        // Read again after leaving the note: still running means the worker
        // has not saved its pause yet and will see the note when it does.
        if ((await this.opts.store.get(runId))?.status === 'running') return true;
        this.resumeAfterPause.delete(runId);
        continue;
      }
      if (!canTransition(run.status, 'resume')) return false;
      const next = { ...applyEvent(run, 'resume'), ...(checkpoint !== undefined && { checkpoint }) };
      if (!(await this.opts.store.save(next, expectedOf(run)))) continue;
      await this.announce(next);
      this.kick();
      return true;
    }
    return false;
  }

  private async announce(run: RunRecord, detail?: string): Promise<void> {
    const event = await this.opts.events.append(run.id, {
      type: 'run.status',
      status: run.status,
      ...(detail !== undefined && { detail }),
    });
    await this.opts.bus
      ?.publish({ type: 'run.updated', run_id: run.id, status: run.status, thread_id: run.threadId })
      .catch(() => undefined);
    await Promise.resolve(this.opts.onState?.(run.id, event.seq)).catch(() => undefined);
  }

  private async settled(run: RunRecord): Promise<void> {
    if (!TERMINAL.has(run.status)) return;
    await this.opts.onSettled?.(run).catch((err) => log.error({ err, run_id: run.id }, 'settle hook failed'));
  }

  /** A run failed outside its handler (the sweeper gave up): finalise it like any failure. */
  private async finishFailed(run: RunRecord, error: RunError): Promise<void> {
    await this.announce(run, error.title).catch(() => undefined);
    await this.opts.handlers[run.kind]
      ?.failed?.(run, error)
      .catch((err) => log.error({ err, run_id: run.id }, 'could not finalise a failed run'));
    await this.appendClosing(run.id, { type: 'error', ...error, attempts: [] });
    await this.appendClosing(run.id, { type: 'done', message_id: run.messageId });
    await this.settled(run);
  }

  /** The events that move a thread off "working": one refused write is tried once more, then told, never lost silently. */
  private async appendClosing(runId: string, event: RunEventInput): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.opts.events.append(runId, event);
        return;
      } catch (err) {
        if (attempt >= 2) {
          const why = 'could not record the end of a run, so its thread may keep showing it as working';
          log.error({ err, run_id: runId, event: event.type }, why);
          return;
        }
        log.warn(
          { err, run_id: runId, event: event.type },
          'could not record the end of a run; trying once more',
        );
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  /** RL8: a run waits for a person. It is announced, and its handler tidies the message; it is not done. */
  private async finishInterrupted(run: RunRecord): Promise<void> {
    await this.announce(run, 'interrupted').catch(() => undefined);
    await this.opts.handlers[run.kind]
      ?.interrupted?.(run)
      .catch((err) => log.error({ err, run_id: run.id }, 'could not tidy an interrupted run'));
  }

  private async execute(claimed: RunRecord, exec: Exec): Promise<void> {
    const { store } = this.opts;
    const leaseMs = this.opts.leaseMs ?? LEASE_MS;
    const owner = this.owner;
    const controller = exec.controller;
    const fence = claimed.fence;
    let run = claimed;
    // R1: the last step the checkpoint this attempt starts from had seen (the call key reads it).
    const cursorAtStart = claimed.stepCursor;
    const handler = this.opts.handlers[run.kind];
    const lose = () => {
      if (!controller.signal.aborted) controller.abort(new RunOwnershipLost(run.id));
    };
    /** Anything the run does is progress, to the watchdog. */
    const touch = () => {
      exec.progress = this.now();
    };

    // The handler's view of the event log: a worker that has lost the run cannot write to its stream, and
    // every event is progress.
    const events: RunEventLog = {
      append: async (runId, event) => {
        if (controller.signal.aborted && controller.signal.reason instanceof RunOwnershipLost)
          throw controller.signal.reason;
        touch();
        return this.opts.events.append(runId, event);
      },
      since: (runId, afterSeq) => this.opts.events.since(runId, afterSeq),
      subscribe: (runId, fn) => this.opts.events.subscribe(runId, fn),
    };

    const renew = setInterval(() => {
      void store
        .renew(run.id, owner, leaseMs, fence)
        .then((ok) => {
          if (!ok) {
            log.warn({ run_id: run.id }, 'lost the lease on a run; stopping it here');
            lose();
          }
        })
        .catch((err) => log.warn({ err, run_id: run.id }, 'could not renew a run lease'));
    }, RENEW_EVERY_MS);

    const mine: Expected = { status: 'running', owner, ...(fence !== undefined && { fence }) };

    const ctx: RunContext = {
      get run() {
        return run;
      },
      events,
      signal: controller.signal,
      checkpoint: async (state) => {
        touch();
        const next = { ...run, checkpoint: state };
        if (!(await store.save(next, mine))) {
          lose();
          throw new RunOwnershipLost(run.id);
        }
        run = next;
      },
      once: async <T>(
        seq: number,
        kind: string,
        input: unknown,
        effect: () => Promise<T>,
        opts?: { rerunnable?: boolean; bindInput?: boolean; callKey?: string; guard?: StepGuard },
      ): Promise<T> => {
        touch();
        const key = stepKey(run.id, seq);
        const prior = await store.step(run.id, seq);
        // R1: the same call (run, tool, arguments, occurrence) recorded at another step number after the checkpoint
        // this attempt started from: a retry that numbered its steps differently. It never does it twice: a step
        // that finished hands back what it gave, one that may have run is StepUncertain (the person decides). One
        // recorded before that checkpoint was seen by the model, so a call made again is a new one and runs.
        let keyFree = !!opts?.callKey;
        if (opts?.callKey && store.stepByCallKey && prior?.status !== 'succeeded') {
          const same = await store.stepByCallKey(run.id, opts.callKey);
          // The key stays with the step that first took it (one per run).
          if (same && same.seq !== seq) {
            keyFree = false;
            if (same.seq > cursorAtStart && !opts.rerunnable) {
              if (same.status === 'succeeded') return same.output as T;
              if (same.status !== 'failed' && same.status !== 'skipped') throw new StepUncertain(run.id, seq);
            }
          }
        }
        if (prior?.status === 'succeeded') {
          // A saved output answers the call it was saved for, not whatever now reuses its step number.
          if (opts?.bindInput && hashArgs(prior.input) !== hashArgs(input))
            throw new StepChanged(run.id, seq);
          return prior.output as T;
        }
        // Left in progress by a crash (or already found uncertain): the effect
        // may have happened. Only a step that is safe to repeat runs again.
        // QF14: a guarded write runs again only when its state is as it was recorded, or is skipped when done.
        let guardSnap: string | undefined;
        let guardOk = false;
        if ((prior?.status === 'in_progress' || prior?.status === 'uncertain') && opts?.guard) {
          const recorded = (prior.output as { guard?: unknown } | null)?.guard;
          const done = await opts.guard.alreadyDone().catch(() => undefined);
          if (done !== undefined) {
            await store.putStep(
              { runId: run.id, seq, kind, idempotencyKey: key, status: 'succeeded', input, output: done },
              fence,
            );
            run = { ...run, stepCursor: Math.max(run.stepCursor, seq) };
            return done as T;
          }
          guardOk = typeof recorded === 'string' && (await opts.guard.unchanged(recorded).catch(() => false));
          if (guardOk) guardSnap = recorded as string;
        }
        if (
          (prior?.status === 'in_progress' || prior?.status === 'uncertain') &&
          !opts?.rerunnable &&
          !guardOk
        ) {
          if (prior.status === 'in_progress')
            await store.putStep({ ...prior, idempotencyKey: key, status: 'uncertain' }, fence);
          throw new StepUncertain(run.id, seq);
        }
        if (opts?.guard && guardSnap === undefined) guardSnap = await opts.guard.snapshot();
        await store.putStep(
          {
            runId: run.id,
            seq,
            kind,
            idempotencyKey: key,
            status: 'in_progress',
            input,
            output: guardSnap === undefined ? null : { guard: guardSnap },
            ...(keyFree && opts?.callKey && { callKey: opts.callKey }),
          },
          fence,
        );
        await Promise.resolve(this.opts.steps?.starting(run.id, seq, key, kind)).catch(() => undefined);
        try {
          const output = await withSpan(`step ${kind}`, 'internal', { run_id: run.id, seq, kind }, () =>
            effect(),
          );
          touch();
          await store.putStep(
            {
              runId: run.id,
              seq,
              kind,
              idempotencyKey: key,
              status: 'succeeded',
              input,
              output,
            },
            fence,
          );
          run = { ...run, stepCursor: Math.max(run.stepCursor, seq) };
          await Promise.resolve(this.opts.steps?.settled(run.id, seq, key, 'ok')).catch(() => undefined);
          return output;
        } catch (err) {
          // A worker that lost the run records nothing about it: the new owner will find the step in progress.
          if (err instanceof RunOwnershipLost) throw err;
          await store.putStep(
            {
              runId: run.id,
              seq,
              kind,
              idempotencyKey: key,
              status: 'failed',
              input,
              output: { error: (err as Error).message },
            },
            fence,
          );
          await Promise.resolve(this.opts.steps?.settled(run.id, seq, key, 'failed')).catch(() => undefined);
          throw err;
        }
      },
    };

    const runSpanId = randomBytes(8).toString('hex');
    // The run's own span: its steps, model calls and tool calls nest under it.
    const runSpan = startSpan(
      `run ${run.kind}`,
      'internal',
      {
        run_id: run.id,
        kind: run.kind,
        attempt: run.attempt,
        ...(run.threadId && { thread_id: run.threadId }),
      },
      { spanId: runSpanId, parent: { traceId: run.traceId, spanId: runSpanId } },
    );
    await runWithContext(
      { traceId: run.traceId, spanId: runSpanId, runId: run.id, component: 'runs' },
      async () => {
        try {
          await this.announce(run, run.attempt > 0 ? 'resumed' : undefined);
          if (!handler) throw new Error(`No handler for ${run.kind} runs`);
          let outcome = await handler.execute(ctx);
          const reason = controller.signal.reason;
          if (reason instanceof RunOwnershipLost) {
            log.warn({ run_id: run.id }, 'stopped a run this worker no longer owns');
            return;
          }
          // A Stop that landed while the run was asking for approval wins.
          let tidy = false;
          if (outcome.kind === 'pause' && controller.signal.aborted) {
            outcome = { kind: 'cancelled' };
            tidy = true;
          }
          let next: RunRecord;
          switch (outcome.kind) {
            case 'done':
              next = applyEvent(run, 'complete');
              break;
            case 'pause':
              next = {
                ...applyEvent(run, outcome.reason === 'approval' ? 'need_approval' : 'need_compute'),
                checkpoint: outcome.checkpoint,
              };
              break;
            case 'failed':
              next = { ...applyEvent(run, 'fail'), error: outcome.error };
              break;
            case 'cancelled':
              next = applyEvent(run, 'cancel');
              break;
          }
          if (!(await store.save(next, mine))) {
            // Cancelled elsewhere, or reclaimed by the sweeper: whoever moved
            // it has announced it.
            log.warn(
              { run_id: run.id, outcome: outcome.kind },
              'run moved while it was finishing; leaving it',
            );
            return;
          }
          run = next;
          if (tidy) await handler.cancelled?.(run);
          await this.announce(run, outcome.kind === 'failed' ? outcome.error.title : undefined);
          if (outcome.kind !== 'pause') {
            await this.opts.events.append(run.id, { type: 'done', message_id: run.messageId });
            await this.settled(run);
            return;
          }
          // An answer that came in while the pause was being saved.
          if (this.resumeAfterPause.delete(run.id)) {
            if (this.active.get(run.id) === exec) this.active.delete(run.id);
            await this.resume(run.id);
          }
        } catch (err) {
          if (err instanceof RunOwnershipLost || controller.signal.reason instanceof RunOwnershipLost) {
            log.warn({ run_id: run.id }, 'stopped a run this worker no longer owns');
            return;
          }
          // The database could not take the run's writes. That is not the run's fault: it is left to its
          // lease, and the sweeper decides what it was (a retry, or Interrupted) when the lease lapses.
          if (isOverload(err)) {
            this.noteOverload(err);
            log.warn({ run_id: run.id }, 'the database is overloaded; leaving the run to its lease');
            return;
          }
          log.error({ err, run_id: run.id }, 'run crashed');
          const failed = { ...applyEvent({ ...run, status: 'running' }, 'fail'), error: CRASHED };
          if (await store.save(failed, mine).catch(() => false)) {
            run = failed;
            await this.finishFailed(run, CRASHED);
          }
        } finally {
          clearInterval(renew);
          this.resumeAfterPause.delete(claimed.id);
          runSpan.end(run.status === 'failed' ? 'error' : 'ok', { status: run.status });
        }
      },
    );
  }
}

/** What a writer that just read `run` expects it to still be. */
function expectedOf(run: RunRecord): Expected {
  return run.status === 'running'
    ? { status: 'running', owner: run.leaseOwner ?? null }
    : { status: run.status };
}
