/**
 * ------------------------------------------------------------------
 *  Title    |  Plans you pay for, as payment sources
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2 · fabric.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One vocabulary for a subscription plan used through its
 *           |  maker's own tool: the verdict list (the maker's words,
 *           |  the link, the day it was checked, whether other apps may
 *           |  use it, interactive only or not, how many requests at
 *           |  once, the published limits and peak hours), the signed
 *           |  envelope nvx.sh serves it in, the card Settings shows,
 *           |  the two bus events, and the sentences Core and the
 *           |  Cockpit both print.
 *  How      |  Schemas for GET /plans, POST /plans/:id/confirm and the
 *           |  signed list. The fabric reads `use` and `concurrency`
 *           |  from an entry; the card reads the rest.
 *  Note     |  A reading is only ever the maker's own report through
 *           |  its own tool, or NVX Ancile's own count, and says which.
 *           |  Nothing here names a sign-in, a token or a file.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { QueueState, QuotaReading, QuotaWindow } from './fabric';

/** allowed · conditions · unclear (confirm once) · unclear_off (off by default, Use anyway) · against (left off). */
export const PLAN_VERDICTS = ['allowed', 'conditions', 'unclear', 'unclear_off', 'against'] as const;
export const PlanVerdict = z.enum(PLAN_VERDICTS);
export type PlanVerdict = z.infer<typeof PlanVerdict>;

/** How strict a verdict is: a list whose verdict for a plan rises here is a tightening. */
export const VERDICT_STRICTNESS: Record<PlanVerdict, number> = {
  allowed: 0,
  conditions: 1,
  unclear: 2,
  unclear_off: 3,
  against: 4,
};

/** A limit the maker publishes for one tier of the plan, in its own unit. */
export const PublishedLimit = z.object({
  /** The tier's name ("Pro"), or null when the plan has one. */
  tier: z.string().max(40).nullable(),
  window: QuotaWindow,
  amount: z.number().positive(),
  unit: z.enum(['requests', 'credits', 'prompts']),
});
export type PublishedLimit = z.infer<typeof PublishedLimit>;

/** Hours the maker calls peak, in the maker's own zone. */
export const PeakHours = z.object({
  days: z.enum(['weekdays', 'every_day']),
  from: z.string().regex(/^\d{2}:\d{2}$/),
  to: z.string().regex(/^\d{2}:\d{2}$/),
  /** The maker's zone as minutes east of UTC (UTC+8 is 480). */
  utc_offset_min: z.number().int().min(-720).max(840),
});
export type PeakHours = z.infer<typeof PeakHours>;

/** One plan in the verdict list. */
export const PlanEntry = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  /** As people read it: "Kimi Code plan". */
  name: z.string().max(60),
  maker: z.string().max(40),
  /** The short name a sentence uses: "Kimi allows only interactive use". */
  short: z.string().max(30),
  /** The engines (EH1) that carry it; `claude-code` is Claude Code. Empty: no engine here yet. */
  through: z.array(z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/)).max(12),
  /** The tools the maker names, in words, when NVX Ancile has no engine for them. */
  tools: z.string().max(240).nullable(),
  verdict: PlanVerdict,
  /** The maker's own words, quoted. */
  words: z.string().max(600).nullable(),
  source_url: z.string().url().nullable(),
  /** The day the words were read on the maker's page (YYYY-MM-DD). */
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The condition, in one plain line. */
  condition: z.string().max(240).nullable(),
  /** One more plain line (evidence that is a staff reply, a protocol in preview). */
  note: z.string().max(240).nullable(),
  /** interactive: only work a person starts and can watch (PV2 §3). */
  use: z.enum(['interactive', 'any']),
  /** Requests at once the terms allow; null: none stated. */
  concurrency: z.number().int().min(1).nullable(),
  /** Where its allowance is read: the maker's own report, else NVX Ancile's count. */
  reading: z.enum(['vendor_report', 'ancile_count']),
  published: z.array(PublishedLimit).max(12),
  published_url: z.string().url().nullable(),
  peak: PeakHours.nullable(),
});
export type PlanEntry = z.infer<typeof PlanEntry>;

/** The verdict list: built into each release, and served signed by nvx.sh between releases. */
export const VerdictList = z.object({
  /** Rises with each list ancile.nvx.sh signs; the built-in list's is the floor. */
  seq: z.number().int().min(1),
  issued_at: z.string(),
  plans: z.array(PlanEntry).min(1).max(60),
});
export type VerdictList = z.infer<typeof VerdictList>;

/**
 * The header a served verdict list carries: {alg:"EdDSA", kid, typ}. Only this typ is a list, and a licence
 * never carries it (license/verify.ts refuses it), so neither verifier takes the other's token.
 */
export const VERDICTS_TYP = 'ancile-verdicts+jws';
/** Who signs the list: the `iss` of its payload must say exactly this. */
export const VERDICTS_ISS = 'ancile.nvx.sh';
/** A static file, cached for an hour, fetched on start and then daily. */
export const VERDICTS_URL = 'https://ancile.nvx.sh/plans/verdicts.jws';

/**
 * One plan in a served list. The fields nvx.sh always sends say what may have changed (the verdict, who may
 * use it, the maker's words, link and checked day, the tools it goes through); a plan this release does not
 * know yet is added only when the list also names it (name, maker, short).
 */
export const VerdictsEntry = z.object({
  plan: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  through: z.array(z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/)).max(12),
  verdict: PlanVerdict,
  use: z.enum(['interactive', 'any']),
  words: z.string().max(600).nullable(),
  link: z.string().url().nullable(),
  checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().max(60).optional(),
  maker: z.string().max(40).optional(),
  short: z.string().max(30).optional(),
  condition: z.string().max(240).nullable().optional(),
  note: z.string().max(240).nullable().optional(),
  concurrency: z.number().int().min(1).nullable().optional(),
});
export type VerdictsEntry = z.infer<typeof VerdictsEntry>;

/** The payload of a served list (the middle part of its compact JWS). */
export const VerdictsPayload = z.object({
  v: z.literal(1),
  iss: z.string().max(80),
  seq: z.number().int().min(1),
  issued_at: z.string(),
  entries: z.array(VerdictsEntry).min(1).max(60),
});
export type VerdictsPayload = z.infer<typeof VerdictsPayload>;

/**
 * How the last check of a served list went. Every one but `applied` keeps the list in force: a stale seq (at
 * or below the highest accepted), a wrong typ, iss or kid, a bad signature, no key yet, or no answer.
 */
export const VERDICT_CHECK_OUTCOMES = [
  'applied',
  'stale_seq',
  'bad_signature',
  'unknown_kid',
  'wrong_typ',
  'wrong_iss',
  'no_key',
  'invalid',
  'unreachable',
  'off',
] as const;
export const VerdictCheckOutcome = z.enum(VERDICT_CHECK_OUTCOMES);
export type VerdictCheckOutcome = z.infer<typeof VerdictCheckOutcome>;

/** Which list is in force, and how the last check went. */
export const VerdictListStatus = z.object({
  from: z.enum(['built_in', 'nvx_sh']),
  seq: z.number().int().min(1),
  issued_at: z.string(),
  last_check: z.string().nullable(),
  last_outcome: VerdictCheckOutcome.nullable(),
});
export type VerdictListStatus = z.infer<typeof VerdictListStatus>;

/** Where a plan card stands. */
export const PLAN_CARD_STATES = [
  'connecting',
  'needs_tool',
  'connected',
  'approaching',
  'exhausted',
  'waiting',
  'signed_out',
  'not_allowed',
  'unclear',
] as const;
export const PlanCardState = z.enum(PLAN_CARD_STATES);
export type PlanCardState = z.infer<typeof PlanCardState>;

/** GET /plans: one plan as Settings › Models › Accounts and plans › Plans shows it. */
export const PlanCard = z.object({
  plan: PlanEntry,
  state: PlanCardState,
  /** The card's one line at rest. */
  line: z.string().max(300),
  /** Its payment source in the fabric (claude.plan, engine.kimi), or null with no engine here. */
  source: z.string().nullable(),
  /** The engine that carries it, for Sign in and Set up. */
  engine: z.string().nullable(),
  engine_name: z.string().nullable(),
  /** You confirmed the terms as they stand now. */
  confirmed: z.boolean(),
  quotas: z.array(QuotaReading),
  /** The maker's peak hours are on now. */
  peak_now: z.boolean(),
  peak_words: z.string().nullable(),
  /** The published limits, one line each ("Pro: 12,000 credits per 5 hours"). */
  published_words: z.array(z.string()),
  queue: QueueState.nullable(),
  /**
   * EH1c: the maker's own report could not be read, so the line is NVX Ancile's count; the card says so on hover.
   * Absent when there is nothing to say.
   */
  report_note: z.string().max(200).nullable().optional(),
});
export type PlanCard = z.infer<typeof PlanCard>;

export const PlanCardList = z.object({ items: z.array(PlanCard), verdicts: VerdictListStatus });
export type PlanCardList = z.infer<typeof PlanCardList>;

/** POST /plans/:id/confirm: you read the maker's words checked on this day, and connect. */
export const ConfirmPlanRequest = z
  .object({
    confirm: z.literal(true),
    checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type ConfirmPlanRequest = z.infer<typeof ConfirmPlanRequest>;

/** What a confirmation keeps (settings `plans.confirmed`): the verdict and the words' date you saw. */
export const PlanConfirmation = z.object({
  at: z.string(),
  verdict: PlanVerdict,
  checked_on: z.string(),
});
export type PlanConfirmation = z.infer<typeof PlanConfirmation>;

/* ---- Bus events (IB1): in plan-topics.ts, so bus.ts stays small ---------------------------- */

export * from './plan-topics';

/* ---- Words shared by Core and the Cockpit ---------------------------------------------------- */

export const PLAN_VERDICT_WORDS: Record<PlanVerdict, string> = {
  allowed: 'Allowed',
  conditions: 'Allowed with conditions',
  unclear: 'Unclear',
  unclear_off: 'Unclear, off by default',
  against: 'Not allowed in other apps',
};

/** PV2 §3, word for word: what an automation's card says about an interactive-only plan. */
export const planRefusalWords = (p: Pick<PlanEntry, 'short'>): string =>
  `This automation can't use the ${p.short} plan: ${p.short} allows only interactive use. Choose a key or another plan.`;

/** A reading whose reset passed with no fresh report. */
export const waitingWords = (p: Pick<PlanEntry, 'short'>): string => `Waiting for ${p.short}'s next report`;

/** The payer a receipt names: never $0 for plan use. */
export function receiptPayerWords(b: {
  kind: 'plan' | 'key' | 'credit' | 'local' | 'rented' | 'none';
  plan?: string | null;
}): string {
  switch (b.kind) {
    case 'plan':
      return b.plan ? `your ${b.plan.replace(/^your /i, '')}` : 'your plan';
    case 'key':
      return 'API key, pay per use';
    case 'credit':
      return 'your included credit';
    case 'local':
      return 'your own machines';
    case 'rented':
      return 'your GPU node';
    case 'none':
      return 'nothing: an offline test model';
  }
}

const WINDOW_HOURS: Partial<Record<QuotaWindow, string>> = {
  session: '5 hours',
  week: '7 days',
  day: 'a day',
  month: 'a month',
};

/** "Used through NVX Ancile: 12 turns in 5 hours". */
export const ancileCountWords = (turns: number, window: QuotaWindow): string =>
  `Used through NVX Ancile: ${turns.toLocaleString('en-GB')} ${turns === 1 ? 'turn' : 'turns'} in ${WINDOW_HOURS[window] ?? 'this window'}`;

const UNIT_WORDS: Record<PublishedLimit['unit'], string> = {
  requests: 'requests',
  credits: 'credits',
  prompts: 'prompts',
};
const PER_WORDS: Partial<Record<QuotaWindow, string>> = {
  session: 'per 5 hours',
  week: 'a week',
  day: 'a day',
  month: 'a month',
};

/** "Pro: 12,000 credits per 5 hours". */
export const publishedWords = (l: PublishedLimit): string =>
  `${l.tier ? `${l.tier}: ` : ''}${l.amount.toLocaleString('en-GB')} ${UNIT_WORDS[l.unit]} ${PER_WORDS[l.window] ?? ''}`.trim();

const hhmm12 = (t: string): string => {
  const [h = 0, m = 0] = t.split(':').map(Number);
  const ap = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
};

/** "Peak hours: weekdays, 2:00 pm to 6:00 pm (UTC+8)". */
export function peakWords(p: PeakHours): string {
  const off = p.utc_offset_min;
  const zone = `UTC${off >= 0 ? '+' : '-'}${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? `:${String(Math.abs(off) % 60).padStart(2, '0')}` : ''}`;
  return `Peak hours: ${p.days === 'weekdays' ? 'weekdays' : 'every day'}, ${hhmm12(p.from)} to ${hhmm12(p.to)} (${zone})`;
}

/** Is it peak time now, in the maker's zone? */
export function isPeak(p: PeakHours, now: number): boolean {
  const local = new Date(now + p.utc_offset_min * 60_000);
  const day = local.getUTCDay();
  if (p.days === 'weekdays' && (day === 0 || day === 6)) return false;
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [fh = 0, fm = 0] = p.from.split(':').map(Number);
  const [th = 0, tm = 0] = p.to.split(':').map(Number);
  return mins >= fh * 60 + fm && mins < th * 60 + tm;
}

/** The once-per-thread note before the first billed call after a plan runs out. */
export function billedNoteWords(planName: string, toName: string): string {
  const yours = (n: string) =>
    /^(your|the) /i.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : `your ${n}`;
  return `This thread now bills ${yours(toName)}, pay per use, instead of ${yours(planName)}.`;
}
