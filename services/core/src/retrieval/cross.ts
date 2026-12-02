/**
 * ------------------------------------------------------------------
 *  Title    |  Retrieval across every store: plan, ask, fuse
 *  Ref      |  RX1 · docs/specs/0.2.0/RX1-retrieval.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one object the context compiler asks for "what bears
 *           |  on this question" from all the stores at once, instead
 *           |  of each store finding things on its own.
 *  How      |  Planning adds no wait. `run` starts the planner (a
 *           |  small model on this computer: which stores are worth
 *           |  asking, in what order, and whether the question needs
 *           |  more than one hop) and, at the same moment, every store
 *           |  that stays on this computer and costs nothing, each
 *           |  within its own deadline. The plan, when it comes, prunes
 *           |  what the stores returned and sets the order and weights.
 *           |  If every such store has answered and the plan has not
 *           |  come, the turn waits for it PLAN_WAIT_MS at most, then
 *           |  fuses what it has with every store kept and says the plan
 *           |  came late. A store that may cost money or leave this
 *           |  computer is asked only after the plan names it. What came
 *           |  is fused into one ranking with duplicates by meaning
 *           |  removed. Stopping the turn gives up every open ask.
 *           |  The sources store is made per turn (its search is the
 *           |  conductor's own); the others are built once at start-up.
 *  Note     |  Never throws and never asks anyone anything: a failure
 *           |  anywhere is an answer from what is left, and the
 *           |  receipt says what was left out. TODO(phase-5): RX1
 *           |  step 3 (follow notebook links and memory supports and
 *           |  contradicts from the first hop's items when the plan
 *           |  says `multi_hop`) plugs in between `ask` and `fuse`;
 *           |  step 4 (what was cited and kept feeds back into the
 *           |  stores' scores) reads `Crossed` after the answer.
 * ------------------------------------------------------------------
 */

import {
  RETRIEVAL_STORES,
  type RetrievalCandidate,
  type RetrievalPlan,
  type RetrievalStore,
  type StoreOutcome,
} from '@nvx/contracts';
import { type Clock, Deadline, systemClock } from '@nvx/resilience';
import { logFor } from '../obs/logger';
import type { SourcesAdapter } from './adapters/sources';
import { type AskBase, askOne, type StoreResult, skipped } from './ask';
import { type Fused, fuse, planBoost } from './fuse';
import { fallbackPlan, type PlannerModel, planRetrieval } from './plan';
import { PLAN_WAIT_MS, TOTAL_DEADLINE_MS } from './table';
import type { Embedder, PrivacyRef, StoreAdapter } from './types';

const log = logFor('retrieval');

export interface CrossDeps {
  /** A small model on this computer, or null (every store is then asked). */
  planner: PlannerModel | null;
  /** Local embeddings for the fusion, or null (words stand in). Never a hosted embedder. */
  embed: Embedder | null;
  /** The stores built once: memory, threads, skills, signals. A missing one is "not applicable". */
  stores: Partial<Record<Exclude<RetrievalStore, 'sources'>, StoreAdapter>>;
  clock?: Clock;
  deadlines?: Partial<Record<RetrievalStore, number>>;
  totalMs?: number;
  planMs?: number;
  /** How long to wait for a plan once every store that stays home has answered (default PLAN_WAIT_MS). */
  planWaitMs?: number;
}

export interface CrossAsk {
  query: string;
  workspaceId: string;
  notebookId: string | null;
  threadId: string | null;
  taskClass: string;
  modelIds: string[];
  localOnly: boolean;
  isPrivate: (ref: PrivacyRef) => Promise<boolean>;
  /** The conductor's sources search for this turn; null when there is nothing to search here. */
  sources: SourcesAdapter | null;
  /** Stores asked whatever the plan says (a source the person @-mentioned). */
  required?: RetrievalStore[];
  /** Stores the thread's scope keeps out: not planned for, not asked. */
  denied?: ReadonlySet<RetrievalStore>;
  signal?: AbortSignal;
}

export interface Crossed {
  plan: RetrievalPlan;
  outcomes: StoreOutcome[];
  fused: Fused;
  /** Candidates all stores returned, before duplicates were removed. */
  found: number;
  ms: number;
}

const never = new Promise<never>(() => {});

export class CrossRetriever {
  constructor(readonly deps: CrossDeps) {}

  async run(a: CrossAsk): Promise<Crossed> {
    const started = Date.now();
    const elapsed = () => Math.max(0, Date.now() - started);
    const clock = this.deps.clock ?? systemClock;
    const adapters = new Map<RetrievalStore, StoreAdapter>();
    for (const s of RETRIEVAL_STORES) {
      const adapter = s === 'sources' ? a.sources : this.deps.stores[s];
      if (adapter) adapters.set(s, adapter);
    }
    const usable = RETRIEVAL_STORES.filter((s) => adapters.has(s) && !a.denied?.has(s));
    // Stopping the turn stops the planner too, as it stops every ask.
    const stopPlanner = new AbortController();
    const onStop = () => stopPlanner.abort();
    if (a.signal?.aborted) onStop();
    else a.signal?.addEventListener('abort', onStop, { once: true });
    try {
      const base: AskBase = {
        ctx: {
          query: a.query,
          workspaceId: a.workspaceId,
          notebookId: a.notebookId,
          threadId: a.threadId,
          taskClass: a.taskClass,
          modelIds: a.modelIds,
          localOnly: a.localOnly,
          isPrivate: a.isPrivate,
        },
        deadlines: this.deps.deadlines,
        parent: Deadline.after(this.deps.totalMs ?? TOTAL_DEADLINE_MS, clock),
        clock,
        signal: a.signal,
      };

      // Together, now: the planner, and every store that stays on this computer and costs nothing.
      const planning = planRetrieval({
        question: a.query,
        available: usable,
        ...(a.required && { required: a.required }),
        planner: this.deps.planner,
        ...(this.deps.planMs !== undefined && { ms: this.deps.planMs }),
        clock,
        signal: stopPlanner.signal,
      });
      const early = new Map<RetrievalStore, Promise<StoreResult>>();
      for (const s of usable) {
        const adapter = adapters.get(s) as StoreAdapter;
        if (adapter.reach === 'local') early.set(s, askOne(s, adapter, base));
      }

      // The plan prunes what they gave. If they have all answered first, it gets a short bound and no more.
      const plan = await this.planOrBound(planning, [...early.values()], usable, clock, stopPlanner, elapsed);
      // TODO(phase-5): RX1 step 3: when plan.multi_hop, follow notebook links and memory supports and contradicts
      // from the first hop's items, ask the stores again for what they point at, then fuse.
      const planned = new Set(plan.stores);

      // A store that may cost money or leave this computer is asked only now, and only if the plan names it.
      const results = new Map<RetrievalStore, StoreResult>();
      await Promise.all(
        usable.map(async (s) => {
          const adapter = adapters.get(s) as StoreAdapter;
          const run = early.get(s) ?? (planned.has(s) ? askOne(s, adapter, base) : null);
          if (run) results.set(s, await run);
        }),
      );

      const outcomes: StoreOutcome[] = [];
      const candidates: RetrievalCandidate[] = [];
      for (const s of RETRIEVAL_STORES) {
        const r = results.get(s);
        if (!adapters.has(s)) outcomes.push(skipped(s, 'not_applicable'));
        else if (a.denied?.has(s)) outcomes.push(skipped(s, 'scope'));
        else if (!r) outcomes.push(skipped(s, 'not_planned'));
        // Asked early, then left out by the plan: it ran, and its items are dropped.
        else if (!planned.has(s) && r.out.asked) outcomes.push({ ...r.out, skip: 'not_planned' });
        else {
          outcomes.push(r.out);
          if (planned.has(s)) candidates.push(...r.list);
        }
      }

      const fused = await fuse({
        query: a.query,
        candidates,
        embed: this.deps.embed,
        boost: planBoost(plan.priority),
        clock,
      });
      // TODO(phase-5): RX1 step 4: after the answer, what was cited and kept (Crossed) feeds back into the
      // stores' scores and the weights in table.ts, through the signal layer.
      return { plan, outcomes, fused, found: candidates.length, ms: elapsed() };
    } catch (err) {
      // Nothing above throws; if something does, the turn is answered without this help.
      log.warn({ err_name: err instanceof Error ? err.name : 'error' }, 'retrieval across stores failed');
      return {
        plan: fallbackPlan([...adapters.keys()], 'planner_failed'),
        outcomes: RETRIEVAL_STORES.map((store) => ({
          store,
          asked: false,
          found: 0,
          ms: 0,
          skip: 'unavailable' as const,
          error: null,
        })),
        fused: { items: [], merged: [], dedupe: 'words', embedder: null },
        found: 0,
        ms: elapsed(),
      };
    } finally {
      a.signal?.removeEventListener('abort', onStop);
    }
  }

  /**
   * The plan if it comes while the stores that started with it are still working, or within PLAN_WAIT_MS of the
   * last of them answering; otherwise the plan that asks every store, marked late (and the planner is stopped).
   */
  private async planOrBound(
    planning: Promise<RetrievalPlan>,
    stores: Promise<unknown>[],
    usable: readonly RetrievalStore[],
    clock: Clock,
    stopPlanner: AbortController,
    elapsed: () => number,
  ): Promise<RetrievalPlan> {
    const first = await Promise.race([planning, Promise.all(stores).then(() => null)]);
    if (first) return first;
    const bound = new AbortController();
    const late = clock.sleep(this.deps.planWaitMs ?? PLAN_WAIT_MS, bound.signal).then(
      () => null,
      () => never,
    );
    const plan = await Promise.race([planning, late]);
    bound.abort();
    if (plan) return plan;
    stopPlanner.abort();
    log.info({ waited_ms: elapsed() }, 'the plan came too late; every store is kept');
    return fallbackPlan(usable, 'plan_late', elapsed());
  }
}
