/**
 * ------------------------------------------------------------------
 *  Title    |  Every source, registered in one place
 *  Ref      |  roadmap FB1, PS1 · docs/models.md (Payment sources)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the fabric's list of payment sources from what
 *           |  Ancile already knows: the models (keys, OpenRouter,
 *           |  Claude through Claude Code, the included credit, GPU
 *           |  nodes, this computer, the offline models), the engines'
 *           |  cards (read from acp/registry.ts, never changed), Claude
 *           |  Code's own plan report, the credit ledger and the free
 *           |  allowance counters.
 *  How      |  Pure. Models are grouped by the source they bill to
 *           |  (identity.ts); each group gets its billing class, its
 *           |  overage behaviour, where it runs, its health from its
 *           |  models' statuses, and its readings (quota.ts). Engine
 *           |  cards add one source each.
 *           |  PV2a: a source that pays from a plan in the verdict list
 *           |  takes the plan's terms: interactive only or not, its
 *           |  limit on requests at once, and its readings (the maker's
 *           |  own report, else NVX Ancile's count of its turns). A
 *           |  plan you have not confirmed, or one not allowed, is off.
 *  Note     |  Billing classes and overage behaviour are stated only
 *           |  where they are known: an API key's account may be
 *           |  prepaid or invoiced, so it says unknown past its limit.
 * ------------------------------------------------------------------
 */

import type {
  BillingClass,
  ClaudeCodePlanLimits,
  CreditStatus,
  EngineCard,
  FabricSource,
  ModelBilling,
  ModelConfig,
  ModelInfo,
  OverageBehaviour,
  PaySourceKind,
  PlanEntry,
  QuotaReading,
  RunsOn,
  SourceHealth,
} from '@nvx/contracts';
import {
  ENGINE_FAMILY,
  familyOf,
  LOCAL_SOURCE,
  NODE_SOURCE,
  OFFLINE_SOURCE,
  providerName,
  runsOnOf,
  sourceIdOf,
} from './identity';
import { ancileCountReadings, engineAllowanceReadings } from './plan-readings';
import { type AllowanceFigure, allowanceReading, creditReading, noReading, planReadings } from './quota';

/** What sources.ts reads of the verdict list (verdicts.ts PlanBook) and the makers' reports (PlanReports). */
export interface PlanInputs {
  byEngine(engineId: string): PlanEntry | undefined;
  confirmed(planId: string): boolean;
  reports(planId: string, now: number): QuotaReading[] | null;
}

export interface ModelFact {
  m: ModelConfig;
  status: ModelInfo['status'];
  billing: ModelBilling;
}

export interface SourceInputs {
  models: readonly ModelFact[];
  /** Claude Code's own report of the plan's windows; null when it has not said. */
  claudeLimits: ClaudeCodePlanLimits | null;
  credit: CreditStatus | null;
  engines: readonly { card: EngineCard; billing: ModelBilling }[];
  allowances: readonly AllowanceFigure[];
  now: number;
  /** PV2a: the plans and their readings; absent, no source is a plan beyond FB1a's. */
  plans?: PlanInputs;
}

const PLAN_NAMES: Record<string, string> = {
  max: 'Claude Max plan',
  pro: 'Claude Pro plan',
  team: 'Claude Team plan',
  enterprise: 'Claude Enterprise plan',
};

function kindOf(id: string): PaySourceKind {
  if (id === 'claude.plan') return 'plan';
  if (id === 'claude.credit') return 'credit';
  if (id === 'openrouter') return 'openrouter';
  if (id === NODE_SOURCE) return 'node';
  if (id === LOCAL_SOURCE) return 'local';
  if (id === OFFLINE_SOURCE) return 'offline';
  if (id.startsWith('engine.')) return 'engine';
  return 'key';
}

const CLASS_OF: Record<PaySourceKind, BillingClass> = {
  plan: 'subscription',
  credit: 'metered',
  key: 'metered',
  openrouter: 'metered',
  engine: 'unknown',
  node: 'metered',
  local: 'keyless',
  offline: 'keyless',
};

const OVERAGE_OF: Record<PaySourceKind, OverageBehaviour> = {
  plan: 'unknown',
  // Anthropic spends the included credit, then the organisation's bought balance.
  credit: 'meters_to_paid',
  key: 'unknown',
  // OpenRouter answers 402 when the credit runs out.
  openrouter: 'hard_stop',
  engine: 'unknown',
  node: 'unknown',
  local: 'unknown',
  offline: 'unknown',
};

function nameOf(id: string, facts: readonly ModelFact[], plan: string | null): string {
  switch (kindOf(id)) {
    case 'plan':
      return (plan && PLAN_NAMES[plan]) || 'Claude subscription';
    case 'credit':
      return 'Included credit';
    case 'openrouter':
      return 'OpenRouter credit';
    case 'node':
      return 'Your GPU nodes';
    case 'local':
      return 'Your own machines';
    case 'offline':
      return 'Offline test models';
    case 'engine':
      return id.slice('engine.'.length);
    case 'key': {
      const p = id.startsWith('key.') ? id.slice(4) : (facts[0]?.m.provider ?? id);
      return `${providerName(p)} key`;
    }
  }
}

/** One status word for a group: ready if any model can answer, else the most telling reason. */
function healthOf(facts: readonly ModelFact[]): { health: SourceHealth; reason: string | null } {
  const st = new Set(facts.map((f) => f.status));
  if (st.has('ready')) return { health: 'ready', reason: null };
  if (st.has('credit_out')) return { health: 'ready', reason: null };
  if (st.has('signed_out')) return { health: 'signed_out', reason: 'Signed out of Claude Code' };
  if (st.has('needs_key')) return { health: 'needs_key', reason: 'Add its key in Settings › Models' };
  if (st.has('unavailable')) return { health: 'degraded', reason: 'The provider refused its models' };
  if (st.has('not_pulled')) return { health: 'off', reason: 'No model is pulled yet' };
  return { health: 'off', reason: 'Switched off' };
}

function runsOnFor(facts: readonly ModelFact[]): RunsOn {
  const all = facts.map((f) => runsOnOf(f.m));
  if (all.includes('cloud')) return 'cloud';
  if (all.includes('rented')) return 'rented';
  if (all.includes('your_network')) return 'your_network';
  return 'this_computer';
}

const ENGINE_HEALTH: Record<string, SourceHealth> = {
  ready: 'ready',
  signed_out: 'signed_out',
  paused: 'paused',
};

export function buildSources(input: SourceInputs): FabricSource[] {
  const groups = new Map<string, ModelFact[]>();
  for (const f of input.models) {
    // Embedding and rerank models never answer a turn; they are not a way to pay for one.
    if (f.m.capabilities.some((c) => c === 'embeddings' || c === 'rerank')) continue;
    const id = sourceIdOf(f.m, f.billing);
    groups.set(id, [...(groups.get(id) ?? []), f]);
  }
  const out: FabricSource[] = [];
  const planKind = input.claudeLimits?.plan ?? null;
  for (const [id, facts] of groups) {
    const kind = kindOf(id);
    const { health, reason } = healthOf(facts);
    let quotas: QuotaReading[] = [];
    let overage = OVERAGE_OF[kind];
    if (kind === 'plan') {
      quotas = planReadings(input.claudeLimits, input.now);
      // A plan that reports an extra-usage window bills on past its limits.
      if (input.claudeLimits?.windows.some((w) => /overage/.test(w.id))) overage = 'meters_to_paid';
    } else if (kind === 'credit') {
      const r = creditReading(input.credit);
      quotas = r ? [r] : [];
    }
    for (const a of input.allowances) if (a.source === id) quotas.push(allowanceReading(a, input.now));
    if (!quotas.length && kind !== 'local' && kind !== 'offline') quotas = [noReading()];
    const families = [...new Set(facts.map((f) => familyOf(f.m)))].sort();
    out.push({
      id,
      kind,
      name: nameOf(id, facts, planKind),
      // A key, OpenRouter or your own machines pay for whatever family they list.
      families,
      billing_class: CLASS_OF[kind],
      overage,
      runs_on:
        kind === 'local' || kind === 'offline'
          ? runsOnFor(facts)
          : kind === 'node'
            ? runsOnFor(facts)
            : 'cloud',
      concurrency: null,
      use: 'any',
      health,
      reason,
      quotas,
      models: facts.map((f) => f.m.id),
      ready_models: facts.filter((f) => f.status === 'ready').length,
      payer: facts[0]?.billing.payer ?? null,
      terms: null,
      ...(kind === 'plan' && input.plans?.byEngine('claude-code') && { plan: 'claude' }),
    });
  }
  // A free allowance whose key has no chat model here still shows (Workers AI answers decisions).
  for (const a of input.allowances) {
    if (out.some((s) => s.id === a.source)) continue;
    const p = a.source.startsWith('key.') ? a.source.slice(4) : a.source;
    out.push({
      id: a.source,
      kind: 'key',
      name: `${providerName(p)} key`,
      families: [],
      billing_class: 'metered',
      overage: 'unknown',
      runs_on: 'cloud',
      concurrency: null,
      use: 'any',
      health: 'ready',
      reason: null,
      quotas: [allowanceReading(a, input.now)],
      models: [],
      ready_models: 0,
      payer: p,
      terms: null,
    });
  }
  for (const { card, billing } of input.engines) {
    const family = ENGINE_FAMILY[card.id];
    const against = card.terms.verdict === 'against' && !card.terms.accepted;
    let health: SourceHealth = against ? 'off' : (ENGINE_HEALTH[card.state] ?? 'off');
    let reason: string | null = against ? "Against this company's terms" : card.reason;
    const cls: BillingClass =
      billing.kind === 'plan'
        ? 'subscription'
        : billing.kind === 'key' || billing.kind === 'credit'
          ? 'metered'
          : 'unknown';
    // PV2a: an engine that bills a plan takes the plan's terms and readings. One that bills a key (Gemini
    // CLI with a Gemini API key) carries no plan; its maker's sign-in rule is the engine card's (Use anyway).
    const plan = billing.kind === 'plan' ? input.plans?.byEngine(card.id) : undefined;
    let quotas: QuotaReading[] = [noReading()];
    if (plan && input.plans) {
      const reported =
        input.plans.reports(plan.id, input.now) ??
        (card.allowance ? engineAllowanceReadings(card.allowance, input.now) : null);
      const counted = ancileCountReadings(card.usage, plan, input.now);
      quotas = reported?.length ? reported : counted.length ? counted : [noReading()];
      if (plan.verdict === 'against') {
        health = 'off';
        reason = 'Not allowed in other apps';
      } else if (!input.plans.confirmed(plan.id) && health !== 'off') {
        health = 'off';
        reason = `Confirm the ${plan.name}’s terms in Settings › Models › Accounts and plans first.`;
      }
    }
    out.push({
      id: `engine.${card.id}`,
      kind: 'engine',
      name: card.name,
      families: family ? [family] : [],
      billing_class: cls,
      overage: 'unknown',
      // An engine runs on this computer but sends its work to its maker.
      runs_on: 'cloud',
      concurrency: plan?.concurrency ?? null,
      use: plan?.use ?? 'any',
      health,
      reason,
      quotas,
      models: [card.model_id],
      ready_models: health === 'ready' ? 1 : 0,
      payer: billing.payer,
      terms: card.terms.verdict,
      ...(plan && { plan: plan.id }),
    });
  }
  return out.sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id),
  );
}

const KIND_ORDER: PaySourceKind[] = [
  'plan',
  'credit',
  'engine',
  'key',
  'openrouter',
  'node',
  'local',
  'offline',
];
