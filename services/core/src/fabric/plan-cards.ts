/**
 * ------------------------------------------------------------------
 *  Title    |  Plan cards: where each plan stands
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2a §3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One card per plan in the verdict list, for Settings ›
 *           |  Models › Accounts and plans › Plans: its state, its one
 *           |  line at rest, its readings, its published limits and
 *           |  peak hours, and the engine that carries it.
 *  How      |  Pure, from the list, your confirmations, the fabric's
 *           |  sources and queues, and the engines' cards. The order of
 *           |  the verdict: not allowed; unclear and off by default
 *           |  until Use anyway; terms not confirmed (connecting); no
 *           |  engine here or one not set up (needs a tool); signed
 *           |  out; then the readings (exhausted, approaching, waiting
 *           |  for a report, connected).
 *  Note     |  Claude's plan was connected before PV2 through Claude
 *           |  Code's own card: its card shows the terms and asks
 *           |  nothing new.
 * ------------------------------------------------------------------
 */

import {
  ancileCountWords,
  type EngineCard,
  type FabricSource,
  isPeak,
  type PlanCard,
  type PlanCardState,
  type PlanEntry,
  peakWords,
  publishedWords,
  type QueueState,
  type QuotaReading,
  waitingWords,
} from '@nvx/contracts';
import { backAtOf, tightest } from './quota';

export interface PlanCardInputs {
  plans: readonly PlanEntry[];
  confirmed: (planId: string) => boolean;
  sources: readonly FabricSource[];
  engines: readonly EngineCard[];
  queues: readonly QueueState[];
  now: number;
  /** A time as the person reads it (12-hour). */
  time: (iso: string) => string;
  /** EH1c: why a plan shows NVX Ancile's count although its maker reports one (its tool's reply could not be read). */
  reportNote?: (planId: string) => string | null;
}

const WINDOW_WORDS: Record<string, string> = {
  session: '5-hour',
  week: 'weekly',
  week_model: 'weekly model',
  day: 'daily',
  month: 'monthly',
  cycle: 'cycle',
  other: 'current',
};

/** The line for a reading: the maker's figure, or NVX Ancile's own count, said as such. */
function readingLine(q: QuotaReading, time: (iso: string) => string): string {
  if (q.from === 'ancile_count') {
    const base = ancileCountWords(q.used_amount ?? 0, q.window);
    return q.used !== null && q.limit_amount
      ? `${base}, at least ${Math.round(q.used * 100)}% of the published limit`
      : base;
  }
  const pct = q.used === null ? null : Math.round(q.used * 100);
  const reset = q.resets_at ? `, resets ${time(q.resets_at)}` : '';
  return pct === null
    ? 'Ready. The maker has not reported a figure yet.'
    : `${pct}% of the ${WINDOW_WORDS[q.window] ?? 'current'} limit used${reset}`;
}

function stateOfReadings(qs: readonly QuotaReading[], plan: PlanEntry): PlanCardState {
  if (qs.some((q) => q.state === 'exhausted')) return 'exhausted';
  if (qs.some((q) => q.state === 'approaching' && !q.stale)) return 'approaching';
  const vendor = qs.filter((q) => q.from === 'vendor_report');
  if (plan.reading === 'vendor_report' && vendor.length && vendor.every((q) => q.stale)) return 'waiting';
  return 'connected';
}

function reportNoteOf(input: PlanCardInputs, planId: string): { report_note?: string } {
  const note = input.reportNote?.(planId) ?? null;
  return note ? { report_note: note } : {};
}

export function buildPlanCards(input: PlanCardInputs): PlanCard[] {
  return input.plans.map((plan) => card(plan, input));
}

function card(plan: PlanEntry, input: PlanCardInputs): PlanCard {
  const isClaude = plan.through.includes('claude-code');
  const engineCard = isClaude ? undefined : input.engines.find((e) => plan.through.includes(e.id));
  const sourceId = isClaude ? 'claude.plan' : engineCard ? `engine.${engineCard.id}` : null;
  const source = sourceId ? input.sources.find((s) => s.id === sourceId) : undefined;
  const confirmed = isClaude || input.confirmed(plan.id);
  const quotas = (source?.quotas ?? []).filter((q) => q.from !== 'none');
  const base = {
    plan,
    source: source ? source.id : null,
    engine: isClaude ? 'claude-code' : (engineCard?.id ?? null),
    engine_name: isClaude ? 'Claude Code' : (engineCard?.name ?? null),
    confirmed,
    quotas,
    peak_now: plan.peak ? isPeak(plan.peak, input.now) : false,
    peak_words: plan.peak ? peakWords(plan.peak) : null,
    published_words: plan.published.map(publishedWords),
    queue: (sourceId && input.queues.find((q) => q.source === sourceId)) || null,
    ...reportNoteOf(input, plan.id),
  };
  const say = (state: PlanCardState, line: string): PlanCard => ({ ...base, state, line });

  if (plan.verdict === 'against')
    return say('not_allowed', `${plan.maker}’s terms do not allow other apps to use it. It stays off.`);
  if (plan.verdict === 'unclear_off' && !(engineCard?.terms.accepted || input.confirmed(plan.id)))
    return say(
      'unclear',
      // The risk itself is the confirm block's to say, once; the line says what is not known.
      plan.note ?? 'Unclear, off by default.',
    );
  if (!confirmed)
    return say(
      'connecting',
      `Read ${plan.maker}’s terms, then confirm to use the plan through its own tool.`,
    );
  if (!plan.through.length)
    return say('needs_tool', `NVX Ancile has no engine for it yet. ${plan.tools ?? ''}`.trim());
  if (isClaude) {
    if (!source) return say('needs_tool', 'Install and sign in to Claude Code to use this plan.');
    if (source.health === 'signed_out') return say('signed_out', 'Signed out of Claude Code');
  } else {
    if (!engineCard) return say('needs_tool', `Set up ${plan.through[0]} in Engines first.`);
    if (engineCard.state === 'signed_out' || engineCard.sign_in === 'signed_out')
      return say('signed_out', `Signed out of ${engineCard.name}`);
    if (
      engineCard.state !== 'ready' &&
      engineCard.state !== 'needs_confirmation' &&
      engineCard.state !== 'against_terms'
    )
      return say(
        'needs_tool',
        `Set up ${engineCard.name} in Engines first. ${engineCard.reason ?? ''}`.trim(),
      );
  }

  const state = stateOfReadings(quotas, plan);
  if (state === 'exhausted') {
    const back = backAtOf(quotas);
    return say(
      'exhausted',
      `Out${back ? ` until ${input.time(back)}` : ''}. New turns use the next source in your order.`,
    );
  }
  if (state === 'waiting') return say('waiting', waitingWords(plan));
  const t = tightest(quotas.filter((q) => !q.stale)) ?? quotas.find((q) => q.from === 'ancile_count') ?? null;
  const line = t ? readingLine(t, input.time) : 'Ready. The maker reports no allowance here.';
  return say(state, line);
}
