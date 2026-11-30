/**
 * ------------------------------------------------------------------
 *  Title    |  A plan's allowance, from its maker's own report
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2 §4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what a maker's own tool reports about a plan into
 *           |  the fabric's readings, and say "Used through NVX
 *           |  Ancile" where the maker reports nothing.
 *  How      |  Pure parsers, one per documented channel:
 *           |  - Codex app-server: the reply to account/rateLimits/read
 *           |    and its sparse account/rateLimits/updated notice
 *           |    (field names from OpenAI's published JSON schema).
 *           |  - MiniMax: what `mmx quota` prints (JSON when it is, or
 *           |    its lines of window, percent and reset).
 *           |  - Claude: quota.ts planReadings, from Claude Code's own
 *           |    rate_limit_event (already there).
 *           |  PlanReports keeps the latest report per plan in memory;
 *           |  a reporter (the maker's tool, driven by Ancile) pushes
 *           |  into it, and sources.ts reads it.
 *  Note     |  Nothing here starts a tool, reads a sign-in or calls an
 *           |  endpoint. EH1c drives `codex app-server` and `mmx quota`
 *           |  through a PlanReporter (native/reporters.ts); tests use
 *           |  recorded replies only.
 * ------------------------------------------------------------------
 */

import type { EngineAllowance, EngineUsageCount, PlanEntry, QuotaReading, QuotaWindow } from '@nvx/contracts';
import { quotaStateOf } from './quota';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** A Unix time in seconds or milliseconds, or an ISO string, as ISO; null when it is none of these. */
export function isoOf(v: unknown): string | null {
  const n = num(v);
  if (n !== null && n > 0) return new Date(n < 1e12 ? n * 1000 : n).toISOString();
  const s = str(v);
  if (s && Number.isFinite(Date.parse(s))) return new Date(Date.parse(s)).toISOString();
  return null;
}

/** A window's length in minutes as the fabric's window. */
export function windowOfMinutes(mins: number | null): QuotaWindow {
  if (mins === null) return 'other';
  if (mins <= 6 * 60) return 'session';
  if (mins <= 26 * 60) return 'day';
  if (mins <= 8 * 24 * 60) return 'week';
  return 'month';
}

function reading(r: {
  id: string;
  window: QuotaWindow;
  label: string | null;
  used: number | null;
  resetsAt: string | null;
  out: boolean;
  now: number;
}): QuotaReading {
  const resets = r.resetsAt ? Date.parse(r.resetsAt) : Number.NaN;
  const stale = Number.isFinite(resets) && resets <= r.now;
  return {
    id: r.id,
    window: r.window,
    label: r.label,
    used: r.used,
    resets_at: r.resetsAt,
    state: quotaStateOf({ used: r.used, from: 'vendor_report', stale, vendorOut: r.out && !stale }),
    from: 'vendor_report',
    read_at: new Date(r.now).toISOString(),
    stale,
    // The maker's report is the account's own figure: use outside Ancile is already in it.
    may_be_lower: false,
  };
}

/* ---- Codex app-server ------------------------------------------------------------------------- */

/** One rate-limit snapshot as the app-server sends it (only the fields the fabric reads). */
export interface CodexSnapshot {
  limitId?: string | null;
  limitName?: string | null;
  planType?: string | null;
  primary?: { usedPercent: number; resetsAt?: number | null; windowDurationMins?: number | null } | null;
  secondary?: { usedPercent: number; resetsAt?: number | null; windowDurationMins?: number | null } | null;
  rateLimitReachedType?: string | null;
  /**
   * EH1d: the reply's `ordinaryUsageAllowed`: false is Codex's own word that the plan's ordinary usage is used up
   * (null or absent: unknown, never "fine"; percentages and reset times are not read as recovery).
   */
  usageAllowed?: boolean | null;
  /** EH1d: the account's credits as Codex reports them (kept for PV2's tracker; never a balance read elsewhere). */
  credits?: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
}

function codexSnapshot(v: unknown): CodexSnapshot | null {
  if (!isObj(v)) return null;
  const win = (w: unknown) =>
    isObj(w) && num(w.usedPercent) !== null
      ? {
          usedPercent: num(w.usedPercent) as number,
          resetsAt: num(w.resetsAt),
          windowDurationMins: num(w.windowDurationMins),
        }
      : w === null
        ? null
        : undefined;
  const out: CodexSnapshot = {};
  if ('limitId' in v) out.limitId = str(v.limitId);
  if ('limitName' in v) out.limitName = str(v.limitName);
  if ('planType' in v) out.planType = str(v.planType);
  if ('primary' in v) out.primary = win(v.primary) ?? null;
  if ('secondary' in v) out.secondary = win(v.secondary) ?? null;
  if ('rateLimitReachedType' in v) out.rateLimitReachedType = str(v.rateLimitReachedType);
  if ('credits' in v)
    out.credits = isObj(v.credits)
      ? {
          hasCredits: v.credits.hasCredits === true,
          unlimited: v.credits.unlimited === true,
          balance:
            str(v.credits.balance) ?? (num(v.credits.balance) !== null ? String(v.credits.balance) : null),
        }
      : null;
  return out;
}

/** The snapshots in a reply to account/rateLimits/read: by limit id when given, else the single one. */
export function codexSnapshots(reply: unknown): Record<string, CodexSnapshot> {
  if (!isObj(reply)) return {};
  const out: Record<string, CodexSnapshot> = {};
  if (isObj(reply.rateLimitsByLimitId))
    for (const [id, v] of Object.entries(reply.rateLimitsByLimitId)) {
      const s = codexSnapshot(v);
      if (s) out[id] = { ...s, limitId: s.limitId ?? id };
    }
  if (!Object.keys(out).length) {
    const s = codexSnapshot(reply.rateLimits);
    if (s) out[s.limitId ?? 'codex'] = s;
  }
  // EH1d: the vendor's own "ordinary usage allowed" applies to every window it reported.
  if (typeof reply.ordinaryUsageAllowed === 'boolean')
    for (const id of Object.keys(out)) out[id] = { ...out[id], usageAllowed: reply.ordinaryUsageAllowed };
  return out;
}

/**
 * account/rateLimits/updated is a sparse rolling update: a field it leaves out keeps its last value,
 * and one it sends as null is cleared.
 */
export function mergeCodexUpdate(
  prev: Record<string, CodexSnapshot>,
  notification: unknown,
): Record<string, CodexSnapshot> {
  const s = isObj(notification) ? codexSnapshot(notification.rateLimits) : null;
  if (!s) return prev;
  const id = s.limitId ?? Object.keys(prev)[0] ?? 'codex';
  return { ...prev, [id]: { ...(prev[id] ?? {}), ...s, limitId: id } };
}

/** The fabric's readings from Codex's snapshots: one per window it reports. */
export function codexReadings(snaps: Record<string, CodexSnapshot>, now: number): QuotaReading[] {
  const out: QuotaReading[] = [];
  for (const [id, s] of Object.entries(snaps)) {
    const reached = !!s.rateLimitReachedType;
    // EH1d: Codex's own word that ordinary usage is not allowed now marks every window out.
    const refused = s.usageAllowed === false;
    for (const slot of ['primary', 'secondary'] as const) {
      const w = s[slot];
      if (!w) continue;
      const used = Math.max(0, w.usedPercent) / 100;
      out.push(
        reading({
          id: `${id}.${slot}`,
          window: windowOfMinutes(w.windowDurationMins ?? null),
          label: s.limitName ?? null,
          used,
          resetsAt: isoOf(w.resetsAt),
          // Codex says the limit is reached, or 100% of a window is used.
          out: refused || used >= 1 || (reached && used >= 0.99),
          now,
        }),
      );
    }
  }
  return out;
}

/* ---- MiniMax: mmx quota ----------------------------------------------------------------------- */

const MMX_WINDOWS: [RegExp, QuotaWindow][] = [
  [/\b(5[- ]?h(ou)?rs?|5h|five[- ]hour|session)\b/i, 'session'],
  [/\b(week(ly)?|7[- ]?d(ay)?s?)\b/i, 'week'],
  [/\b(day|daily|24[- ]?h(ou)?rs?)\b/i, 'day'],
  [/\b(month(ly)?)\b/i, 'month'],
];

function mmxWindow(label: string): QuotaWindow {
  for (const [re, w] of MMX_WINDOWS) if (re.test(label)) return w;
  return 'other';
}

/**
 * What `mmx quota` prints. MiniMax documents the command, not its output, so this reads either JSON
 * (an object or array of windows with a used share or used and total, and a reset) or lines such as
 * "5-hour window: 34% used, resets 2026-11-08T09:00:00Z" / "Weekly: 1,200 / 15,000 (resets …)".
 * Anything it cannot read gives no reading, never a guess.
 */
export function mmxReadings(output: string, now: number): QuotaReading[] {
  const text = output.trim();
  if (!text) return [];
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return mmxJson(JSON.parse(text), now);
    } catch {
      // Not JSON after all: read it as lines.
    }
  }
  const out: QuotaReading[] = [];
  for (const line of text.split(/\r?\n/)) {
    const label = line.split(/[:|]/)[0]?.trim() ?? '';
    const window = mmxWindow(label);
    if (window === 'other') continue;
    const pct = /(\d+(?:\.\d+)?)\s*%\s*(used)?/i.exec(line);
    const frac = /([\d,]+(?:\.\d+)?)\s*\/\s*([\d,]+(?:\.\d+)?)/.exec(line);
    let used: number | null = null;
    if (pct?.[1]) used = Number(pct[1]) / 100;
    else if (frac?.[1] && frac[2]) {
      const a = Number(frac[1].replace(/,/g, ''));
      const b = Number(frac[2].replace(/,/g, ''));
      used = b > 0 ? a / b : null;
    }
    if (used === null) continue;
    // "remaining" figures are the other side of the share.
    if (/remain|left/i.test(line) && pct) used = Math.max(0, 1 - used);
    const reset = /reset[s]?\s*(?:at|in|on)?\s*:?\s*([0-9T:\-+.Z ]{10,30})/i.exec(line);
    out.push(
      reading({
        id: `mmx.${window}`,
        window,
        label: null,
        used,
        resetsAt: reset?.[1] ? isoOf(reset[1].trim()) : null,
        out: used >= 1,
        now,
      }),
    );
  }
  return out;
}

function mmxJson(v: unknown, now: number): QuotaReading[] {
  const items: unknown[] = Array.isArray(v)
    ? v
    : isObj(v)
      ? Array.isArray(v.windows)
        ? v.windows
        : Array.isArray(v.quotas)
          ? v.quotas
          : Object.entries(v).map(([k, x]) => (isObj(x) ? { window: k, ...x } : null))
      : [];
  const out: QuotaReading[] = [];
  for (const it of items) {
    if (!isObj(it)) continue;
    const label = str(it.window) ?? str(it.name) ?? str(it.type) ?? '';
    const window = mmxWindow(label);
    if (window === 'other') continue;
    const usedAmt = num(it.used);
    const total = num(it.total) ?? num(it.limit);
    const remaining = num(it.remaining);
    const pct = num(it.used_percent) ?? num(it.usedPercent) ?? num(it.percent);
    let used: number | null = null;
    if (pct !== null) used = pct > 1 ? pct / 100 : pct;
    else if (usedAmt !== null && total) used = usedAmt / total;
    else if (remaining !== null && total) used = 1 - remaining / total;
    if (used === null) continue;
    out.push(
      reading({
        id: `mmx.${window}`,
        window,
        label: null,
        used: Math.max(0, used),
        resetsAt: isoOf(it.resets_at ?? it.resetsAt ?? it.reset_at ?? it.reset),
        out: used >= 1,
        now,
      }),
    );
  }
  return out;
}

/* ---- An engine's own allowance report (EH1b's card field) -------------------------------------- */

export function engineAllowanceReadings(a: EngineAllowance, now: number): QuotaReading[] {
  return a.windows.map((w, i) =>
    reading({
      id: `engine.${i}`,
      window: mmxWindow(w.label),
      label: w.label,
      used: w.used_percent / 100,
      resetsAt: w.resets_at,
      out: w.used_percent >= 100,
      now: Date.parse(a.at) || now,
    }),
  );
}

/* ---- Used through NVX Ancile ------------------------------------------------------------------ */

/**
 * NVX Ancile's own count of the turns it sent through a plan (EH1b's run ledger count), beside the plan's
 * published limit. A share is given only where the plan publishes one limit for that window in requests:
 * each turn is at least one request, so the share is a floor and says the room left may be lower. It never
 * says exhausted.
 */
export function ancileCountReadings(
  usage: EngineUsageCount | null | undefined,
  plan: Pick<PlanEntry, 'published'>,
  now: number,
): QuotaReading[] {
  if (!usage) return [];
  const one = (window: QuotaWindow, turns: number): QuotaReading => {
    const limits = plan.published.filter((l) => l.window === window);
    const single = limits.length === 1 && limits[0]?.unit === 'requests' ? limits[0] : null;
    const used = single ? turns / single.amount : null;
    return {
      id: `ancile.${window}`,
      window,
      label: null,
      used,
      used_amount: turns,
      limit_amount: single?.amount ?? null,
      unit: 'turns',
      resets_at: null,
      state: used === null ? 'unknown' : quotaStateOf({ used, from: 'ancile_count', stale: false }),
      from: 'ancile_count',
      read_at: new Date(now).toISOString(),
      stale: false,
      may_be_lower: true,
    };
  };
  return [one('session', usage.turns_5h), one('week', usage.turns_7d)];
}

/* ---- The latest report per plan --------------------------------------------------------------- */

/** What a maker's tool reported for a plan, kept in memory until the next report. */
export class PlanReports {
  private readonly by = new Map<string, { readings: QuotaReading[]; at: number }>();

  set(planId: string, readings: QuotaReading[], at: number): void {
    this.by.set(planId, { readings, at });
  }

  /** EH1c: forget the plan's report (its tool's reply could not be read), so NVX Ancile's count shows. */
  clear(planId: string): void {
    this.by.delete(planId);
  }

  /** The readings, with their staleness looked at again now: a window whose reset passed goes grey. */
  get(planId: string, now: number): QuotaReading[] | null {
    const r = this.by.get(planId);
    if (!r) return null;
    return r.readings.map((q) => {
      const resets = q.resets_at ? Date.parse(q.resets_at) : Number.NaN;
      const stale = q.stale || (Number.isFinite(resets) && resets <= now);
      return stale === q.stale
        ? q
        : { ...q, stale, state: quotaStateOf({ used: q.used, from: q.from, stale }) };
    });
  }
}

/**
 * The maker refused a request because the plan is used up (the engine said so mid-turn). Exhausted, as the
 * maker's own word, until `forMs` passes (the maker gave no reset); then it greys and the next report decides.
 */
export function refusalReading(now: number, forMs = 3_600_000): QuotaReading {
  return {
    id: 'refused',
    window: 'other',
    label: null,
    used: 1,
    resets_at: new Date(now + forMs).toISOString(),
    state: 'exhausted',
    from: 'vendor_refusal',
    read_at: new Date(now).toISOString(),
    stale: false,
    may_be_lower: false,
  };
}

/**
 * A maker's own tool that can report a plan's allowance (Codex app-server, mmx quota). EH1c drives these
 * (native/reporters.ts PlanReporters) on the plan cards' refresh.
 */
export interface PlanReporter {
  plan: string;
  /**
   * Ask the tool now. Resolves to the readings, null when it said nothing readable, and undefined when the tool is
   * not here or may not run (nothing to say, and nothing to note).
   */
  read(signal: AbortSignal): Promise<QuotaReading[] | null | undefined>;
}
