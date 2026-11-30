/**
 * ------------------------------------------------------------------
 *  Title    |  Your limits on each source, and their meters
 *  Ref      |  roadmap PS1 · docs/models.md (Payment sources)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Stop at 80% of my weekly plan limit", "up to $200 a
 *           |  cycle", "up to $20 a month": say how much of each limit
 *           |  is used, in words, and whether the source is at it.
 *  How      |  A share-of-a-window limit reads the source's own reading
 *           |  for that window. A dollar limit reads Ancile's count of
 *           |  the receipts paid from the source in the period
 *           |  (fabric/spend.ts). No reading, or a stale one, is
 *           |  "no reading": it never stops a source, and the meter
 *           |  says why.
 *  Note     |  A dollar figure is Ancile's own count, so the room left
 *           |  may be lower when the same key is used elsewhere.
 * ------------------------------------------------------------------
 */

import {
  type FabricSource,
  limitWords,
  type OrderEntry,
  type QuotaReading,
  type SourceLimit,
  type SourceMeter,
} from '@nvx/contracts';

/** At or past this share of your limit, a meter reads "near". */
export const NEAR_AT = 0.9;

/** Dollars Ancile counted from the source's receipts in each period. */
export interface PeriodSpend {
  day: number;
  month: number;
  /** The credit cycle; for sources without one, the calendar month. */
  cycle: number;
}

const money = (n: number) => `$${n.toFixed(2)}`;

const WINDOW_OF: Record<string, QuotaReading['window'][]> = {
  session: ['session'],
  week: ['week'],
  week_model: ['week_model'],
  cycle: ['cycle'],
  month: ['month', 'cycle'],
  day: ['day'],
};

/** The reading a share-of-window limit is measured against: the fullest of its windows. */
export function readingFor(l: Extract<SourceLimit, { kind: 'percent' }>, rs: readonly QuotaReading[]) {
  const kinds = WINDOW_OF[l.window] ?? [];
  return [...rs].filter((r) => kinds.includes(r.window)).sort((a, b) => (b.used ?? -1) - (a.used ?? -1))[0];
}

export function meterOf(
  family: string,
  entry: OrderEntry,
  source: FabricSource,
  spend: PeriodSpend | null,
): SourceMeter {
  const base = { family, source: source.id, limit: entry.limit };
  const l = entry.limit;
  if (l.kind === 'none')
    return {
      ...base,
      used: null,
      state: 'no_limit',
      words: 'No limit set',
      from: 'none',
      stale: false,
      may_be_lower: false,
    };
  if (l.kind === 'percent') {
    const r = readingFor(l, source.quotas);
    if (!r || r.used === null || r.stale)
      return {
        ...base,
        used: null,
        state: 'no_reading',
        words: r?.stale
          ? 'Waiting for the next report'
          : source.kind === 'plan'
            ? 'No reading yet: Claude Code reports after its next answer'
            : 'No reading for this window',
        from: r?.from ?? 'none',
        stale: !!r?.stale,
        may_be_lower: !!r?.may_be_lower,
      };
    const share = r.used / (l.percent / 100);
    return {
      ...base,
      used: round(share),
      state: share >= 1 ? 'at_limit' : share >= NEAR_AT ? 'near' : 'under',
      words: `${Math.round(r.used * 100)}% used, stops at ${l.percent}%`,
      from: r.from,
      read_at: r.read_at,
      stale: false,
      may_be_lower: r.may_be_lower,
    };
  }
  if (!spend)
    return {
      ...base,
      used: null,
      state: 'no_reading',
      words: 'Spend not counted yet',
      from: 'none',
      stale: false,
      may_be_lower: true,
    };
  const spent = l.per === 'day' ? spend.day : l.per === 'month' ? spend.month : spend.cycle;
  const share = spent / l.usd;
  const per = l.per === 'day' ? 'today' : l.per === 'month' ? 'this month' : 'this cycle';
  return {
    ...base,
    used: round(share),
    state: share >= 1 ? 'at_limit' : share >= NEAR_AT ? 'near' : 'under',
    words: `${money(spent)} of ${money(l.usd)} ${per}`,
    from: 'ancile_count',
    stale: false,
    may_be_lower: true,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** For a seam note: the limit in words, lower case. */
export const limitPhrase = (l: SourceLimit) => limitWords(l).toLowerCase();
