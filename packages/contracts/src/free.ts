/**
 * ------------------------------------------------------------------
 *  Title    |  The free catalogue: what is free, for how long, on what terms
 *  Ref      |  roadmap FR1 · spec FR1 · modelwatch.ts, budget.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Free models appear, change their limits and vanish every
 *           |  week. One list says which offers exist now, their limits,
 *           |  the free variant's context window, how the provider treats
 *           |  your data, when each was first and last seen, when it is
 *           |  known or expected to end, whether it is a stealth model,
 *           |  and whether it may be used (usable, paused, quarantined).
 *  How      |  Core checks once a day (on the model watch's scheduler):
 *           |  OpenRouter's public list (priced zero), models.dev (priced
 *           |  zero), a table of providers' official free tiers (each
 *           |  entry with its public link and the date it was read), the
 *           |  models on this computer and the plans you already pay for.
 *           |  An offer is usable only when the provider's own answer
 *           |  backs it, or two third-party sources agree.
 *  Note     |  Data terms are read from the provider's own terms, never
 *           |  guessed: where nothing in our material confirms them they
 *           |  are `unknown`, and unknown counts as may train. A private
 *           |  notebook never uses a stealth or unknown-owner model, nor
 *           |  any offer whose terms are not at least "kept 30 days".
 * ------------------------------------------------------------------
 */
import { z } from 'zod';

/** How a provider treats what you send, best first. unknown counts as may train (never better). */
export const DATA_TERMS = ['zero_retention', 'kept_30_days', 'human_review', 'may_train', 'unknown'] as const;
export const DataTerms = z.enum(DATA_TERMS);
export type DataTerms = z.infer<typeof DataTerms>;

const RANK: Record<DataTerms, number> = {
  zero_retention: 0,
  kept_30_days: 1,
  human_review: 2,
  may_train: 3,
  unknown: 3,
};

/** Higher is worse. */
export const termsRank = (t: DataTerms): number => RANK[t];

/** True when `after` treats your data worse than `before`. */
export const termsGotWorse = (before: DataTerms, after: DataTerms): boolean => RANK[after] > RANK[before];

/** The badge: short, sentence case. */
export const TERMS_WORDS: Record<DataTerms, string> = {
  zero_retention: 'Not kept',
  kept_30_days: 'Kept up to 30 days',
  human_review: 'May be read by people',
  may_train: 'May train on it',
  unknown: 'Terms unknown',
};

/** One sentence for a tooltip. */
export const TERMS_LONG: Record<DataTerms, string> = {
  zero_retention: 'The provider says it does not keep or train on what you send.',
  kept_30_days: 'The provider may keep what you send for up to 30 days, for safety.',
  human_review: 'People at the provider may read what you send, and it may improve their products.',
  may_train: 'The provider may train on what you send.',
  unknown: 'Nothing we could confirm says what the provider does with what you send. Treated as may train.',
};

export const FREE_KINDS = ['model', 'tier', 'local', 'plan'] as const;
export const FreeKind = z.enum(FREE_KINDS);
export type FreeKind = z.infer<typeof FreeKind>;

/** Where a claim "this is free" came from. */
export const FREE_SOURCES = ['openrouter', 'models_dev', 'provider_table', 'local', 'plan'] as const;
export const FreeSource = z.enum(FREE_SOURCES);
export type FreeSource = z.infer<typeof FreeSource>;

export const FREE_STATUSES = ['usable', 'unconfirmed', 'paused', 'quarantined', 'gone'] as const;
export const FreeStatus = z.enum(FREE_STATUSES);
export type FreeStatus = z.infer<typeof FreeStatus>;

const count = z.number().int().positive().nullable();

/** What the provider allows for free. Every figure is null when the provider's page does not say. */
export const FreeLimits = z
  .object({
    requests_per_minute: count,
    requests_per_day: count,
    requests_per_month: count,
    tokens_per_minute: count,
    tokens_per_day: count,
    tokens_per_month: count,
    /** What the figures leave out ("10,000 neurons a day, resets 00:00 UTC"; "per project"). */
    note: z.string().max(400).nullable(),
  })
  .strict();
export type FreeLimits = z.infer<typeof FreeLimits>;

export const NO_LIMITS: FreeLimits = {
  requests_per_minute: null,
  requests_per_day: null,
  requests_per_month: null,
  tokens_per_minute: null,
  tokens_per_day: null,
  tokens_per_month: null,
  note: null,
};

/** True when `after` allows less than `before` on any figure both state. */
export const limitsGotTighter = (before: FreeLimits, after: FreeLimits): boolean => {
  const keys = [
    'requests_per_minute',
    'requests_per_day',
    'requests_per_month',
    'tokens_per_minute',
    'tokens_per_day',
    'tokens_per_month',
  ] as const;
  return keys.some((k) => before[k] !== null && after[k] !== null && after[k] < before[k]);
};

/** When an offer stops. known: a date the provider gave. expected: a rule or a hint, no date. */
export const FreeEnd = z
  .object({
    kind: z.enum(['known', 'expected', 'unknown']),
    at: z.string().nullable(),
    note: z.string().max(240).nullable(),
  })
  .strict();
export type FreeEnd = z.infer<typeof FreeEnd>;

export const NO_END: FreeEnd = { kind: 'unknown', at: null, note: null };

/** One source's claim that an offer is free. `own`: the provider's own answer (its API or its own page). */
export const FreeClaim = z
  .object({
    source: FreeSource,
    own: z.boolean(),
    seen_at: z.string(),
  })
  .strict();
export type FreeClaim = z.infer<typeof FreeClaim>;

/**
 * FR1b: an offer that answered "gone" or "out of quota" in the middle of a turn. Routing leaves it out
 * at once; the catalogue's next check says whether it is really gone or the quota has come back.
 */
export const FREE_MARK_WHYS = ['gone', 'out_of_quota'] as const;
export const FreeMark = z
  .object({
    why: z.enum(FREE_MARK_WHYS),
    at: z.string(),
    /** An out-of-quota offer stays out until then (the provider's Retry-After, else an hour); null for gone. */
    until: z.string().nullable(),
    /** What the provider said, trimmed (never a prompt or a key). */
    detail: z.string().max(240),
  })
  .strict();
export type FreeMark = z.infer<typeof FreeMark>;

/** The badge and the sentence for a marked offer, so the list, the seam and the reason read alike. */
export const FREE_MARK_BADGE: Record<FreeMark['why'], string> = {
  gone: 'Stopped answering',
  out_of_quota: 'Out of quota',
};
export const FREE_MARK_WORDS: Record<FreeMark['why'], string> = {
  gone: 'It stopped answering during a request. The next check says whether it is gone.',
  out_of_quota: 'It ran out of its free quota during a request. It is left out until the quota comes back.',
};

export const FreeOffer = z
  .object({
    /** `<provider>/<model>`; a tier is `<provider>/tier:<slug>`; this computer is `local/<id>`; a plan `plan/<id>`. */
    id: z.string().min(1).max(200),
    kind: FreeKind,
    provider: z.string().min(1).max(80),
    provider_name: z.string().max(80),
    /** The provider's model id; null for a tier. */
    model: z.string().max(160).nullable(),
    name: z.string().max(160),
    limits: FreeLimits,
    /** The free variant's own window, from the provider's list; null when no source says. */
    context_window: z.number().int().positive().nullable(),
    data_terms: DataTerms,
    /** The provider's terms page the badge was read from; null when none confirms it. */
    terms_source: z.string().max(300).nullable(),
    /** The day the terms were read (ISO date). */
    terms_read: z.string().max(10).nullable(),
    /** What the terms leave out, in a sentence. */
    terms_note: z.string().max(400).nullable(),
    /** A public page that states the offer, and the day it was read. */
    source_url: z.string().max(300).nullable(),
    source_read: z.string().max(10).nullable(),
    first_seen: z.string(),
    last_seen: z.string(),
    end: FreeEnd,
    /** A model with no named owner ("cloaked"): never for a private notebook. */
    stealth: z.boolean(),
    claims: z.array(FreeClaim),
    status: FreeStatus,
    /** The reason for the status, in words (shown on hover). */
    status_reason: z.string().max(300),
    /** Since when it has been paused, when it is. */
    paused_since: z.string().nullable(),
    /** The terms you last looked at; a worse reading pauses the offer until you look again. */
    looked_terms: DataTerms.nullable(),
    /** The limits you last looked at. */
    looked_limits: FreeLimits.nullable(),
    /** How well it does on your own work (TV1); null until a score exists. */
    own_score: z.number().min(0).max(1).nullable(),
    /** FR1b: it stopped answering mid-turn and waits for the next check; absent or null when it did not. */
    marked: FreeMark.nullable().optional(),
  })
  .strict();
export type FreeOffer = z.infer<typeof FreeOffer>;

/** Why an offer was left out altogether. */
export const FreeSkip = z
  .object({
    id: z.string(),
    // paid_plan: a subscription whose per-token cost reads zero because it is included. local_runtime: LM Studio
    // and the like, which the local source already covers. For these two, `id` is the provider's.
    why: z.enum([
      'app_only',
      'provider_prices_it',
      'not_listed_by_provider',
      'priced',
      'paid_plan',
      'local_runtime',
    ]),
  })
  .strict();
export type FreeSkip = z.infer<typeof FreeSkip>;

export const FreeSourceCheck = z
  .object({
    source: FreeSource,
    ok: z.boolean(),
    count: z.number().int().nonnegative(),
    /** A documented error code when it failed. */
    error_code: z.string().nullable(),
    error_title: z.string().nullable(),
  })
  .strict();
export type FreeSourceCheck = z.infer<typeof FreeSourceCheck>;

export const FreeCheckState = z
  .object({
    checked_at: z.string().nullable(),
    attempt_at: z.string().nullable(),
    ok: z.boolean(),
    failures: z.number().int().nonnegative(),
    next_at: z.string().nullable(),
    sources: z.array(FreeSourceCheck),
    skipped: z.array(FreeSkip),
  })
  .strict();
export type FreeCheckState = z.infer<typeof FreeCheckState>;

/** The person's own switch for the daily check (it sends this computer's address to OpenRouter and models.dev). */
export const FreeSettings = z.object({ check: z.boolean() }).strict();
export type FreeSettings = z.infer<typeof FreeSettings>;

/** Whether an offer may be used from here (a notebook's privacy decides). */
export const FreeHere = z.object({ ok: z.boolean(), reason: z.string().max(240).nullable() }).strict();
export type FreeHere = z.infer<typeof FreeHere>;

export const FreeOfferView = FreeOffer.extend({ here: FreeHere.nullable() }).strict();
export type FreeOfferView = z.infer<typeof FreeOfferView>;

/** GET /free/offers. */
export const FreeCatalogueReport = z
  .object({
    offers: z.array(FreeOfferView),
    check: FreeCheckState,
    settings: FreeSettings,
    /** Counts by status, for the quiet line above the list. */
    counts: z.record(FreeStatus, z.number().int().nonnegative()),
    /** The public sources the figures come from, for the list's source line. */
    credits: z.array(z.object({ name: z.string(), url: z.string() }).strict()),
  })
  .strict();
export type FreeCatalogueReport = z.infer<typeof FreeCatalogueReport>;

/** POST /free/check. */
export const FreeCheckRequest = z.object({}).strict();
export type FreeCheckRequest = z.infer<typeof FreeCheckRequest>;

/** POST /free/look: the person has read what changed about this offer. */
export const FreeLook = z.object({ id: z.string().min(1).max(200) }).strict();
export type FreeLook = z.infer<typeof FreeLook>;

/**
 * FR1b: the Why panel's model line when a free offer answered: "a free offer" and the data terms badge,
 * as the offer read when the answer was written (a later change of terms does not rewrite it).
 */
export const ExplainFree = z
  .object({
    offer_id: z.string().max(200),
    name: z.string().max(160),
    data_terms: DataTerms,
    /** The badge's words (TERMS_WORDS), so the line reads the same in every client. */
    terms_words: z.string().max(80),
    /** The day the terms were read; null when none confirms them. */
    terms_read: z.string().max(10).nullable(),
  })
  .strict();
export type ExplainFree = z.infer<typeof ExplainFree>;
