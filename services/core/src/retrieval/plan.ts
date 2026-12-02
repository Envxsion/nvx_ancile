/**
 * ------------------------------------------------------------------
 *  Title    |  The retrieval plan: which stores to ask
 *  Ref      |  RX1 · contracts/retrieval-plan.ts · prompts/retrieval/plan.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Before a question is looked up anywhere, a small model on
 *           |  this computer says which stores are worth asking and
 *           |  whether the question needs more than one hop. Nothing
 *           |  else about the question is decided here.
 *  How      |  `planRetrieval` asks the injected planner (the wiring
 *           |  runs it on a model on this computer only, so the
 *           |  question never leaves) inside a deadline, reads the first
 *           |  JSON object of its reply with `PlannerAnswer`, and keeps
 *           |  the stores that exist here, in the fixed order of the
 *           |  contract so a receipt reads the same every time.
 *           |  With no model, a slow one, a refusal or a reply that is
 *           |  not a plan, every store is asked: a budget rule (each
 *           |  store has its own deadline and token cap), never a
 *           |  guess at what the question means. No word or phrase list
 *           |  decides a plan. Stores the person pointed at (a source
 *           |  they @-mentioned) are always asked, planned or not.
 *  Note     |  Auto mode is zero-touch: planning never asks anyone, and
 *           |  every failure is a plan that asks everything.
 * ------------------------------------------------------------------
 */

import {
  PlannerAnswer,
  type PlanReason,
  RETRIEVAL_STORES,
  type RetrievalPlan,
  type RetrievalStore,
} from '@nvx/contracts';
import { type Clock, DeadlineExceededError, withTimeout } from '@nvx/resilience';
import { logFor } from '../obs/logger';
import { PLAN_DEADLINE_MS } from './table';

const log = logFor('retrieval.plan');

/** Asks a model on this computer. Null: there is none. It may throw; the plan then asks every store. */
export type PlannerModel = (a: {
  question: string;
  stores: readonly RetrievalStore[];
  signal: AbortSignal;
}) => Promise<{ text: string; model: string | null } | null>;

/** The first JSON object in a reply (models wrap JSON in prose or fences), read with the contract. */
export function readPlannerAnswer(text: string): PlannerAnswer | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = PlannerAnswer.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Every store that can be asked, in the contract's order: what the plan is when no model made one. */
export function fallbackPlan(
  available: readonly RetrievalStore[],
  reason: Exclude<PlanReason, 'planned'>,
  ms = 0,
): RetrievalPlan {
  return {
    stores: RETRIEVAL_STORES.filter((s) => available.includes(s)),
    priority: [],
    multi_hop: false,
    by: 'fallback',
    reason,
    model: null,
    ms,
  };
}

export interface PlanInput {
  question: string;
  /** The stores that exist and apply to this turn (an adapter is wired, there is something to ask). */
  available: readonly RetrievalStore[];
  /** Stores asked whatever the plan says. */
  required?: readonly RetrievalStore[];
  planner: PlannerModel | null;
  ms?: number;
  clock?: Clock;
  signal?: AbortSignal;
}

export async function planRetrieval(a: PlanInput): Promise<RetrievalPlan> {
  const started = Date.now();
  const elapsed = () => Math.max(0, Date.now() - started);
  // Nothing to choose between: one store, or none, is the plan.
  if (a.available.length <= 1) return fallbackPlan(a.available, 'one_store', elapsed());
  if (!a.planner) return fallbackPlan(a.available, 'no_local_model', elapsed());
  let reply: Awaited<ReturnType<PlannerModel>>;
  try {
    reply = await withTimeout(
      (signal) => (a.planner as PlannerModel)({ question: a.question, stores: a.available, signal }),
      {
        ms: a.ms ?? PLAN_DEADLINE_MS,
        ...(a.clock && { clock: a.clock }),
        ...(a.signal && { signal: a.signal }),
      },
    );
  } catch (err) {
    const slow = err instanceof DeadlineExceededError;
    log.info({ reason: slow ? 'planner_slow' : 'planner_failed' }, 'planning fell back to every store');
    return fallbackPlan(a.available, slow ? 'planner_slow' : 'planner_failed', elapsed());
  }
  if (!reply) return fallbackPlan(a.available, 'no_local_model', elapsed());
  const answer = readPlannerAnswer(reply.text);
  if (!answer) return fallbackPlan(a.available, 'planner_unreadable', elapsed());
  // The model's own order (most useful first), then any store the person pointed at that it left out.
  const priority = [...new Set<RetrievalStore>([...answer.stores, ...(a.required ?? [])])].filter((s) =>
    a.available.includes(s),
  );
  const stores = RETRIEVAL_STORES.filter((s) => priority.includes(s));
  // A plan that names only stores this turn does not have is no plan.
  if (!stores.length) return fallbackPlan(a.available, 'planner_unreadable', elapsed());
  return {
    stores,
    priority,
    multi_hop: answer.multi_hop,
    by: 'model',
    reason: 'planned',
    model: reply.model,
    ms: elapsed(),
  };
}
