/**
 * ------------------------------------------------------------------
 *  Title    |  Day and month allowances, counted here
 *  Ref      |  WB2 §3 (Rates), §7 (Quotas near their end) · DM1
 *           |  (free/allowances.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Count each engine's queries against its day or month
 *           |  allowance, so an engine rests at 90% and a free tier is
 *           |  never overrun into a bill.
 *  How      |  Days are DM1's counters (core.settings free.counters,
 *           |  UTC days), keyed search:<engine>. Months are kept here
 *           |  the same way (core.settings search.month, UTC months).
 *  Note     |  The engine's own figure wins when a reply carries one
 *           |  (Stack Exchange's quota_remaining): TODO(phase-5) reads
 *           |  it; today the count is ours, kept conservatively.
 * ------------------------------------------------------------------
 */

import type { WebEngineId } from '@nvx/contracts';
import { type Counters, nextUtcMidnight } from '../free/allowances';
import type { SettingsStore } from '../settings';

export const MONTH_SETTING = 'search.month';
/** An engine rests at this share of its allowance (WB2 §3). */
export const REST_AT = 0.9;

interface Months {
  month: string;
  used: Partial<Record<WebEngineId, number>>;
}

const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);
const nextMonth = (ms: number) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

export class Quotas {
  private months: Months | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly counters: Counters,
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async month(): Promise<Months> {
    const m = monthOf(this.now());
    if (!this.months) {
      const saved = await this.settings.get<Months>(MONTH_SETTING).catch(() => undefined);
      this.months =
        saved && typeof saved.month === 'string'
          ? { month: saved.month, used: { ...saved.used } }
          : { month: m, used: {} };
    }
    if (this.months.month !== m) this.months = { month: m, used: {} };
    return this.months;
  }

  async used(id: WebEngineId, period: 'day' | 'month'): Promise<number> {
    if (period === 'day') return this.counters.get(`search:${id}`);
    return (await this.month()).used[id] ?? 0;
  }

  /** When the engine may next be used if `limit` is near its end, or null when it is fine now. */
  async restUntil(id: WebEngineId, period: 'day' | 'month', limit: number): Promise<number | null> {
    if ((await this.used(id, period)) < Math.floor(limit * REST_AT)) return null;
    const t = this.now();
    return period === 'day' ? Date.parse(nextUtcMidnight(t)) : nextMonth(t);
  }

  /** One query was sent. */
  count(id: WebEngineId, periods: readonly ('day' | 'month')[]): Promise<void> {
    const run = async () => {
      if (periods.includes('day')) await this.counters.add(`search:${id}`, 1);
      if (periods.includes('month')) {
        const m = await this.month();
        m.used[id] = (m.used[id] ?? 0) + 1;
        await this.settings.set(MONTH_SETTING, m);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
