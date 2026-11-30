/**
 * ------------------------------------------------------------------
 *  Title    |  Quota readings in five truthful states
 *  Ref      |  roadmap FB1, PS1 · docs/models.md (Payment sources)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what each source reports into readings the fabric
 *           |  can route on: healthy, approaching, exhausted,
 *           |  unavailable, unknown. Unknown is never exhausted, and
 *           |  Ancile's own count alone never says exhausted either:
 *           |  only the vendor can say "no more".
 *  How      |  Claude's plan: the windows Claude Code itself reported
 *           |  (claudecode/plan-limits.ts, from the Agent SDK's
 *           |  rate_limit_event and its usage report). Included credit:
 *           |  Ancile's count of receipts (gateway/credit.ts), and
 *           |  Anthropic's refusal when it said the credit is gone.
 *           |  Free allowances: Ancile's daily counters (free/
 *           |  allowances.ts). A window whose reset has passed with no
 *           |  fresh report is stale: unknown until the next report.
 *  Note     |  Nothing here reads a sign-in token or calls a private
 *           |  endpoint; every input is a figure Ancile already holds.
 * ------------------------------------------------------------------
 */

import type {
  ClaudeCodePlanLimits,
  CreditStatus,
  QuotaReading,
  QuotaState,
  ReadingFrom,
} from '@nvx/contracts';

/** At or past this share a reading is "approaching". */
export const APPROACHING_AT = 0.8;

/** The one rule for a reading's state. */
export function quotaStateOf(r: {
  used: number | null;
  from: ReadingFrom;
  stale: boolean;
  /** The vendor itself said no more (a rejected status, a refusal). */
  vendorOut?: boolean;
  warnAt?: number;
}): QuotaState {
  const warnAt = r.warnAt ?? APPROACHING_AT;
  if (r.from === 'none') return 'unavailable';
  if (r.stale) return 'unknown';
  if (r.vendorOut) return 'exhausted';
  if (r.used === null) return 'unknown';
  // Ancile's count can run behind bought credit or ahead of a reset it cannot see: it warns, never stops.
  if (r.from === 'ancile_count' || r.from === 'published')
    return r.used >= warnAt ? 'approaching' : 'healthy';
  if (r.used >= 1) return 'exhausted';
  return r.used >= warnAt ? 'approaching' : 'healthy';
}

/** Stops routing: only the vendor's own word does. */
export const blocks = (s: QuotaState): boolean => s === 'exhausted';

const KIND_TO_WINDOW: Record<string, QuotaReading['window']> = {
  session: 'session',
  week: 'week',
  week_model: 'week_model',
  other: 'other',
};

/**
 * Claude's plan windows, as Claude Code reported them. No figures yet but a plan sign-in: one
 * "unknown" reading (a report comes with the next answer). Not a plan sign-in: no readings.
 */
export function planReadings(limits: ClaudeCodePlanLimits | null, now: number): QuotaReading[] {
  if (!limits || limits.available === false) return [];
  const usable = limits.windows.filter((w) => w.kind !== 'other' || w.status === 'rejected');
  if (!usable.length)
    return [
      {
        id: 'plan',
        window: 'other',
        label: null,
        used: null,
        resets_at: null,
        state: 'unknown',
        from: 'vendor_report',
        read_at: limits.updated_at,
        stale: false,
        may_be_lower: false,
      },
    ];
  return usable.map((w) => {
    const resets = w.resets_at ? Date.parse(w.resets_at) : Number.NaN;
    // The window has reset since this figure: it says nothing about now.
    const stale = Number.isFinite(resets) && resets <= now;
    const used = w.percent === null ? null : w.percent / 100;
    const vendorOut = w.status === 'rejected' || (used !== null && used >= 1);
    return {
      id: w.id,
      window: KIND_TO_WINDOW[w.kind] ?? 'other',
      label: w.label,
      used,
      resets_at: w.resets_at,
      state: quotaStateOf({ used, from: 'vendor_report', stale, vendorOut }),
      from: 'vendor_report',
      read_at: w.updated_at,
      stale,
      // The report is the account's own figure: use outside Ancile is already in it.
      may_be_lower: false,
    };
  });
}

/** The included monthly credit: Ancile's count, or Anthropic's refusal this cycle. */
export function creditReading(s: CreditStatus | null): QuotaReading | null {
  if (!s?.enabled) return null;
  const from: ReadingFrom = s.exhausted ? 'vendor_refusal' : 'ancile_count';
  return {
    id: 'cycle',
    window: 'cycle',
    label: null,
    used: s.used,
    used_amount: s.spent_usd,
    limit_amount: s.monthly_usd,
    unit: 'usd',
    resets_at: s.cycle_ends,
    state: quotaStateOf({ used: s.used, from, stale: false, vendorOut: s.exhausted }),
    from,
    read_at: new Date().toISOString(),
    stale: false,
    // The same key used outside Ancile, or a Team pool, spends credit Ancile never sees.
    may_be_lower: true,
  };
}

/** A free daily allowance Ancile counts (Workers AI's neurons): resets at 00:00 UTC. */
export interface AllowanceFigure {
  id: string;
  /** The key source it belongs to (key.cloudflare). */
  source: string;
  label: string;
  unit: string;
  used: number;
  limit: number;
  resets_at: string;
  /** The provider said no more today. */
  out?: boolean;
  /** BG1: where Ancile moves on, the limit less your margin. Absent: the limit itself. */
  ceiling?: number;
}

export function allowanceReading(a: AllowanceFigure, now: number): QuotaReading {
  const used = a.limit > 0 ? a.used / a.limit : null;
  const from: ReadingFrom = a.out ? 'vendor_refusal' : 'ancile_count';
  const stale = Date.parse(a.resets_at) <= now;
  return {
    id: a.id,
    window: 'day',
    label: a.label,
    used,
    used_amount: a.used,
    limit_amount: a.limit,
    unit: a.unit === 'neurons' ? 'neurons' : a.unit === 'requests' ? 'requests' : 'tokens',
    resets_at: a.resets_at,
    state: quotaStateOf({ used, from, stale, vendorOut: !!a.out }),
    from,
    read_at: new Date(now).toISOString(),
    stale,
    may_be_lower: true,
  };
}

/** No reading channel at all (a key with no allowance, an engine that reports nothing). */
export function noReading(id = 'none'): QuotaReading {
  return {
    id,
    window: 'other',
    label: null,
    used: null,
    resets_at: null,
    state: 'unavailable',
    from: 'none',
    read_at: null,
    stale: false,
    may_be_lower: false,
  };
}

/** The reading that is closest to running out (the tightest), unknown and unavailable last. */
export function tightest(rs: readonly QuotaReading[]): QuotaReading | null {
  const rank = (r: QuotaReading) =>
    r.state === 'exhausted' ? 3 : r.state === 'approaching' ? 2 : r.state === 'healthy' ? 1 : 0;
  return (
    [...rs].sort(
      (a, b) => rank(b) - rank(a) || (b.used ?? -1) - (a.used ?? -1) || a.id.localeCompare(b.id),
    )[0] ?? null
  );
}

/** When a source with exhausted readings comes back: the last of their resets, as an ISO time, or null. */
export function backAtOf(rs: readonly QuotaReading[]): string | null {
  const times = rs
    .filter((r) => r.state === 'exhausted' && r.resets_at)
    .map((r) => Date.parse(r.resets_at as string))
    .filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}
