/**
 * ------------------------------------------------------------------
 *  Title    |  The model fabric and payment sources
 *  Ref      |  roadmap FB1, PS1 · docs/models.md (Payment sources)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One vocabulary for every way a model can be paid for:
 *           |  a plan through its maker's own tool, included credit,
 *           |  a key, OpenRouter credit, an engine, a GPU node, this
 *           |  computer. Each source says how it bills, what happens
 *           |  past its allowance, where it runs and how full its
 *           |  allowance is, in one of five truthful states.
 *  How      |  Schemas for GET /fabric and PUT /fabric/orders/:family,
 *           |  plus the words Core and the Cockpit both show (a seam
 *           |  note, a meter, the paid-by line), so the two never
 *           |  disagree.
 *  Note     |  Vocabulary from the OmniRoute study (23 Oct, MIT, ideas
 *           |  only): billing class, overage behaviour, five quota
 *           |  states where unknown is never exhausted, the plan
 *           |  ladder and the one-at-a-time queue. A reading is only
 *           |  ever what the vendor reports through its own tool or a
 *           |  documented API, or Ancile's own count, and says which.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import type { ModelBilling } from './billing';

/** How a connection is paid for: a plan with allowances, per use, nothing at all, or not known. */
export const BILLING_CLASSES = ['subscription', 'metered', 'keyless', 'unknown'] as const;
export const BillingClass = z.enum(BILLING_CLASSES);
export type BillingClass = z.infer<typeof BillingClass>;

/** What happens past the allowance: the vendor refuses, it bills on, or nobody has said. */
export const OVERAGE_BEHAVIOURS = ['hard_stop', 'meters_to_paid', 'unknown'] as const;
export const OverageBehaviour = z.enum(OVERAGE_BEHAVIOURS);
export type OverageBehaviour = z.infer<typeof OverageBehaviour>;

/**
 * Five truthful states. healthy: a reading below the warning line. approaching: at or past it.
 * exhausted: the vendor itself said no more (a refusal, a rejected status, 100% in its report).
 * unavailable: the vendor offers no reading for this source at all. unknown: a reading can come but
 * none is fresh (none yet, or its window has reset since). Only exhausted ever stops routing.
 */
export const QUOTA_STATES = ['healthy', 'approaching', 'exhausted', 'unavailable', 'unknown'] as const;
export const QuotaState = z.enum(QUOTA_STATES);
export type QuotaState = z.infer<typeof QuotaState>;

/** Where a reading came from. Never a sign-in token, never a private endpoint. */
export const READING_FROM = ['vendor_report', 'vendor_refusal', 'ancile_count', 'published', 'none'] as const;
export const ReadingFrom = z.enum(READING_FROM);
export type ReadingFrom = z.infer<typeof ReadingFrom>;

export const QUOTA_WINDOWS = ['session', 'week', 'week_model', 'day', 'month', 'cycle', 'other'] as const;
export const QuotaWindow = z.enum(QUOTA_WINDOWS);
export type QuotaWindow = z.infer<typeof QuotaWindow>;

export const QuotaReading = z.object({
  /** The vendor's window id (five_hour, seven_day…), or cycle, month, day for Ancile's counts. */
  id: z.string().max(60),
  window: QuotaWindow,
  /** The vendor's own label for a model window ("Opus"), else null. */
  label: z.string().max(60).nullable(),
  /** Share used, 0 upwards (Ancile's own count can pass 1); null when there is no figure. */
  used: z.number().min(0).nullable(),
  /** The amount used and the limit, when the reading is an amount (dollars, neurons, requests). */
  used_amount: z.number().min(0).nullable().optional(),
  limit_amount: z.number().min(0).nullable().optional(),
  /** PV2a adds credits (a plan's own unit) and turns (NVX Ancile's count of what it sent through a plan). */
  unit: z.enum(['usd', 'requests', 'neurons', 'tokens', 'credits', 'turns']).nullable().optional(),
  resets_at: z.string().nullable(),
  state: QuotaState,
  from: ReadingFrom,
  /** When the reading was taken; null when there is none. */
  read_at: z.string().nullable(),
  /** The figure is older than its own reset: shown grey, "Waiting for the next report". */
  stale: z.boolean(),
  /** Use outside Ancile is not seen (Ancile's count, a plan you also use elsewhere): the room left may be lower. */
  may_be_lower: z.boolean(),
});
export type QuotaReading = z.infer<typeof QuotaReading>;

/** What kind of source this is. plan: a subscription used through its maker's own tool. */
export const PAY_SOURCE_KINDS = [
  'plan',
  'credit',
  'key',
  'openrouter',
  'engine',
  'node',
  'local',
  'offline',
] as const;
export const PaySourceKind = z.enum(PAY_SOURCE_KINDS);
export type PaySourceKind = z.infer<typeof PaySourceKind>;

/** Where prompts sent to the source are processed. Private notebooks use only the first two. */
export const RUNS_ON = ['this_computer', 'your_network', 'rented', 'cloud'] as const;
export const RunsOn = z.enum(RUNS_ON);
export type RunsOn = z.infer<typeof RunsOn>;

export const SOURCE_HEALTH = [
  'ready',
  'degraded',
  'signed_out',
  'needs_key',
  'off',
  'offline',
  'paused',
] as const;
export const SourceHealth = z.enum(SOURCE_HEALTH);
export type SourceHealth = z.infer<typeof SourceHealth>;

export const FabricSource = z.object({
  /** claude.plan, claude.credit, key.<provider>, openrouter, engine.<id>, node, local, offline. */
  id: z.string().regex(/^[a-z][a-z0-9_.:-]{0,79}$/),
  kind: PaySourceKind,
  /** As people read it: "Claude subscription", "Included credit", "Anthropic key". */
  name: z.string().max(80),
  /** The model families it pays for (canonical: anthropic, openai, zai…); empty: any family it lists. */
  families: z.array(z.string().max(40)),
  billing_class: BillingClass,
  overage: OverageBehaviour,
  runs_on: RunsOn,
  /** At most this many requests at once (a one-at-a-time plan is 1); null: no limit known. */
  concurrency: z.number().int().min(1).nullable(),
  /** interactive: the plan's terms allow only work you start and watch (PV2). */
  use: z.enum(['interactive', 'any']),
  health: SourceHealth,
  /** Why it is not ready, in words; null when it is. */
  reason: z.string().max(240).nullable(),
  quotas: z.array(QuotaReading),
  /** The model ids it serves (aliases left out). */
  models: z.array(z.string()),
  /** How many of them can answer now. */
  ready_models: z.number().int().min(0),
  /** For a receipt: the plan's name, the provider, or null. */
  payer: z.string().max(60).nullable(),
  /** The maker's terms for engines (EH1); null for everything else. */
  terms: z.enum(['allowed', 'conditions', 'unclear', 'against']).nullable(),
  /** PV2a: the plan in the verdict list this source pays from (claude, kimi…), when it is one. */
  plan: z.string().max(40).nullable().optional(),
});
export type FabricSource = z.infer<typeof FabricSource>;

/** A limit you set on one source. percent: of a plan window. usd: Ancile's count of receipts. */
export const SourceLimit = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z
    .object({
      kind: z.literal('percent'),
      window: z.enum(['session', 'week', 'week_model', 'cycle', 'month', 'day']),
      percent: z.number().int().min(1).max(100),
    })
    .strict(),
  z
    .object({
      kind: z.literal('usd'),
      per: z.enum(['cycle', 'month', 'day']),
      usd: z.number().positive().max(100_000),
    })
    .strict(),
]);
export type SourceLimit = z.infer<typeof SourceLimit>;

export const OrderEntry = z
  .object({
    source: z.string().max(80),
    limit: SourceLimit,
    /** Off: never used for this family, wherever it sits. */
    on: z.boolean(),
  })
  .strict();
export type OrderEntry = z.infer<typeof OrderEntry>;

/** When every source in an order is at its limit: wait for the first reset, ask, or use a cheaper model. */
export const ALL_OUT_CHOICES = ['wait', 'ask', 'cheaper'] as const;
export const AllOutChoice = z.enum(ALL_OUT_CHOICES);
export type AllOutChoice = z.infer<typeof AllOutChoice>;

export const PaymentOrder = z
  .object({
    /** The canonical family the order is for (anthropic, openai, zai…). */
    family: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    entries: z.array(OrderEntry).min(1).max(12),
    when_all_out: AllOutChoice,
  })
  .strict();
export type PaymentOrder = z.infer<typeof PaymentOrder>;

/** PUT /fabric/orders/:family. */
export const SavePaymentOrderRequest = PaymentOrder.omit({ family: true }).strict();
export type SavePaymentOrderRequest = z.infer<typeof SavePaymentOrderRequest>;

/** One source's meter against the limit you set. */
export const SourceMeter = z.object({
  family: z.string(),
  source: z.string(),
  limit: SourceLimit,
  /** Share of your limit used, 0 upwards; null with no reading. */
  used: z.number().min(0).nullable(),
  state: z.enum(['under', 'near', 'at_limit', 'no_reading', 'no_limit']),
  /** One line: "62% of your 80% weekly limit", "$12.40 of $20 this month". */
  words: z.string(),
  from: ReadingFrom,
  /** When the reading behind it was taken: a plan's report lags its use, and the meter says how old it is. */
  read_at: z.string().nullable().optional(),
  stale: z.boolean(),
  may_be_lower: z.boolean(),
});
export type SourceMeter = z.infer<typeof SourceMeter>;

/** Why the source changed: your limit, the vendor ran out, a failure, a pin's fallback, the ladder, the all-out choice. */
export const SEAM_CAUSES = [
  'limit',
  'exhausted',
  'failure',
  'pinned_limit',
  'ladder',
  'cheaper',
  'private',
  // PV2a: work nobody is watching (a schedule, a trigger) may not use a plan whose terms allow only interactive use.
  'interactive_only',
  // BG1: a spend cap you set was reached, or a free allowance reached its margin (the switch happens before the edge).
  'cap',
  'allowance',
  // FR1b: a free offer the catalogue does not let routing use right now (paused, gone, out of quota, a window too small).
  'free_offer',
] as const;
export const SeamCause = z.enum(SEAM_CAUSES);
export type SeamCause = z.infer<typeof SeamCause>;

export const SourceSeam = z.object({
  family: z.string().nullable(),
  from_source: z.string(),
  to_source: z.string().nullable(),
  cause: SeamCause,
  /** The note the thread shows, in words. */
  words: z.string(),
  /** When the source left comes back, when known. */
  back_at: z.string().nullable(),
  /** PV2a: the answer moves from a plan to a source that bills per use (the thread says so once). */
  billed: z.boolean().optional(),
});
export type SourceSeam = z.infer<typeof SourceSeam>;

/** A plan that ran out stepped up one rung, and comes back on reset. */
export const LadderStep = z.object({
  family: z.string().nullable(),
  source: z.string(),
  /** The rung now used instead; null when nothing is left. */
  to_source: z.string().nullable(),
  stepped_at: z.string(),
  /** The vendor's reset; null when it did not say (the next fresh reading decides). */
  returns_at: z.string().nullable(),
});
export type LadderStep = z.infer<typeof LadderStep>;

export const QueueState = z.object({
  source: z.string(),
  running: z.number().int().min(0),
  waiting: z.number().int().min(0),
  limit: z.number().int().min(1),
});
export type QueueState = z.infer<typeof QueueState>;

/** The status bar's instrument: the tightest allowance, and a line per kind. */
export const FabricHealth = z.object({
  tightest: z
    .object({
      source: z.string(),
      name: z.string(),
      /** Share used of the tightest reading or limit, 0 to 1 (clamped). */
      used: z.number().min(0).max(1),
      state: QuotaState,
      words: z.string(),
    })
    .nullable(),
  lines: z.array(
    z.object({
      kind: z.enum(['plans', 'credits', 'allowances', 'keys', 'engines', 'nodes', 'local']),
      state: z.enum(['ok', 'warn', 'out', 'off']),
      words: z.string(),
    }),
  ),
  /** Something here needs you: a source at its limit or out. */
  attention: z.boolean(),
  /** BG1: the last switch for money in the past day (a cap, a free allowance's margin, no credit). Quiet: absent unless one happened. */
  switched: z.object({ words: z.string(), at: z.string() }).nullable().optional(),
});
export type FabricHealth = z.infer<typeof FabricHealth>;

/** GET /fabric. */
export const FabricSnapshot = z.object({
  sources: z.array(FabricSource),
  /** Saved orders, plus a suggested order for every family with two or more sources (saved: false). */
  orders: z.array(PaymentOrder.extend({ saved: z.boolean() })),
  meters: z.array(SourceMeter),
  ladder: z.array(LadderStep),
  queues: z.array(QueueState),
  health: FabricHealth,
  at: z.string(),
});
export type FabricSnapshot = z.infer<typeof FabricSnapshot>;

/** In my order (the default), or one source pinned ("Haiku · Included credit"). */
export const SourcePin = z.union([z.literal('order'), z.string().regex(/^[a-z][a-z0-9_.:-]{0,79}$/)]);
export type SourcePin = z.infer<typeof SourcePin>;

/**
 * The source a recorded billing paid from. A billing written since the fabric names it; an older one
 * is read from its kind and payer, so a receipt from before still counts against the right meter.
 */
export function sourceOfBilling(
  b: Pick<ModelBilling, 'kind' | 'payer'> & { source?: string | undefined },
): string {
  if (b.source) return b.source;
  switch (b.kind) {
    case 'plan':
      return 'claude.plan';
    case 'credit':
      return 'claude.credit';
    case 'key':
      return b.payer === 'openrouter' ? 'openrouter' : `key.${(b.payer ?? 'unknown').toLowerCase()}`;
    case 'local':
      return 'local';
    case 'rented':
      return 'node';
    case 'none':
      return 'offline';
  }
}

/* ---- Words shared by Core and the Cockpit ---------------------------------------------------- */

const FAMILY_NAMES: Record<string, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  google: 'Gemini',
  zai: 'Z.ai',
  deepseek: 'DeepSeek',
  moonshot: 'Kimi',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  mistral: 'Mistral',
  github: 'GitHub Copilot',
  cursor: 'Cursor',
};

/** A family as people read it. */
export const familyName = (family: string): string =>
  FAMILY_NAMES[family] ?? family.charAt(0).toUpperCase() + family.slice(1);

const WINDOW_WORDS: Record<string, string> = {
  session: '5-hour',
  week: 'weekly',
  week_model: 'weekly model',
  day: 'daily',
  month: 'monthly',
  cycle: 'cycle',
};

/** "80% of the weekly limit", "$200 a cycle", "No limit". */
export function limitWords(l: SourceLimit): string {
  if (l.kind === 'none') return 'No limit';
  if (l.kind === 'percent')
    return l.window === 'cycle' || l.window === 'month' || l.window === 'day'
      ? `${l.percent}% of the ${WINDOW_WORDS[l.window]} allowance`
      : `${l.percent}% of the ${WINDOW_WORDS[l.window]} limit`;
  const usd = Number.isInteger(l.usd) ? `$${l.usd}` : `$${l.usd.toFixed(2)}`;
  return `Up to ${usd} a ${l.per === 'cycle' ? 'cycle' : l.per}`;
}

/** The line a thread shows when the source changes. Plain, one sentence, no blame. */
export function seamWords(s: {
  cause: SeamCause;
  fromName: string;
  toName: string | null;
  limit?: SourceLimit | null;
  backAt?: string | null;
  /** How a time reads for the person (12-hour); Core passes an ISO formatter, the Cockpit its own. */
  time?: (iso: string) => string;
  /** FR1b: the catalogue's reason, in a sentence, for a free offer left out. */
  why?: string | null;
}): string {
  // "Your own machines" is a name at the start of a sentence and "your own machines" inside one.
  const mid = (n: string) => (n.startsWith('Your ') ? `your ${n.slice(5)}` : n);
  const to = s.toName ? mid(s.toName) : 'another model';
  const back = s.backAt && s.time ? ` until ${s.time(s.backAt)}` : '';
  switch (s.cause) {
    case 'limit':
      return `${s.fromName} reached your limit${s.limit && s.limit.kind !== 'none' ? ` (${limitWords(s.limit).toLowerCase()})` : ''}, so ${to} answers from here.`;
    case 'exhausted':
      return `${s.fromName} has run out${back}, so ${to} answers from here.`;
    case 'ladder':
      return `${s.fromName} is still out${back}, so ${to} answers.`;
    case 'failure':
      return `${s.fromName} stopped answering, so ${to} carried on from here.`;
    case 'pinned_limit':
      return `The pinned source, ${mid(s.fromName)}, is at your limit, so its fallback ${to} answers.`;
    case 'cheaper':
      return `Every way to pay for this model is at your limit, so ${to}, a cheaper model, answers.`;
    case 'private':
      return `This notebook is private, so ${to}, which runs on your own machines, answers instead of ${mid(s.fromName)}.`;
    case 'interactive_only':
      return `${s.fromName} allows only work you start and watch, so ${to} answers this automation.`;
    case 'cap':
      return `${s.fromName} reached a spend cap you set${back}, so ${to} answers from here.`;
    case 'allowance':
      return `${s.fromName} is near the end of its free allowance${back}, so ${to} answers before it runs out.`;
    case 'free_offer':
      return `${s.fromName} is a free offer that cannot be used right now. ${s.why ? `${s.why.trim()} ` : ''}${s.backAt && s.time ? `Back at ${s.time(s.backAt)}. ` : ''}${s.toName ?? 'Another model'} answers instead.`;
  }
}

/** One line for an engine card or a receipt: how answers from this source are paid for. */
export function paidByWords(s: Pick<FabricSource, 'kind' | 'name' | 'billing_class' | 'payer'>): string {
  switch (s.kind) {
    case 'plan':
      return `Paid from your ${s.name.replace(/^your /i, '')}: counts against its plan limits`;
    case 'credit':
      return 'Paid from your included monthly credit, then your bought balance';
    case 'key':
      return `Paid per use on your ${s.name.replace(/^your /i, '')}`;
    case 'openrouter':
      return 'Paid from your OpenRouter credit';
    case 'engine':
      return s.billing_class === 'subscription'
        ? `Paid from your ${s.payer ?? 'plan'} plan, through the engine`
        : s.billing_class === 'metered'
          ? `Paid per use on your ${s.payer ?? 'provider'} key, through the engine`
          : 'How this engine is paid for is not known yet';
    case 'node':
      return 'Paid by the hour for your GPU node';
    case 'local':
      return 'Free: runs on your own machines';
    case 'offline':
      return 'Free: offline test model';
  }
}

/** The class as one word, for a help mark. */
export const BILLING_WORDS: Record<BillingClass, string> = {
  subscription: 'Plan',
  metered: 'Pay per use',
  keyless: 'Free',
  unknown: 'Not known',
};

export const OVERAGE_WORDS: Record<OverageBehaviour, string> = {
  hard_stop: 'Stops at the limit',
  meters_to_paid: 'Bills on past the limit',
  unknown: 'Not known past the limit',
};

export const READING_WORDS: Record<ReadingFrom, string> = {
  vendor_report: "From the maker's own report",
  vendor_refusal: 'The maker refused a request',
  ancile_count: "NVX Ancile's own count of its receipts",
  published: "The maker's published limit",
  none: 'No reading',
};
