/**
 * ------------------------------------------------------------------
 *  Title    |  Spend caps: switch, ask or stop
 *  Ref      |  roadmap BG1 · fabric/fabric.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The most a provider, a route or a model may cost in a
 *           |  day or a month, and what happens at that cap: the next
 *           |  route answers (switch), you are asked first (ask), or
 *           |  the call does not run (stop). Holds the answers to an
 *           |  ask, the asks waiting on you and the recent switches.
 *  How      |  refresh() reads what each cap has spent in its period
 *           |  (the periods come from the fabric, in your zone) and
 *           |  keeps the meters. verdict() answers synchronously for
 *           |  routing. A switch cap leaves the model out of the
 *           |  chain. An ask or stop cap on the model that would
 *           |  answer ends the call with a budget.* error; one
 *           |  deeper in the chain is left out, since a fallback in
 *           |  the middle of a turn cannot ask. An answer to an ask
 *           |  (allow) lasts one turn's worth of time or until the
 *           |  period resets, and is a click, never a default.
 *  Note     |  Ancile's own count: use of the same key elsewhere is
 *           |  not seen, so the meter says "may be lower". Per-notebook
 *           |  caps are Pro: TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  BudgetSettings,
  type BudgetSwitch,
  CAP_NEAR_AT,
  type CapAction,
  type CapMeter,
  type CapScope,
  capWords,
  type ModelConfig,
  type SpendCap,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { SettingsStore } from '../settings';

export const BUDGET_SETTING = 'budget.settings';
export const GRANTS_SETTING = 'budget.grants';

/** An answer of "this turn" holds this long, so the resend and its follow-ups run. */
export const TURN_GRANT_MS = 10 * 60_000;

/** The most switches kept, and for how long. */
const KEEP_SWITCHES = 20;
const SWITCH_TTL_MS = 24 * 3_600_000;

export interface CapPeriods {
  day: { from: Date; to: Date };
  month: { from: Date; to: Date };
}

/** What a cap has spent: Ancile's receipts for a provider, a route (payment source) or a model. */
export interface CapSpendReader {
  spentUsd(scope: CapScope, key: string, from: Date, to: Date): Promise<number>;
}

/** In memory, for tests. */
export class MemoryCapSpend implements CapSpendReader {
  readonly rows: { scope: CapScope; key: string; usd: number; at: number }[] = [];
  add(scope: CapScope, key: string, usd: number, at: number): this {
    this.rows.push({ scope, key, usd, at });
    return this;
  }
  async spentUsd(scope: CapScope, key: string, from: Date, to: Date): Promise<number> {
    return this.rows
      .filter((r) => r.scope === scope && r.key === key && r.at >= from.getTime() && r.at < to.getTime())
      .reduce((n, r) => n + r.usd, 0);
  }
}

/** From the receipts: chat answers by their recorded model, every other call by the call ledger. */
export class PgCapSpend implements CapSpendReader {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
    /** Model ids of a provider, from the registry. */
    private readonly modelsOf: (provider: string) => string[],
    /** A route is a payment source; its spend is the fabric's own count. */
    private readonly routeSpend: (source: string, from: Date, to: Date) => Promise<number>,
  ) {}

  async spentUsd(scope: CapScope, key: string, from: Date, to: Date): Promise<number> {
    if (scope === 'route') return this.routeSpend(key, from, to);
    const ids = scope === 'model' ? [key] : this.modelsOf(key);
    const provider = scope === 'provider' ? key : '';
    const rows = await this.sql<{ spent: string | number | null }[]>`
      select
        (select coalesce(sum(coalesce((m.usage->>'billed_usd')::numeric, (m.usage->>'cost_usd')::numeric, 0)), 0)
           from core.messages m join core.threads t on t.id = m.thread_id
          where t.workspace_id = ${this.workspaceId} and m.model_id = any(${ids})
            and m.created_at >= ${from} and m.created_at < ${to} and m.usage is not null)
        + (select coalesce(sum(cost_usd), 0) from core.model_calls
            where workspace_id = ${this.workspaceId}
              and (model_id = any(${ids}) or (${provider} <> '' and provider = ${provider}))
              and at >= ${from} and at < ${to}) as spent`;
    return Number(rows[0]?.spent ?? 0);
  }
}

export interface Grant {
  cap_id: string;
  /** Epoch ms. */
  until: number;
}

export interface PendingAsk {
  cap_id: string;
  words: string;
  model: string;
  at: string;
}

/** What a cap says about a model right now. */
export interface CapVerdict {
  action: CapAction;
  meter: CapMeter;
}

export interface BudgetDeps {
  settings: SettingsStore;
  spend: CapSpendReader;
  now?: () => number;
  /** Tell the person an ask is waiting on them. */
  notify?: (n: { id: string; title: string; body: string }) => void | Promise<void>;
  /** Words for a time, in the person's zone (12-hour). */
  time?: (iso: string) => string;
}

const money = (n: number) => `$${n.toFixed(2)}`;

export class Budget {
  private cfg: BudgetSettings = BudgetSettings.parse({});
  private meters: CapMeter[] = [];
  private grants = new Map<string, Grant>();
  private asks = new Map<string, PendingAsk>();
  private switches: BudgetSwitch[] = [];
  private periods: CapPeriods | null = null;
  private loaded = false;
  private readonly now: () => number;

  constructor(private readonly deps: BudgetDeps) {
    this.now = deps.now ?? Date.now;
  }

  /* ---- settings --------------------------------------------------------------------------- */

  async load(): Promise<void> {
    const saved = await this.deps.settings.get<unknown>(BUDGET_SETTING);
    const p = BudgetSettings.safeParse(saved ?? {});
    this.cfg = p.success ? p.data : BudgetSettings.parse({});
    const g = (await this.deps.settings.get<Grant[]>(GRANTS_SETTING)) ?? [];
    this.grants = new Map(
      g.filter((x) => x && typeof x.cap_id === 'string' && x.until > this.now()).map((x) => [x.cap_id, x]),
    );
    this.loaded = true;
  }

  settings(): BudgetSettings {
    return this.cfg;
  }

  /** The margins you set, for the allowance counters. */
  margins = (): Record<string, number> => this.cfg.margins;

  async save(next: Partial<BudgetSettings>): Promise<BudgetSettings> {
    if (!this.loaded) await this.load();
    const merged = BudgetSettings.parse({ ...this.cfg, ...next });
    const ids = merged.caps.map((c) => c.id);
    if (new Set(ids).size !== ids.length) throw new Error('duplicate cap id');
    this.cfg = merged;
    await this.deps.settings.set(BUDGET_SETTING, merged);
    // A cap that is gone takes its answer and its waiting ask with it.
    for (const id of [...this.grants.keys()]) if (!ids.includes(id)) this.grants.delete(id);
    for (const id of [...this.asks.keys()]) if (!ids.includes(id)) this.asks.delete(id);
    await this.saveGrants();
    if (this.periods) await this.refresh(this.periods);
    return merged;
  }

  /* ---- reading ---------------------------------------------------------------------------- */

  /** Read what every cap has spent in its period. Called by the fabric on each rebuild. */
  async refresh(periods: CapPeriods): Promise<void> {
    if (!this.loaded) await this.load();
    this.periods = periods;
    const now = this.now();
    const out: CapMeter[] = [];
    for (const cap of this.cfg.caps) {
      const w = periods[cap.per];
      let used = 0;
      try {
        used = await this.deps.spend.spentUsd(cap.scope, cap.key, w.from, w.to);
      } catch {
        // An unreadable count never stops a route: the meter shows what it has.
        used = this.meters.find((m) => m.cap.id === cap.id)?.used_usd ?? 0;
      }
      out.push(this.meterOf(cap, used, w.to, now));
    }
    this.meters = out;
  }

  private meterOf(cap: SpendCap, used: number, resets: Date, now: number): CapMeter {
    const share = used / cap.usd;
    const g = this.grants.get(cap.id);
    const per = cap.per === 'day' ? 'today' : 'this month';
    return {
      cap,
      used_usd: Math.round(used * 1e6) / 1e6,
      share: Math.round(share * 1000) / 1000,
      state: share >= 1 ? 'at' : share >= CAP_NEAR_AT ? 'near' : 'under',
      resets_at: resets.toISOString(),
      words: `${money(used)} of ${money(cap.usd)} ${per}`,
      allowed_until: g && g.until > now ? new Date(g.until).toISOString() : null,
    };
  }

  capMeters(): CapMeter[] {
    const now = this.now();
    return this.meters.map((m) => {
      const g = this.grants.get(m.cap.id);
      return { ...m, allowed_until: g && g.until > now ? new Date(g.until).toISOString() : null };
    });
  }

  /** Count what a finished call cost, so a cap is honoured before the next rebuild reads the receipts. */
  noteSpend(model: ModelConfig, sourceId: string | null, usd: number): void {
    if (!(usd > 0)) return;
    const now = this.now();
    this.meters = this.meters.map((m) => {
      if (!this.matches(m.cap, model, sourceId)) return m;
      const w = this.periods?.[m.cap.per];
      return this.meterOf(m.cap, m.used_usd + usd, w?.to ?? new Date(m.resets_at), now);
    });
  }

  private matches(cap: SpendCap, model: ModelConfig, sourceId: string | null): boolean {
    return cap.scope === 'model'
      ? cap.key === model.id
      : cap.scope === 'provider'
        ? cap.key === model.provider
        : sourceId !== null && cap.key === sourceId;
  }

  /* ---- what routing asks ------------------------------------------------------------------ */

  /**
   * The strongest thing any cap at its limit says about this model: stop beats ask beats switch. A cap you
   * have answered is not at its limit until the answer ends. Null: no cap stands in the way.
   */
  verdict(model: ModelConfig, sourceId: string | null): CapVerdict | null {
    const now = this.now();
    let best: CapVerdict | null = null;
    const rank: Record<CapAction, number> = { switch: 0, ask: 1, stop: 2 };
    for (const meter of this.meters) {
      if (meter.state !== 'at' || !this.matches(meter.cap, model, sourceId)) continue;
      const g = this.grants.get(meter.cap.id);
      if (g && g.until > now) continue;
      if (!best || rank[meter.cap.at_cap] > rank[best.meter.cap.at_cap])
        best = { action: meter.cap.at_cap, meter };
    }
    return best;
  }

  /* ---- answers to an ask ------------------------------------------------------------------ */

  /** The ask is waiting on you: it shows in Settings and as a notification, once. */
  async raiseAsk(v: CapVerdict, model: ModelConfig): Promise<void> {
    const id = v.meter.cap.id;
    if (this.asks.has(id)) return;
    const ask: PendingAsk = {
      cap_id: id,
      words: `${capWords(v.meter.cap)} is reached: ${v.meter.words}`,
      model: model.display_name,
      at: new Date(this.now()).toISOString(),
    };
    this.asks.set(id, ask);
    await Promise.resolve(
      this.deps.notify?.({
        id: `ntf_budget_ask_${id}_${this.periodKey(v.meter.cap)}`,
        title: 'A spend cap needs your answer',
        body: `${ask.words}. Allow one more turn, allow until it resets, or keep the cap, in Settings › Models › Spend and limits.`,
      }),
    ).catch(() => undefined);
  }

  private periodKey(cap: SpendCap): string {
    const t = this.periods?.[cap.per].from.getTime() ?? 0;
    return String(t);
  }

  pendingAsks(): PendingAsk[] {
    return [...this.asks.values()];
  }

  /** Your answer: spend past the cap for this turn's worth of time, or until the period ends. */
  async allow(capId: string, kind: 'turn' | 'period'): Promise<boolean> {
    const m = this.meters.find((x) => x.cap.id === capId);
    if (!m) return false;
    const now = this.now();
    const until = kind === 'turn' ? now + TURN_GRANT_MS : Date.parse(m.resets_at);
    this.grants.set(capId, { cap_id: capId, until });
    this.asks.delete(capId);
    await this.saveGrants();
    return true;
  }

  /** You kept the cap: the ask is closed and the call stays stopped. */
  dismissAsk(capId: string): void {
    this.asks.delete(capId);
  }

  private async saveGrants(): Promise<void> {
    const now = this.now();
    await this.deps.settings.set(
      GRANTS_SETTING,
      [...this.grants.values()].filter((g) => g.until > now),
    );
  }

  /* ---- what changed hands ----------------------------------------------------------------- */

  /** A call moved to another route because of money. The same words within ten minutes count once. */
  recordSwitch(s: Omit<BudgetSwitch, 'at'>): void {
    const now = this.now();
    const dup = this.switches.find((x) => x.words === s.words && now - Date.parse(x.at) < 10 * 60_000);
    if (dup) return;
    this.switches = [{ ...s, at: new Date(now).toISOString() }, ...this.switches]
      .filter((x) => now - Date.parse(x.at) < SWITCH_TTL_MS)
      .slice(0, KEEP_SWITCHES);
  }

  recentSwitches(): BudgetSwitch[] {
    const now = this.now();
    return this.switches.filter((x) => now - Date.parse(x.at) < SWITCH_TTL_MS);
  }
}
