/**
 * ------------------------------------------------------------------
 *  Title    |  The model fabric
 *  Ref      |  roadmap FB1, PS1 · docs/models.md (Payment sources)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that knows every way Ancile can pay for an
 *           |  answer, how full each one is, the order you want them
 *           |  used in and the limit you set on each, and that every
 *           |  model choice consults: routing tiers, decision models,
 *           |  automations, Beam, flows and Keystone's estimator all
 *           |  pick through registry.chain(), which asks the fabric.
 *  How      |  refresh() rebuilds the sources (sources.ts), the meters
 *           |  (limits.ts), the ladder (ladder.ts) and the set of
 *           |  sources left out right now; routing then asks
 *           |  synchronously (order(), rank(), sourceOf()). It is
 *           |  refreshed when models change, after usage, and once a
 *           |  minute. The order per family is saved in settings
 *           |  (fabric.orders); with none saved, nothing is reordered
 *           |  and today's routing stands.
 *           |  PV2a: plans in the verdict list come in through `plans`
 *           |  (sources.ts); work nobody watches (an automation) leaves
 *           |  out a plan whose terms allow only interactive use, with
 *           |  a seam; a plan's allowance moving and its engine signing
 *           |  out are told on the bus (plan.allowance.changed, numbers
 *           |  only, and plan.signed_out).
 *  Note     |  A limit crossing is a value-class event: one
 *           |  notification per source and period, never a toast storm.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  BUDGET_ERRORS,
  type BudgetSwitch,
  type ClaudeCodePlanLimits,
  type CreditStatus,
  type EngineCard,
  type FabricHealth,
  type FabricSnapshot,
  type FabricSource,
  familyName,
  type ModelBilling,
  type ModelConfig,
  type ModelInfo,
  type ModelTier,
  type PaymentOrder,
  PaymentOrder as PaymentOrderSchema,
  type PlanAllowanceChanged,
  type PlanSignedOut,
  type SourceMeter,
  type SourceSeam,
  seamWords,
  TIER_RANK,
} from '@nvx/contracts';
import { isLocalModel } from '../engines/local';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { localMidnight, parts, validZone } from '../usage/report';
import type { Budget, CapVerdict } from './budget';
import type { FreeGate } from './free-source';
import { classOf, familyOf, sourceIdOf } from './identity';
import { Ladder } from './ladder';
import { meterOf, type PeriodSpend } from './limits';
import { type AllOut, applyOrder, type Block, type OrderContext, type OrderResult, rankIn } from './order';
import type { FabricProHooks } from './pro';
import { SourceQueue } from './queue';
import { type AllowanceFigure, backAtOf } from './quota';
import { buildSources, type ModelFact, type PlanInputs } from './sources';
import type { SpendReader } from './spend';

const log = logFor('fabric');

export const ORDERS_SETTING = 'fabric.orders';

/** How long a built snapshot is reused before refresh() reads again. */
export const SNAPSHOT_TTL_MS = 5_000;

/** The registry as the fabric reads it. */
export interface FabricRegistry {
  all(): ModelConfig[];
  status(m: ModelConfig): ModelInfo['status'];
  billingFor(id: string): ModelBilling | null;
  listed(m: ModelConfig): boolean;
  readyChat(): ModelConfig[];
  /** BG1: the quality tier of a model, for the band a fallback must stay inside. Absent: no band. */
  tierOf?(m: ModelConfig): ModelTier;
}

export interface FabricDeps {
  registry: FabricRegistry;
  settings: SettingsStore;
  spend: SpendReader;
  /** Claude Code's own report of the plan's windows (claudecode/plan-limits.ts), never asked fresh from here. */
  claudeLimits?: () => Promise<ClaudeCodePlanLimits | null>;
  credit?: () => Promise<CreditStatus | null>;
  /** The engines' cards, read from acp/registry.ts, with how each is paid for. */
  engines?: () => Promise<{ card: EngineCard; billing: ModelBilling }[]>;
  allowances?: () => Promise<AllowanceFigure[]>;
  /** Tell the person once a source reaches the limit they set. */
  notify?: (n: { id: string; title: string; body: string }) => void | Promise<void>;
  now?: () => number;
  tz?: () => string | undefined;
  /** The queue the model client shares (main.ts wraps the client before the fabric exists). */
  queue?: SourceQueue;
  /** TODO(phase-6): Pro seam (fabric/pro.ts). */
  pro?: FabricProHooks;
  /** PV2a: the verdict list, your confirmations and the makers' reports. */
  plans?: PlanInputs;
  /** BG1: spend caps (switch, ask or stop) and the switches made for money. */
  budget?: Budget;
  /** FR1b: the free catalogue's say on a free offer in a chain (free-source.ts). */
  free?: FreeGate;
  /** PV2a: tell the bus (IB1b's outbox in main.ts) a plan's allowance moved or its engine signed out. */
  publishPlan?: (
    e:
      | { topic: 'plan.allowance.changed'; payload: PlanAllowanceChanged }
      | { topic: 'plan.signed_out'; payload: PlanSignedOut },
  ) => Promise<void>;
}

/** PV2a: what routing asks beyond FB1a's context: work nobody is watching (a schedule, a trigger). */
export interface FabricOrderContext extends OrderContext {
  unattended?: boolean;
  /** FR1b: tokens the request needs a window to hold, so a free variant too small is left out. */
  ctxTokens?: number;
}

const KIND_RANK: Record<FabricSource['kind'], number> = {
  plan: 0,
  credit: 1,
  engine: 2,
  key: 3,
  openrouter: 4,
  node: 5,
  local: 6,
  offline: 7,
};

/** 12-hour time in the person's zone, with the day when it is not today: "2:00 pm", "Mon 9:00 am". */
export function timeWords(iso: string, tz: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(at)
    .replace(/\s?([ap])\.?m\.?/i, (_m, x: string) => ` ${x.toLowerCase()}m`);
  const sameDay =
    new Date(at).toLocaleDateString('en-GB', { timeZone: tz }) ===
    new Date(now).toLocaleDateString('en-GB', { timeZone: tz });
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(at);
  return `${day} ${time}`;
}

/** "1 local model ready", "3 node models ready". */
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'} ready`;

export class Fabric {
  private sources: FabricSource[] = [];
  private byId = new Map<string, FabricSource>();
  private orders = new Map<string, PaymentOrder>();
  private meters: SourceMeter[] = [];
  private blocked = new Map<string, Block>();
  /** BG1: free allowances with a margin: a source whose count has reached it is left out before the edge. */
  private margins: AllowanceFigure[] = [];
  private builtAt = 0;
  private building: Promise<void> | null = null;
  private readonly told = new Set<string>();
  /** PV2a: the last numbers and health told on the bus per plan, so only a change is told. */
  private readonly toldPlan = new Map<string, { numbers: string; signedOut: boolean }>();
  readonly ladder: Ladder;
  readonly queue: SourceQueue;
  private readonly now: () => number;

  constructor(private readonly deps: FabricDeps) {
    this.now = deps.now ?? Date.now;
    this.queue = deps.queue ?? new SourceQueue();
    this.ladder = new Ladder(deps.settings, this.now);
  }

  private tz(): string {
    return (
      validZone(this.deps.tz?.()) ?? validZone(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC'
    );
  }

  private time = (iso: string) => timeWords(iso, this.tz(), this.now());

  /** A time as the person reads it, in their zone (12-hour): the plan cards say resets with it. */
  timeOf(iso: string): string {
    return this.time(iso);
  }

  /* ---- reading ----------------------------------------------------------------------------- */

  /** Rebuild everything routing asks about. Cheap to call often: a fresh build is reused for 5 s. */
  async refresh(force = false): Promise<void> {
    if (!force && this.now() - this.builtAt < SNAPSHOT_TTL_MS && this.builtAt > 0) return;
    if (this.building) {
      if (!force) return this.building;
      // A forced read (an order just saved) must not be answered by a build that began before the change.
      await this.building.catch(() => undefined);
      if (this.building) return this.building;
    }
    this.building = this.build().finally(() => {
      this.building = null;
    });
    return this.building;
  }

  private async build(): Promise<void> {
    const reg = this.deps.registry;
    const facts: ModelFact[] = [];
    for (const m of reg.all()) {
      const status = reg.status(m);
      // Only what stands behind something real: a provider with no key is not a way to pay.
      if (!reg.listed(m) && status !== 'signed_out' && status !== 'credit_out') continue;
      const billing = reg.billingFor(m.id);
      if (billing) facts.push({ m, status, billing });
    }
    const safe = async <T>(f: (() => Promise<T>) | undefined, empty: T): Promise<T> => {
      if (!f) return empty;
      try {
        return await f();
      } catch (err) {
        log.warn({ err }, 'a fabric reading could not be taken; it shows as unknown');
        return empty;
      }
    };
    const [claudeLimits, credit, engines, allowances] = await Promise.all([
      safe(this.deps.claudeLimits, null),
      safe(this.deps.credit, null),
      safe(this.deps.engines, []),
      safe(this.deps.allowances, []),
    ]);
    const now = this.now();
    const sources = buildSources({
      models: facts,
      claudeLimits,
      credit,
      engines,
      allowances,
      now,
      ...(this.deps.plans && { plans: this.deps.plans }),
    });
    const saved = (await this.deps.settings.get<PaymentOrder[]>(ORDERS_SETTING)) ?? [];
    const orders = new Map<string, PaymentOrder>();
    for (const o of saved) {
      const p = PaymentOrderSchema.safeParse(o);
      if (p.success) orders.set(p.data.family, p.data);
    }
    this.sources = sources;
    this.byId = new Map(sources.map((s) => [s.id, s]));
    this.orders = orders;
    await this.ladder.load();
    // The ladder: a source the vendor says is out steps aside until its reset; one with room again comes back.
    for (const s of sources) {
      const out = s.quotas.some((q) => q.state === 'exhausted');
      if (out) {
        const fam = s.families[0] ?? null;
        const order = fam ? orders.get(fam) : undefined;
        const next = order?.entries.find(
          (e) => e.on && e.source !== s.id && rankIn(order, e.source) > rankIn(order, s.id),
        );
        await this.ladder.stepUp({
          family: fam,
          source: s.id,
          to_source: next?.source ?? null,
          returns_at: backAtOf(s.quotas),
        });
      } else {
        const step = this.ladder.outFor(s.id);
        const fresh = s.quotas.some(
          (q) => q.from === 'vendor_report' && !q.stale && q.read_at && step && q.read_at > step.stepped_at,
        );
        if (step && fresh) await this.ladder.comeBack(s.id);
      }
    }
    this.meters = await this.measure(orders, credit);
    this.margins = allowances.filter((a) => a.ceiling !== undefined);
    if (this.deps.budget) {
      const per = this.periods(
        credit?.enabled ? { start: credit.cycle_start, end: credit.cycle_ends } : null,
      );
      try {
        await this.deps.budget.refresh({ day: per.day, month: per.month });
      } catch (err) {
        log.warn({ err }, 'spend caps could not be read; routing goes on without them');
      }
    }
    this.blocked = this.computeBlocks();
    await this.deps.free?.refresh();
    this.builtAt = now;
    this.deps.pro?.recordHealth?.(this.health());
    await this.tellCrossings();
    await this.tellPlans();
  }

  /** PV2a: a plan's allowance moved (numbers only), or its engine now says it is signed out. */
  private async tellPlans(): Promise<void> {
    const publish = this.deps.publishPlan;
    if (!publish) return;
    for (const s of this.sources) {
      if (!s.plan) continue;
      const windows = s.quotas
        .filter((q) => q.from === 'vendor_report' || q.from === 'ancile_count')
        .slice(0, 8)
        .map((q) => ({
          id: q.id,
          used: q.used === null ? null : Math.round(q.used * 1000) / 1000,
          resets_at: q.resets_at,
          from: q.from as 'vendor_report' | 'ancile_count',
        }));
      const numbers = JSON.stringify(windows);
      const signedOut = s.health === 'signed_out';
      const was = this.toldPlan.get(s.plan);
      this.toldPlan.set(s.plan, { numbers, signedOut });
      try {
        if (windows.length && was?.numbers !== numbers)
          await publish({ topic: 'plan.allowance.changed', payload: { plan: s.plan, windows } });
        if (signedOut && !was?.signedOut && s.kind === 'engine')
          await publish({
            topic: 'plan.signed_out',
            payload: { plan: s.plan, engine: s.id.slice('engine.'.length) },
          });
      } catch (err) {
        log.warn({ err: (err as Error).message, plan: s.plan }, 'a plan event could not be told');
      }
    }
  }

  /** The start of each period, in the person's zone: today, this month, and the credit cycle (else the month). */
  private periods(credit: { start: string; end: string } | null) {
    const tz = this.tz();
    const now = this.now();
    const p = parts(tz, now);
    const day = localMidnight(tz, p.y, p.m, p.d);
    const month = localMidnight(tz, p.y, p.m, 1);
    const nextMonth = p.m === 12 ? localMidnight(tz, p.y + 1, 1, 1) : localMidnight(tz, p.y, p.m + 1, 1);
    return {
      day: { from: new Date(day), to: new Date(day + 86_400_000 + 3_600_000) },
      month: { from: new Date(month), to: new Date(nextMonth) },
      cycle: credit
        ? { from: new Date(credit.start), to: new Date(credit.end) }
        : { from: new Date(month), to: new Date(nextMonth) },
    };
  }

  private async measure(
    orders: ReadonlyMap<string, PaymentOrder>,
    credit: CreditStatus | null,
  ): Promise<SourceMeter[]> {
    // A dollar limit "a cycle" follows the credit's own cycle; with no credit set up, the calendar month.
    const per = this.periods(credit?.enabled ? { start: credit.cycle_start, end: credit.cycle_ends } : null);
    const cache = new Map<string, PeriodSpend>();
    const spendOf = async (source: string): Promise<PeriodSpend | null> => {
      const hit = cache.get(source);
      if (hit) return hit;
      try {
        const [day, month, cycle] = await Promise.all([
          this.deps.spend.spentUsd(source, per.day.from, per.day.to),
          this.deps.spend.spentUsd(source, per.month.from, per.month.to),
          this.deps.spend.spentUsd(source, per.cycle.from, per.cycle.to),
        ]);
        const s = { day, month, cycle };
        cache.set(source, s);
        return s;
      } catch (err) {
        log.warn({ err, source }, 'spend could not be read; the meter shows no reading');
        return null;
      }
    };
    const out: SourceMeter[] = [];
    for (const o of orders.values())
      for (const e of o.entries) {
        const s = this.byId.get(e.source);
        if (!s) continue;
        out.push(meterOf(o.family, e, s, e.limit.kind === 'usd' ? await spendOf(s.id) : null));
      }
    return out;
  }

  private computeBlocks(): Map<string, Block> {
    const out = new Map<string, Block>();
    for (const s of this.sources) {
      if (s.quotas.some((q) => q.state === 'exhausted')) {
        out.set(s.id, { cause: 'exhausted', backAt: backAtOf(s.quotas) });
        continue;
      }
      const step = this.ladder.outFor(s.id);
      if (step) {
        out.set(s.id, { cause: 'ladder', backAt: step.returns_at });
        continue;
      }
      // BG1: a free allowance at your margin: move on before the edge, back at its reset.
      const near = this.margins.find(
        (a) => a.source === s.id && a.ceiling !== undefined && a.used >= a.ceiling,
      );
      if (near) out.set(s.id, { cause: 'allowance', backAt: near.resets_at });
    }
    for (const m of this.meters) {
      if (m.state !== 'at_limit' || out.has(m.source)) continue;
      out.set(m.source, { cause: 'limit', backAt: null, limit: m.limit });
    }
    return out;
  }

  /** One notification per source and period when it reaches the limit you set. */
  private async tellCrossings(): Promise<void> {
    if (!this.deps.notify) return;
    const p = parts(this.tz(), this.now());
    for (const m of this.meters) {
      if (m.state !== 'at_limit') continue;
      const key = `${m.source}:${m.family}:${p.y}-${p.m}-${m.limit.kind === 'usd' && m.limit.per === 'day' ? p.d : 0}`;
      if (this.told.has(key)) continue;
      this.told.add(key);
      const name = this.byId.get(m.source)?.name ?? m.source;
      await Promise.resolve(
        this.deps.notify({
          id: `ntf_fabric_limit_${key}`,
          title: `${name} reached your limit`,
          body: `${m.words}. The next source in your order for ${familyName(m.family)} answers now.`,
        }),
      ).catch(() => undefined);
    }
  }

  /* ---- what routing asks ------------------------------------------------------------------- */

  /** The source a model bills to, from its billing (the registry's SourcePolicy). */
  sourceFor(m: ModelConfig, billing: ModelBilling): string {
    return sourceIdOf(m, billing);
  }

  /** The source a model answers on. */
  sourceOf(m: ModelConfig): string {
    const b = this.deps.registry.billingFor(m.id);
    return b ? sourceIdOf(m, b) : `key.${m.provider}`;
  }

  /** The source id and how people read it, for a seam or a receipt. */
  source(id: string): FabricSource | undefined {
    return this.byId.get(id);
  }

  nameOf(id: string): string {
    return this.byId.get(id)?.name ?? id;
  }

  /** Where a model's source sits in its family's saved order (0 when there is none): tiers.ts sourceRank. */
  rank(m: ModelConfig): number {
    return rankIn(this.orders.get(familyOf(m)), this.sourceOf(m));
  }

  /** Apply your order, your limits, the ladder and a private notebook's rule to a chain. */
  order(input: readonly ModelConfig[], ctx: FabricOrderContext): OrderResult {
    // FR1b: a free offer the catalogue does not let this request use is left out first (free-source.ts).
    const free = this.deps.free?.gate(input, ctx, {
      sourceOf: (m) => this.sourceOf(m),
      familyOf,
      time: this.time,
    });
    // PV2a: work nobody is watching never uses a plan whose terms allow only interactive use.
    const { chain, seams: kept } = this.keepAttended(free?.chain ?? input, ctx);
    const result = this.applied(chain, ctx);
    const seams = [...(free?.seams ?? []), ...kept, ...result.seams].map((s) => this.markBilled(s));
    const band = this.inBand(input[0], result.chain, seams);
    const gate = this.gateOf(band.chain[0]);
    for (const s of band.seams) this.noteSwitch(s, band.weaker);
    return { ...result, chain: band.chain, seams: band.seams, gate };
  }

  /* ---- BG1: caps, the free-allowance margin and the quality band -------------------------- */

  private tier(m: ModelConfig): number | null {
    const t = this.deps.registry.tierOf?.(m);
    return t ? TIER_RANK[t] : null;
  }

  /**
   * A fallback for money stays inside a quality band: no more than one tier below the model that would have
   * answered. A weaker one is said so in the seam's words (and in Why). When the band would leave nothing,
   * the chain is kept as it is (a weaker answer beats none) and says so.
   */
  private inBand(
    head: ModelConfig | undefined,
    chain: ModelConfig[],
    seams: SourceSeam[],
  ): { chain: ModelConfig[]; seams: SourceSeam[]; weaker: boolean } {
    const forMoney = (c: SourceSeam['cause']) =>
      c === 'cap' ||
      c === 'allowance' ||
      c === 'ladder' ||
      c === 'limit' ||
      c === 'exhausted' ||
      c === 'cheaper';
    const moved = seams.some((s) => forMoney(s.cause));
    const headTier = head ? this.tier(head) : null;
    if (!moved || !head || headTier === null || !chain.length) return { chain, seams, weaker: false };
    const within = chain.filter((m) => (this.tier(m) ?? headTier) >= headTier - 1);
    const next = within.length ? within : chain;
    const nextTier = this.tier(next[0] as ModelConfig) ?? headTier;
    const weaker = nextTier < headTier;
    if (!weaker) return { chain: next, seams, weaker: false };
    const note = ` ${(next[0] as ModelConfig).display_name} is a step below ${head.display_name}, so the answer may be less thorough.`;
    return {
      chain: next,
      seams: seams.map((s) => (forMoney(s.cause) ? { ...s, words: s.words + note } : s)),
      weaker: true,
    };
  }

  /** What a cap says about the model that would answer: switch has already left it out, so only ask and stop remain. */
  private gateOf(m: ModelConfig | undefined): CapVerdict | null {
    if (!m || !this.deps.budget) return null;
    const v = this.deps.budget.verdict(m, this.sourceOf(m));
    return v && v.action !== 'switch' ? v : null;
  }

  private noteSwitch(s: SourceSeam, weaker: boolean): void {
    if (!this.deps.budget || (s.cause !== 'cap' && s.cause !== 'allowance')) return;
    this.deps.budget.recordSwitch({
      cause: s.cause,
      from: this.nameOf(s.from_source),
      to: s.to_source ? this.nameOf(s.to_source) : null,
      words: s.words,
      weaker,
    });
  }

  /** A model a switch cap leaves out; an ask or stop cap leaves out a model deeper in the chain, never the first. */
  private modelBlock = (m: ModelConfig, first: boolean): Block | undefined => {
    const v = this.deps.budget?.verdict(m, this.sourceOf(m));
    if (!v) return undefined;
    if (v.action !== 'switch' && first) return undefined;
    return { cause: 'cap', backAt: v.meter.resets_at, limit: null };
  };

  /** The error for a cap that asks or stops the call. The ask also waits on you in Settings. */
  capError(v: CapVerdict, m: ModelConfig): AncileError {
    const cap = v.meter.cap;
    if (v.action === 'ask') {
      void this.deps.budget?.raiseAsk(v, m);
      return new AncileError({
        code: BUDGET_ERRORS.ask,
        title: `${m.display_name} reached the spend cap you set`,
        hint: `${v.meter.words}. Nothing was spent. Allow one more turn, or until it resets at ${this.time(v.meter.resets_at)}, in Settings › Models › Spend and limits.`,
        status: 402,
        errorClass: 'permanent',
        context: { cap_id: cap.id, resets_at: v.meter.resets_at },
      });
    }
    return new AncileError({
      code: BUDGET_ERRORS.stop,
      title: `${m.display_name} reached the spend cap you set`,
      hint: `${v.meter.words}. Nothing was spent. It starts again at ${this.time(v.meter.resets_at)}; raise the cap in Settings › Models › Spend and limits to go on now.`,
      status: 402,
      errorClass: 'permanent',
      context: { cap_id: cap.id, resets_at: v.meter.resets_at },
    });
  }

  /** Switches made for money, in the last day. */
  switches(): BudgetSwitch[] {
    return this.deps.budget?.recentSwitches() ?? [];
  }

  /** PV2a: a seam from a plan to a source that bills per use carries `billed`, so the thread says it once. */
  private markBilled(s: SourceSeam): SourceSeam {
    const from = this.byId.get(s.from_source);
    const to = s.to_source ? this.byId.get(s.to_source) : undefined;
    return from?.billing_class === 'subscription' && to?.billing_class === 'metered'
      ? { ...s, billed: true }
      : s;
  }

  /** PV2a: leave interactive-only plans out of unattended work, with one seam for the head it moved. */
  private keepAttended(
    chain: readonly ModelConfig[],
    ctx: FabricOrderContext,
  ): { chain: readonly ModelConfig[]; seams: SourceSeam[] } {
    if (!ctx.unattended) return { chain, seams: [] };
    const out = chain.filter((m) => this.byId.get(this.sourceOf(m))?.use !== 'interactive');
    if (out.length === chain.length) return { chain, seams: [] };
    const head = chain[0];
    if (!head || out[0]?.id === head.id) return { chain: out, seams: [] };
    const from = this.sourceOf(head);
    const to = out[0] ? this.sourceOf(out[0]) : null;
    return {
      chain: out,
      seams: [
        {
          family: familyOf(head),
          from_source: from,
          to_source: to,
          cause: 'interactive_only',
          words: seamWords({
            cause: 'interactive_only',
            fromName: this.nameOf(from),
            toName: to ? this.nameOf(to) : null,
          }),
          back_at: null,
        },
      ],
    };
  }

  /** Is this source a plan whose terms allow only interactive use? (automations, the scheduler) */
  interactiveOnly(sourceId: string): FabricSource | null {
    const s = this.byId.get(sourceId);
    return s?.use === 'interactive' ? s : null;
  }

  /** The queue's view of an engine (acp/live.ts): its source's limit on requests at once. */
  slotForEngine(engineId: string): { source: string; name: string; limit: number } | null {
    const id = `engine.${engineId}`;
    const s = this.byId.get(id);
    return s?.concurrency ? { source: id, name: s.name, limit: s.concurrency } : null;
  }

  private applied(chain: readonly ModelConfig[], ctx: OrderContext): OrderResult {
    const result = applyOrder(chain, ctx, {
      sourceOf: (m) => this.sourceOf(m),
      familyOf,
      classOf,
      orders: this.orders,
      blocked: this.blocked,
      isLocal: (m) => isLocalModel(m),
      nameOf: (id) => this.nameOf(id),
      siblingsOf: (m) => {
        const k = classOf(m);
        const own = this.sourceOf(m);
        return this.deps.registry
          .readyChat()
          .filter((x) => x.id !== m.id && classOf(x) === k && this.sourceOf(x) !== own);
      },
      time: this.time,
      ...(this.deps.budget && { modelBlock: this.modelBlock }),
    });
    // TODO(phase-6): Pro seam.
    const ruled = this.deps.pro?.rules?.(result.chain, ctx);
    return ruled ? { ...result, chain: ruled } : result;
  }

  /** The error for an all-out stop the person chose (wait or ask). */
  allOutError(a: AllOut): AncileError {
    const fam = familyName(a.family);
    const back = a.backAt ? this.time(a.backAt) : null;
    if (a.choice === 'wait')
      return new AncileError({
        code: 'fabric.waiting_for_reset',
        title: `Every way to pay for ${fam} is at your limit`,
        hint: back
          ? `NVX Ancile is waiting, as you chose. Send again after ${back}, when the first one comes back, or raise a limit in Settings › Models › Payment sources.`
          : 'NVX Ancile is waiting, as you chose. Send again after the next reset, or raise a limit in Settings › Models › Payment sources.',
        status: 429,
        retryable: true,
        errorClass: 'capacity',
      });
    return new AncileError({
      code: 'fabric.all_at_limit',
      title: `Every way to pay for ${fam} is at your limit`,
      hint: 'Raise a limit in Settings › Models › Payment sources, pick a cheaper model from the model chip, or wait for the next reset.',
      status: 409,
      errorClass: 'permanent',
    });
  }

  /** A provider said there is no more (no credit, a 402): step past its source until a fresh reading. */
  async noteOut(m: ModelConfig): Promise<void> {
    const s = this.sourceOf(m);
    await this.ladder.stepUp({ family: familyOf(m), source: s, to_source: null, returns_at: null });
    this.blocked = this.computeBlocks();
    // BG1: out of credit is a switch for money too: the status bar says it, and the next route answers.
    this.deps.budget?.recordSwitch({
      cause: 'out_of_credit',
      from: this.nameOf(s),
      to: null,
      words: `${this.nameOf(s)} said it has no credit left, so the next route in your order answers.`,
      weaker: false,
    });
  }

  /** The queue's view: a source with a limit on simultaneous requests. */
  slotFor(m: ModelConfig): { source: string; name: string; limit: number } | null {
    const id = this.sourceOf(m);
    const s = this.byId.get(id);
    return s?.concurrency ? { source: id, name: s.name, limit: s.concurrency } : null;
  }

  /* ---- what Settings and the status bar read ----------------------------------------------- */

  /** Every family with two or more sources, and the order it has (saved, or the suggested one). */
  private familyOrders(): (PaymentOrder & { saved: boolean })[] {
    const byFamily = new Map<string, FabricSource[]>();
    for (const s of this.sources) {
      if (s.kind === 'offline') continue;
      for (const f of s.families) byFamily.set(f, [...(byFamily.get(f) ?? []), s]);
    }
    const out: (PaymentOrder & { saved: boolean })[] = [];
    for (const o of this.orders.values()) out.push({ ...o, saved: true });
    for (const [family, list] of byFamily) {
      if (this.orders.has(family) || list.length < 2) continue;
      const sorted = [...list].sort(
        (a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.id.localeCompare(b.id),
      );
      out.push({
        family,
        entries: sorted.map((s) => ({ source: s.id, limit: { kind: 'none' }, on: true })),
        when_all_out: 'cheaper',
        saved: false,
      });
    }
    return out.sort((a, b) =>
      a.family === 'anthropic' ? -1 : b.family === 'anthropic' ? 1 : a.family.localeCompare(b.family),
    );
  }

  health(): FabricHealth {
    const lines: FabricHealth['lines'] = [];
    const state = (ss: FabricSource[]): 'ok' | 'warn' | 'out' | 'off' => {
      if (!ss.length) return 'off';
      const qs = ss.flatMap((s) => s.quotas);
      if (qs.some((q) => q.state === 'exhausted') || ss.some((s) => this.blocked.has(s.id))) return 'out';
      if (qs.some((q) => q.state === 'approaching') || ss.some((s) => s.health !== 'ready')) return 'warn';
      return 'ok';
    };
    const add = (kind: FabricHealth['lines'][number]['kind'], ss: FabricSource[], words: string) => {
      if (ss.length) lines.push({ kind, state: state(ss), words });
    };
    const of = (k: FabricSource['kind']) => this.sources.filter((s) => s.kind === k);
    const pct = (s: FabricSource) => {
      const q = [...s.quotas]
        .filter((x) => x.used !== null && !x.stale)
        .sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0];
      if (!q) return `${s.name}: no reading yet`;
      // A key from the linked organisation spends the included credit, then bought balance: Ancile's estimate of the split.
      if (
        s.kind === 'credit' &&
        q.used_amount != null &&
        q.limit_amount != null &&
        q.used_amount > q.limit_amount
      )
        return `${s.name} used up, about $${(q.used_amount - q.limit_amount).toFixed(2)} from your bought balance (estimate)`;
      return `${s.name} ${Math.round((q.used ?? 0) * 100)}%`;
    };
    // PV2a: a plan an engine carries is a plan too; its figure is the maker's, or NVX Ancile's count, said so.
    const plans = this.sources.filter(
      (s) => s.kind === 'plan' || (s.kind === 'engine' && s.plan && s.health !== 'off'),
    );
    const planLine = (s: FabricSource) => {
      if (s.quotas.some((q) => q.used !== null && !q.stale)) return pct(s);
      const c = s.quotas.find((q) => q.from === 'ancile_count' && q.window === 'session');
      return c ? `${s.name} ${c.used_amount ?? 0} turns in 5 hours (NVX Ancile's count)` : pct(s);
    };
    add('plans', plans, plans.map(planLine).join(', '));
    add(
      'credits',
      [...of('credit'), ...of('openrouter')],
      [...of('credit'), ...of('openrouter')].map(pct).join(', '),
    );
    const free = this.sources.filter((s) => s.quotas.some((q) => q.window === 'day' && q.unit !== 'usd'));
    add('allowances', free, free.map(pct).join(', '));
    const engines = of('engine').filter((s) => s.health !== 'off');
    add(
      'engines',
      engines,
      `${engines.filter((s) => s.health === 'ready').length} of ${engines.length} ${engines.length === 1 ? 'engine' : 'engines'} ready`,
    );
    const nodes = of('node');
    add('nodes', nodes, nodes.map((s) => plural(s.ready_models, 'node model')).join(''));
    const local = of('local');
    add('local', local, local.map((s) => plural(s.ready_models, 'local model')).join(''));

    // The tightest: your limit where you set one, else the fullest vendor reading.
    let tight: FabricHealth['tightest'] = null;
    for (const m of this.meters) {
      if (m.used === null) continue;
      if (!tight || Math.min(1, m.used) > tight.used)
        tight = {
          source: m.source,
          name: this.nameOf(m.source),
          used: Math.min(1, m.used),
          state: m.state === 'at_limit' ? 'exhausted' : m.state === 'near' ? 'approaching' : 'healthy',
          words: `${this.nameOf(m.source)}: ${m.words}`,
        };
    }
    for (const s of this.sources)
      for (const q of s.quotas) {
        if (q.used === null || q.stale) continue;
        const u = Math.min(1, q.used);
        if (!tight || u > tight.used)
          tight = {
            source: s.id,
            name: s.name,
            used: u,
            state: q.state,
            words: `${s.name}: ${Math.round(q.used * 100)}% used${q.from === 'ancile_count' ? " (NVX Ancile's count)" : ''}`,
          };
      }
    const last = this.switches()[0];
    return {
      tightest: tight,
      lines,
      attention: [...this.blocked.values()].some((b) => b.cause !== 'off'),
      ...(last && { switched: { words: last.words, at: last.at } }),
    };
  }

  async snapshot(): Promise<FabricSnapshot> {
    await this.refresh();
    return {
      sources: this.sources,
      orders: this.familyOrders(),
      meters: this.meters,
      ladder: this.ladder.list(),
      queues: this.queue.states(),
      health: this.health(),
      at: new Date(this.builtAt || this.now()).toISOString(),
    };
  }

  /* ---- what Settings writes ---------------------------------------------------------------- */

  async saveOrder(order: PaymentOrder): Promise<void> {
    for (const e of order.entries)
      if (!this.byId.has(e.source))
        throw new AncileError({
          code: 'fabric.unknown_source',
          title: `${e.source} is not a payment source here`,
          hint: 'Reload Settings › Models › Payment sources and save the order again.',
          status: 422,
          errorClass: 'permanent',
        });
    const ids = order.entries.map((e) => e.source);
    if (new Set(ids).size !== ids.length || !order.entries.some((e) => e.on))
      throw new AncileError({
        code: 'fabric.order_invalid',
        title: 'This order cannot be saved',
        hint: 'Each source can appear once, and at least one must be on.',
        status: 422,
        errorClass: 'permanent',
      });
    const all = ((await this.deps.settings.get<PaymentOrder[]>(ORDERS_SETTING)) ?? []).filter(
      (o) => o?.family !== order.family,
    );
    await this.deps.settings.set(ORDERS_SETTING, [...all, order]);
    await this.refresh(true);
  }

  async clearOrder(family: string): Promise<void> {
    const all = ((await this.deps.settings.get<PaymentOrder[]>(ORDERS_SETTING)) ?? []).filter(
      (o) => o?.family !== family,
    );
    await this.deps.settings.set(ORDERS_SETTING, all);
    await this.refresh(true);
  }
}
