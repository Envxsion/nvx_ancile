/**
 * ------------------------------------------------------------------
 *  Title    |  A plan's terms, checked where work starts
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2 §3 · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two checks every start makes: an engine that bills a
 *           |  plan may start only once you confirmed the plan's terms
 *           |  and while its maker allows other apps (acp/live.ts); and
 *           |  work nobody watches (a schedule, a trigger, a background
 *           |  re-run) never uses a plan whose terms allow only
 *           |  interactive use (automations/userJobs.ts).
 *  How      |  Pure functions over the verdict list (verdicts.ts) and
 *           |  the fabric's sources, given how each engine bills. Each
 *           |  refusal is an AncileError with a code in docs/errors.md,
 *           |  in PV2 §3's words.
 *  Note     |  Until the vendors answer PV2's open question Q4, a run
 *           |  you start and can watch is interactive; anything
 *           |  triggered is not.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  acpEngineOf,
  isAcpModel,
  type ModelBilling,
  type PlanEntry,
  planRefusalWords,
} from '@nvx/contracts';
import type { PlanBook } from './verdicts';

export interface PlanGateDeps {
  book: Pick<PlanBook, 'byEngine' | 'confirmed' | 'entry'>;
  /** How an engine bills (its definition): only a plan-billed engine carries a plan. */
  billingOf: (engineId: string) => ModelBilling | null;
  /** The plan a gateway model's source pays from (fabric source `plan`), or null. */
  planOfModel?: (modelId: string) => string | null;
}

/** The plan an engine carries, when it bills one. */
export function planOfEngine(deps: PlanGateDeps, engineId: string): PlanEntry | null {
  if (deps.billingOf(engineId)?.kind !== 'plan') return null;
  return deps.book.byEngine(engineId) ?? null;
}

export function notAllowed(p: PlanEntry): AncileError {
  return new AncileError({
    code: 'plans.not_allowed',
    title: `${p.maker}’s terms do not allow other apps to use the ${p.name}`,
    hint: 'It stays off. Use a key for this maker’s models instead, in Settings › Models › Accounts and plans.',
    status: 403,
    errorClass: 'permanent',
  });
}

export function notConfirmed(p: PlanEntry): AncileError {
  return new AncileError({
    code: 'plans.not_confirmed',
    title: `Confirm the ${p.name}’s terms first`,
    hint: `Open Settings › Models › Accounts and plans, read ${p.maker}’s words on the card and choose Confirm and connect.`,
    status: 409,
    errorClass: 'permanent',
  });
}

/** acp/live.ts planGate: refuse an engine whose plan is not allowed, or whose terms you have not confirmed. */
export function planGate(deps: PlanGateDeps): (engineId: string) => void {
  return (engineId) => {
    const p = planOfEngine(deps, engineId);
    if (!p) return;
    if (p.verdict === 'against') throw notAllowed(p);
    if (!deps.book.confirmed(p.id)) throw notConfirmed(p);
  };
}

/** The refusal for work nobody watches, in PV2 §3's words. */
export function interactiveOnly(p: PlanEntry): AncileError {
  return new AncileError({
    code: 'plans.interactive_only',
    title: `This automation can't use the ${p.short} plan`,
    hint: `${p.short} allows only interactive use. Choose a key or another plan.`,
    status: 422,
    errorClass: 'permanent',
    context: { plan: p.id },
  });
}

/**
 * The plan a model would use if work nobody watches asked for it, when that plan allows only interactive use.
 * `acp/<engine>` is the engine's plan; a gateway model is its source's plan.
 */
export function interactiveOnlyPlanOf(
  deps: PlanGateDeps,
  modelId: string | null | undefined,
): PlanEntry | null {
  if (!modelId) return null;
  let p: PlanEntry | null = null;
  if (isAcpModel(modelId)) {
    const engine = acpEngineOf(modelId);
    p = engine ? planOfEngine(deps, engine) : null;
  } else {
    const id = deps.planOfModel?.(modelId) ?? null;
    p = id ? (deps.book.entry(id) ?? null) : null;
  }
  return p?.use === 'interactive' ? p : null;
}

/** The sentence an automation's card shows when it refused such a plan. */
export const refusalLine = (p: PlanEntry): string => planRefusalWords(p);
