/**
 * ------------------------------------------------------------------
 *  Title    |  Free allowances and daily counters
 *  Ref      |  docs/decisions.md (Free first) · ROADMAP FR2, BG1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Count what has been used against each provider's free
 *           |  allowance (Workers AI: 10,000 neurons a day) and against
 *           |  our own daily spend caps, so a route can be left before
 *           |  the edge, never over it. Reusable by the free mode (FR2).
 *  How      |  One persistent table of named counters (core.settings,
 *           |  key free.counters). An allowance is a definition: a
 *           |  limit, a ceiling we hold ourselves to (the margin is
 *           |  limit minus ceiling), and a reset (a time and a zone,
 *           |  from the provider's profile). canSpend() asks before a
 *           |  call, record() counts after it, exhaust() applies a
 *           |  provider saying "no more", and reconcile() takes the
 *           |  provider's own figure where it has a usage API: the
 *           |  higher of the two counts wins, never the lower.
 *  Note     |  BG1: each allowance is counted in a window of its own,
 *           |  so a reset at 00:00 UTC (Cloudflare) and one at
 *           |  midnight in another zone never share a day. A count from an earlier window reads as zero, so
 *           |  a restart never carries a spent day over. Writes are
 *           |  queued so two calls cannot lose a count.
 * ------------------------------------------------------------------
 */

import type { SettingsStore } from '../settings';

export const COUNTERS_SETTING = 'free.counters';

/** A daily reset: the hour (0 to 23) on a zone's clock. */
export interface AllowanceReset {
  tz: string;
  hour: number;
}

export const UTC_MIDNIGHT: AllowanceReset = { tz: 'UTC', hour: 0 };

export interface AllowanceDef {
  id: string;
  label: string;
  unit: string;
  /** What the provider gives free each day. */
  limit: number;
  /** The most we count before switching away: the limit less a small margin. */
  defaultCeiling: number;
  /** Where the figure comes from (checked 2026-10-20). */
  source: string;
  /** BG1: when it resets, as the provider keeps it. Absent: 00:00 UTC. */
  reset?: AllowanceReset;
  /** BG1: the provider has a usage API that reconcile() can be fed from. */
  hasUsageApi?: boolean;
}

interface Saved {
  day: string;
  used: Record<string, number>;
  /** BG1: counts kept per reset window, keyed by the count's name. */
  windows?: Record<string, { w: string; v: number }>;
}

/** The UTC day, `2026-10-20`. */
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The next 00:00 UTC after `ms`. */
export const nextUtcMidnight = (ms: number) => {
  const d = new Date(ms);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
};

/** A zone Intl does not know counts as UTC. */
function knownZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** How far a zone's clock is ahead of UTC at an instant, in ms. */
function zoneOffset(tz: string, at: number): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(at)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  const asUtc = Date.UTC(
    p.year ?? 1970,
    (p.month ?? 1) - 1,
    p.day ?? 1,
    p.hour ?? 0,
    p.minute ?? 0,
    p.second ?? 0,
  );
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** The instant a zone's wall clock reads the given date and hour (a day past the month's end rolls over). */
function zonedInstant(tz: string, y: number, m: number, d: number, hour: number): number {
  const guess = Date.UTC(y, m - 1, d, hour);
  const first = guess - zoneOffset(tz, guess);
  return guess - zoneOffset(tz, first);
}

/** The reset window `now` falls in: the latest reset at or before it, and the next one after it. */
export function windowOf(reset: AllowanceReset | undefined, now: number): { start: number; end: number } {
  const r = reset ?? UTC_MIDNIGHT;
  const tz = knownZone(r.tz);
  const hour = Math.min(23, Math.max(0, Math.floor(r.hour)));
  const local = new Date(now + zoneOffset(tz, now));
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + 1;
  const d = local.getUTCDate();
  const today = zonedInstant(tz, y, m, d, hour);
  const start = today <= now ? today : zonedInstant(tz, y, m, d - 1, hour);
  const next = zonedInstant(tz, y, m, d + 1, hour);
  const end = today <= now ? next : today;
  return { start, end };
}

/** "00:00 UTC", "09:00 Australia/Sydney": the reset as its provider states it. */
export function resetRule(reset: AllowanceReset | undefined): string {
  const r = reset ?? UTC_MIDNIGHT;
  return `${String(Math.floor(r.hour)).padStart(2, '0')}:00 ${r.tz}`;
}

export class Counters {
  private state: Saved | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async load(): Promise<Saved> {
    const today = utcDay(this.now());
    if (!this.state) {
      const saved = await this.settings.get<Saved>(COUNTERS_SETTING);
      this.state =
        saved && typeof saved.day === 'string'
          ? { day: saved.day, used: { ...saved.used }, windows: { ...(saved.windows ?? {}) } }
          : { day: today, used: {}, windows: {} };
    }
    // A new UTC day drops the day counters; a windowed count keeps its own window and clears itself.
    if (this.state.day !== today) this.state = { day: today, used: {}, windows: this.state.windows ?? {} };
    this.state.windows ??= {};
    return this.state;
  }

  async get(key: string): Promise<number> {
    return (await this.load()).used[key] ?? 0;
  }

  /** Add to a counter (never below zero). */
  add(key: string, amount: number): Promise<number> {
    const run = async () => {
      const s = await this.load();
      s.used[key] = Math.max(0, (s.used[key] ?? 0) + amount);
      await this.settings.set(COUNTERS_SETTING, s);
      return s.used[key] as number;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** A count inside one reset window; a count from an earlier window reads as zero. */
  async getWindow(key: string, window: string): Promise<number> {
    const w = (await this.load()).windows?.[key];
    return w && w.w === window ? w.v : 0;
  }

  /** Add to a windowed count; a new window starts again from zero. */
  addWindow(key: string, window: string, amount: number): Promise<number> {
    const run = async () => {
      const s = await this.load();
      const windows = s.windows as Record<string, { w: string; v: number }>;
      const had = windows[key];
      const base = had && had.w === window ? had.v : 0;
      windows[key] = { w: window, v: Math.max(0, base + amount) };
      await this.settings.set(COUNTERS_SETTING, s);
      return windows[key].v;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Raise a windowed count to at least `value`: the provider's own figure, or "used up". */
  raiseWindowTo(key: string, window: string, value: number): Promise<void> {
    const run = async () => {
      const s = await this.load();
      const windows = s.windows as Record<string, { w: string; v: number }>;
      const had = windows[key];
      const base = had && had.w === window ? had.v : 0;
      if (base < value) {
        windows[key] = { w: window, v: value };
        await this.settings.set(COUNTERS_SETTING, s);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined).then(() => undefined);
    return next;
  }

  /** Raise a counter to at least `value`: the provider said the allowance is gone. */
  raiseTo(key: string, value: number): Promise<void> {
    const run = async () => {
      const s = await this.load();
      if ((s.used[key] ?? 0) < value) {
        s.used[key] = value;
        await this.settings.set(COUNTERS_SETTING, s);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined).then(() => undefined);
    return next;
  }
}

export class Allowances {
  constructor(
    private readonly counters: Counters,
    private readonly defs: readonly AllowanceDef[],
    private readonly now: () => number = Date.now,
    /** BG1: the margins you set in the caps settings; a ceiling passed to a call still wins. */
    private readonly margins: () => Record<string, number> = () => ({}),
  ) {}

  def(id: string): AllowanceDef | undefined {
    return this.defs.find((d) => d.id === id);
  }

  get all(): readonly AllowanceDef[] {
    return this.defs;
  }

  /** The ceiling in force: a person's own, never above the provider's limit. */
  ceiling(id: string, ceilings: Record<string, number> = {}): number {
    const d = this.def(id);
    if (!d) return 0;
    return Math.min(d.limit, ceilings[id] ?? this.margins()[id] ?? d.defaultCeiling);
  }

  /** The window now in force for this allowance, by its own reset. */
  window(id: string): { start: number; end: number; id: string } {
    const w = windowOf(this.def(id)?.reset, this.now());
    return { ...w, id: new Date(w.start).toISOString() };
  }

  async used(id: string): Promise<number> {
    return this.counters.getWindow(`allowance:${id}`, this.window(id).id);
  }

  /** Would `amount` more stay at or under the ceiling? */
  async canSpend(id: string, amount: number, ceilings?: Record<string, number>): Promise<boolean> {
    return (await this.used(id)) + amount <= this.ceiling(id, ceilings);
  }

  /** Fraction left to the ceiling, 0 to 1; for rotating among providers. */
  async remainingFraction(id: string, ceilings?: Record<string, number>): Promise<number> {
    const c = this.ceiling(id, ceilings);
    return c <= 0 ? 0 : Math.max(0, (c - (await this.used(id))) / c);
  }

  async record(id: string, amount: number): Promise<void> {
    await this.counters.addWindow(`allowance:${id}`, this.window(id).id, amount);
  }

  /** The provider says it is used up: stop counting on it until the reset. */
  async exhaust(id: string): Promise<void> {
    const d = this.def(id);
    if (d) await this.counters.raiseWindowTo(`allowance:${id}`, this.window(id).id, d.limit);
  }

  /**
   * The provider's own usage figure for this window. Ancile's count is never lowered by it (a lagging
   * report must not undo what Ancile has counted), but use elsewhere on the same key raises it: the
   * higher wins. Says which figure it ended on.
   */
  async reconcile(id: string, reported: number): Promise<'provider_report' | 'ancile_count'> {
    if (!Number.isFinite(reported) || reported < 0) return 'ancile_count';
    const own = await this.used(id);
    if (reported <= own) return 'ancile_count';
    await this.counters.raiseWindowTo(`allowance:${id}`, this.window(id).id, reported);
    return 'provider_report';
  }

  /** When the allowance next resets, as an ISO time. */
  resetsAt(id: string): string {
    return new Date(this.window(id).end).toISOString();
  }

  async meters(ceilings?: Record<string, number>) {
    return Promise.all(
      this.defs.map(async (d) => ({
        id: d.id,
        label: d.label,
        unit: d.unit,
        used: Math.round(await this.used(d.id)),
        limit: d.limit,
        ceiling: this.ceiling(d.id, ceilings),
        resets_at: this.resetsAt(d.id),
        source: d.source,
      })),
    );
  }
}
