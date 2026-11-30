/**
 * ------------------------------------------------------------------
 *  Title    |  Lean context: the conductor's hook, the view, Undo
 *  Ref      |  RF1a · efficiency/lean.ts (the rules) · permissions/
 *           |  tiers.ts (the tier) · docs/api.md (Efficiency)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tell a new thread which tools its notebook leaves out,
 *           |  learn from every finished turn, and let the person see,
 *           |  accept, keep, give back and undo.
 *  How      |  forNewThread runs once, when a thread's first epoch
 *           |  opens. It follows the tier (R1): Auto queues what has
 *           |  enough evidence and applies it with Undo once the
 *           |  notebook has rested an hour; Balanced and Manual
 *           |  propose. A private notebook always proposes. Each new
 *           |  thread that starts lean records what it saved as a
 *           |  signal (tokens_saved per tool). foldTurn counts what
 *           |  was offered and used, and a used tool comes back.
 *  Note     |  A failure here never holds a turn up: the thread
 *           |  starts with every tool, and the log says why.
 *           |  TODO(phase-5): changes go into the one history (HI1)
 *           |  with an adapter; today Undo is the lean-context route.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AutonomyTier,
  type LeanContextAction,
  type LeanContextView,
  type LeanToolLine,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { SignalService } from '../signals/service';
import type { ToolSpec } from '../tools/registry';
import { actOn, atNewThread, bringBack, isRisky, type LeanState, rested, toolTokens } from './lean';
import type { LeanStore } from './store';

const log = logFor('efficiency');

export interface LeanContextDeps {
  store: LeanStore;
  /** The tools a notebook's threads may be offered (before anything is left out). */
  tools: (notebookId: string) => ToolSpec[];
  /** The tier and privacy of the scope (R1's resolver). Errors: Manual and private. */
  tierOf: (q: {
    notebookId: string;
    threadId: string | null;
  }) => Promise<{ tier: AutonomyTier; private: boolean }>;
  signals?: Pick<SignalService, 'count'>;
  now?: () => number;
  /**
   * Settings › Models › Spend and limits › Leave unused tools out (advanced.leanContext). Absent: on. Off: nothing is
   * queued, proposed or left out; evidence is still counted, so switching it on acts on what was seen.
   */
  enabled?: () => Promise<boolean>;
}

export interface LeanForThread {
  leftOut: string[];
  savedTokens: number;
}

export class LeanContext {
  private readonly now: () => number;
  /** One notebook's read-modify-write at a time, so two threads starting together see one state. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: LeanContextDeps) {
    this.now = deps.now ?? Date.now;
  }

  private serial<T>(notebookId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(notebookId) ?? Promise.resolve();
    const next = prev.then(fn);
    // The queue waits on the outcome, never on the error (the caller has it).
    const tail: Promise<unknown> = next.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(notebookId, tail);
    void tail.then(() => {
      if (this.locks.get(notebookId) === tail) this.locks.delete(notebookId);
    });
    return next;
  }

  private async tier(notebookId: string, threadId: string | null) {
    return this.deps
      .tierOf({ notebookId, threadId })
      .catch(() => ({ tier: 'manual' as const, private: true }));
  }

  /** A thread's first epoch is opening: the tools to leave out of it, from those it would be offered. */
  async forNewThread(q: { notebookId: string; threadId: string; specs: ToolSpec[] }): Promise<LeanForThread> {
    if (this.deps.enabled && !(await this.deps.enabled().catch(() => true)))
      return { leftOut: [], savedTokens: 0 };
    try {
      return await this.serial(q.notebookId, async () => {
        const t = await this.tier(q.notebookId, q.threadId);
        const [state, evidence] = await Promise.all([
          this.deps.store.state(q.notebookId),
          this.deps.store.evidence(q.notebookId),
        ]);
        const next = atNewThread(state, {
          specs: q.specs,
          evidence,
          applies: t.tier === 'auto' && !t.private,
          now: this.now(),
        });
        await this.deps.store.save(q.notebookId, next);
        if (next.applied_at !== state.applied_at)
          log.info(
            { notebook_id: q.notebookId, left_out: next.left_out.length },
            'lean context: new threads here now start without tools that went unused',
          );
        const offered = new Map(q.specs.map((s) => [s.name, s] as const));
        const out = next.left_out.filter((n) => offered.has(n));
        let saved = 0;
        for (const n of out) {
          const tokens = toolTokens(offered.get(n) as ToolSpec);
          saved += tokens;
          this.deps.signals?.count({
            subject_kind: 'tool',
            subject: n,
            task: 'chat.default',
            signal: 'tokens_saved',
            value: tokens,
            notebook_id: q.notebookId,
          });
        }
        return { leftOut: out, savedTokens: saved };
      });
    } catch (err) {
      log.warn(
        { err, notebook_id: q.notebookId },
        'lean context could not be read; the thread starts with every tool',
      );
      return { leftOut: [], savedTokens: 0 };
    }
  }

  /** A turn finished: count what was offered and not used; a used tool comes back to new threads. */
  async foldTurn(q: {
    notebookId: string;
    threadId: string;
    offered: string[];
    used: string[];
  }): Promise<void> {
    try {
      await this.serial(q.notebookId, async () => {
        await this.deps.store.fold(q.notebookId, q);
        const s = await this.deps.store.state(q.notebookId);
        const back = bringBack(s, q.used);
        await this.deps.store.save(q.notebookId, {
          ...back,
          last_active_at: new Date(this.now()).toISOString(),
        });
        if (back !== s)
          log.info({ notebook_id: q.notebookId }, 'lean context: a left-out tool was used, so it comes back');
      });
    } catch (err) {
      log.warn({ err, notebook_id: q.notebookId }, 'lean context could not count this turn');
    }
  }

  async view(notebookId: string): Promise<LeanContextView> {
    const [s, evidence, t] = await Promise.all([
      this.deps.store.state(notebookId),
      this.deps.store.evidence(notebookId),
      this.tier(notebookId, null),
    ]);
    const specs = new Map(this.deps.tools(notebookId).map((x) => [x.name, x] as const));
    const line = (name: string): LeanToolLine => {
      const ev = evidence.get(name);
      const spec = specs.get(name);
      return {
        name,
        prompts: ev?.prompts ?? 0,
        threads: ev?.threads.length ?? 0,
        risky: spec ? isRisky(spec) : false,
        tokens: spec ? toolTokens(spec) : 0,
      };
    };
    const left = s.left_out.map(line);
    return {
      notebook_id: notebookId,
      tier: t.tier,
      private: t.private,
      left_out: left,
      pending: s.pending.map(line),
      proposed: s.proposed.map(line),
      kept: s.kept,
      saved_tokens: left.reduce((n, l) => n + l.tokens, 0),
      can_undo: !!s.undo,
      applied_at: s.applied_at,
      last_active_at: s.last_active_at,
      rested: rested(s, this.now()),
    };
  }

  async act(notebookId: string, a: LeanContextAction): Promise<LeanContextView> {
    await this.serial(notebookId, async () => {
      const s = await this.deps.store.state(notebookId);
      if (a.action === 'undo' && !s.undo)
        throw new AncileError({
          code: 'efficiency.nothing_to_undo',
          title: 'There is nothing to undo here',
          hint: 'The last change to this notebook’s tools was already undone. Give a tool back by name instead.',
          status: 409,
          errorClass: 'permanent',
        });
      const next: LeanState = actOn(s, a, this.now());
      await this.deps.store.save(notebookId, next);
    });
    return this.view(notebookId);
  }
}
