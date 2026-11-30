/**
 * ------------------------------------------------------------------
 *  Title    |  RF1c contracts: off-peak rules, the weekly suggestions,
 *           |  history snapshots
 *  Ref      |  RF1c · DESIGN.md §11.10
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Three small things the efficiency layer's last part
 *           |  needs: when a provider's peak hours are (so scheduled
 *           |  work can wait for cheaper ones), what the weekly
 *           |  "What I'd change" card holds, and the sizes of the
 *           |  snapshots that make old turns findable again.
 *  How      |  OFF_PEAK_RULES lists only providers that publish their
 *           |  peak hours, each with the dates it holds for and where
 *           |  it was read. peakAt and offPeakWaitUntil are pure and
 *           |  work in UTC. The card's types are the API's.
 *  Note     |  A provider that publishes nothing is not listed, and
 *           |  work for it never waits. The windows must agree with
 *           |  the prices in config/models.yaml (a test checks it).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { PriceWindow, Weekday } from './config';

/* ---- off-peak ------------------------------------------------------------------------------ */

export interface OffPeakRule {
  provider: string;
  /** Peak hours in UTC: the times that cost full price. Everything else is off-peak. */
  peak: readonly PriceWindow[];
  /** The rule holds from this day (inclusive, UTC) and, when set, until this one (exclusive). */
  from: string;
  until: string | null;
  /** Where it was read and when. */
  evidence: { url: string; checked: string; note: string };
  /** Whole UTC days (inclusive) that are off-peak although they fall on a weekday: public holidays. */
  holidays?: readonly OffPeakHoliday[];
}

export interface OffPeakHoliday {
  from: string;
  to: string;
  name: string;
  /** The official notice the dates come from. */
  url: string;
}

const STATE_COUNCIL_2026 = 'https://www.news.cn/politics/20251104/88bcffd88ae249e58c699b8772548e3d/c.html';
const STATE_COUNCIL_2027 = 'https://www.news.cn/politics/20261105/f90cd6ad4df94ab4833b141e52ccfc13/c.html';
const hol = (from: string, to: string, name: string, url: string): OffPeakHoliday => ({
  from,
  to,
  name,
  url,
});

export const OFF_PEAK_RULES: readonly OffPeakRule[] = [
  {
    provider: 'deepseek',
    peak: [
      { days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '01:00', to: '04:00' },
      { days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '06:00', to: '10:00' },
    ],
    from: '2026-10-20',
    until: null,
    evidence: {
      url: 'https://api-docs.deepseek.com/quick_start/pricing',
      checked: '2026-11-14',
      note: 'Peak hours (Monday to Friday) cost double; every other hour, weekends and Chinese public holidays included, costs the off-peak price. Holidays are the State Council notices for 2026 (published 4 Nov 2025) and 2027 (published 5 Nov 2026), listed by UTC day. A holiday not listed counts as peak, which only delays work and never costs more. TODO(phase-5): add 2028 when its notice is published (expected November 2027).',
    },
    holidays: [
      hol('2026-01-01', '2026-01-03', 'New Year', STATE_COUNCIL_2026),
      hol('2026-02-15', '2026-02-23', 'Spring Festival', STATE_COUNCIL_2026),
      hol('2026-04-04', '2026-04-06', 'Qingming', STATE_COUNCIL_2026),
      hol('2026-05-01', '2026-05-05', 'Labour Day', STATE_COUNCIL_2026),
      hol('2026-06-19', '2026-06-21', 'Dragon Boat', STATE_COUNCIL_2026),
      hol('2026-09-25', '2026-09-27', 'Mid-Autumn', STATE_COUNCIL_2026),
      hol('2026-10-01', '2026-10-07', 'National Day', STATE_COUNCIL_2026),
      hol('2027-01-01', '2027-01-03', 'New Year', STATE_COUNCIL_2027),
      hol('2027-02-05', '2027-02-13', 'Spring Festival', STATE_COUNCIL_2027),
      hol('2027-04-03', '2027-04-05', 'Qingming', STATE_COUNCIL_2027),
      hol('2027-05-01', '2027-05-05', 'Labour Day', STATE_COUNCIL_2027),
      hol('2027-06-09', '2027-06-09', 'Dragon Boat', STATE_COUNCIL_2027),
      hol('2027-09-15', '2027-09-15', 'Mid-Autumn', STATE_COUNCIL_2027),
      hol('2027-10-01', '2027-10-07', 'National Day', STATE_COUNCIL_2027),
    ],
  },
];

const DAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** The rule for a provider that holds at `at`, or undefined (nothing published, or not yet in force). */
export function offPeakRuleFor(provider: string, at: Date | number): OffPeakRule | undefined {
  const day = new Date(at).toISOString().slice(0, 10);
  return OFF_PEAK_RULES.find((r) => r.provider === provider && day >= r.from && (!r.until || day < r.until));
}

/** Is `at` inside the rule's peak hours (UTC)? */
export function peakAt(rule: OffPeakRule, at: Date | number): boolean {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return false;
  const iso = d.toISOString().slice(0, 10);
  if (rule.holidays?.some((h) => iso >= h.from && iso <= h.to)) return false;
  const day = DAYS[d.getUTCDay()] as Weekday;
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return rule.peak.some(
    (w) => w.days.includes(day) && minute >= minutesOf(w.from) && minute < minutesOf(w.to),
  );
}

/**
 * The first minute from `at` that is off-peak, or null when `at` already is. Looks 48 hours ahead (a rule
 * with no off-peak minute in two days is treated as having none, so work is never held for good).
 */
export function offPeakWaitUntil(rule: OffPeakRule, at: Date | number): Date | null {
  const start = new Date(at).getTime();
  if (!peakAt(rule, start)) return null;
  for (let m = 1; m <= 48 * 60; m++) {
    const t = start - (start % 60_000) + m * 60_000;
    if (!peakAt(rule, t)) return new Date(t);
  }
  return null;
}

/** A job never waits longer than this past the time it was due, so a rule that changes cannot starve it. */
export const OFF_PEAK_MAX_WAIT_MS = 12 * 3_600_000;

/* ---- the weekly card ---------------------------------------------------------------------- */

export const RETRO_RULES = {
  /** No suggestion under this many tasks in the dot it is about (RF1's rule: hollow dots). */
  minTasks: 10,
  /** Passes per week. A pass is rules only today, so it costs nothing; the cap keeps a future wording call small. */
  passesPerWeek: 1,
  /** Proposals kept on the card at once. */
  maxOnCard: 5,
  /** A change is judged after this many tasks have run with it. */
  judgeAfterTasks: 10,
  /** Judged worse: cost up by this share, or the kept share down by this many points. */
  worseCost: 0.15,
  worseKeptPoints: 0.1,
  /** "Not now" hides a proposal this long. */
  dismissDays: 30,
  /** Cache share under this on long tasks reads as a thread that re-reads its context. */
  lowCacheShare: 0.3,
  /** Long tasks must carry at least this many input tokens to matter. */
  heavyInputTokens: 20_000,
  /** Background jobs must cost at least this much a week before Budget is suggested. */
  backgroundUsdWeek: 0.5,
  /** Of that spend, how much a cheaper tier is taken to save, for the words "up to about". */
  budgetSavingShare: 0.5,
  /** A model is "often corrected" when its kept share is under this, and another is clearly better. */
  oftenCorrected: 0.6,
  /** Of a week's cost on long, poorly cached tasks, how much summarising earlier is taken to save (said as "up to"). */
  summariseSavingShare: 0.25,
  /** The better model must keep at least this share. */
  clearlyBetter: 0.85,
} as const;

export const RetroKind = z.enum([
  'summarise_early',
  'cheaper_background',
  'drop_model',
  'stronger_model',
  'parallel_steps',
  'answer_form',
]);
export type RetroKind = z.infer<typeof RetroKind>;

export const RetroState = z.enum(['proposed', 'applied', 'undone', 'dismissed', 'rolled_back']);
export type RetroState = z.infer<typeof RetroState>;

export const RetroProposal = z.object({
  id: z.string().min(1).max(64),
  kind: RetroKind,
  /** The model id or setting the proposal is about. Never a notebook title or any text a person wrote. */
  subject: z.string().max(200),
  title: z.string().max(200),
  evidence: z.object({
    tasks: z.number().int().min(0),
    line: z.string().max(400),
    /** Dollars a week the change is expected to save, or null when it is not about money. */
    saves_usd_week: z.number().min(0).nullable(),
  }),
  /** A change that spends more or reaches further is never applied by itself. */
  spends_more: z.boolean(),
  /** False: advice only (there is no setting to change yet). */
  can_apply: z.boolean(),
  /** Manual tier: it waits for your yes and says so. */
  ask: z.boolean(),
  state: RetroState,
  created_at: z.string(),
  applied_at: z.string().nullable(),
  /** Why the system took it back. */
  rolled_back_because: z.string().nullable(),
  /** Hidden until this day (ISO), after "Not now". */
  hidden_until: z.string().nullable(),
});
export type RetroProposal = z.infer<typeof RetroProposal>;

export const RetroView = z.object({
  enabled: z.boolean(),
  /** The tier that decided how proposals are handled, and the scope that set it. */
  tier: z.enum(['manual', 'balanced', 'auto']),
  last_pass_at: z.string().nullable(),
  passes_this_week: z.number().int().min(0),
  passes_per_week: z.number().int().min(1),
  proposals: z.array(RetroProposal),
  /** How many rolled-back proposals are remembered, so they are not offered again. */
  remembered: z.number().int().min(0),
});
export type RetroView = z.infer<typeof RetroView>;

export const RetroAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('accept'), id: z.string().min(1).max(64) }),
  z.object({ action: z.literal('dismiss'), id: z.string().min(1).max(64) }),
  z.object({ action: z.literal('undo'), id: z.string().min(1).max(64) }),
  z.object({ action: z.literal('run') }),
]);
export type RetroAction = z.infer<typeof RetroAction>;

/* ---- history snapshots -------------------------------------------------------------------- */

export const HISTORY_RULES = {
  /** One snapshot per turn, this many characters at most. Fixed length, so the index never grows with a turn. */
  snapshotChars: 240,
  /** At most this many snapshots come back, within this many tokens (about four characters each). */
  maxHits: 4,
  maxTokens: 400,
  /** A snapshot must share at least this many words with the message to count. */
  minShared: 2,
  /** The message must be at least this long to look anything up (a "yes" looks up nothing). */
  minQueryChars: 12,
} as const;
