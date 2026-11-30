/**
 * ------------------------------------------------------------------
 *  Title    |  Agents and GPU nodes
 *  Ref      |  DESIGN.md §4.3, §5.3 · CT1 · docs/permissions.md
 *           |  (Compute for agents)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Three tools that let an agent look at, create and run
 *           |  GPU nodes, and the fixed rules that watch every one
 *           |  of those calls: use a node you already have before
 *           |  renting another, say why, mind the price, the daily
 *           |  cap and the node limit, always stop when idle, and
 *           |  never delete a disk without a person's yes.
 *  How      |  The rules are plain code over a snapshot of the
 *           |  Controller (nodes, provider, costs, idle rules). They
 *           |  run in the gate before the call (a block refuses in
 *           |  every preset, an ask asks every time and is never
 *           |  remembered) and again, under one lock, just before
 *           |  the tool acts, so two runs asking at once cannot both
 *           |  create. Auto mode's decision model, when on, comes
 *           |  after these rules and never overrules them.
 *  Note     |  Spend today is the Controller's total since this
 *           |  day's first look, or what agents added today,
 *           |  whichever is more. Prices before a node exists are
 *           |  listed prices (gpu.ts). Which threads use a node is
 *           |  what agents did with it; a thread that only chats
 *           |  with a model on it is not seen yet.
 *           |  TODO(phase-5): count a thread whose model runs on the
 *           |  node as using it.
 * ------------------------------------------------------------------
 */

import { AncileError, type ComputeEffect } from '@nvx/contracts';
import type { ComputeNode, CostSummary, ProviderStatus, Rule } from '@nvx/contracts/controller';
import { ulid } from 'ulid';
import { z } from 'zod';
import { logFor } from '../obs/logger';
import type { FloorHit } from '../permissions/auto/floors';
import type { FixedCall, FixedCheck } from '../permissions/fixed';
import { reasonProblem, reasonText } from '../permissions/reason';
import type { ComputeEffectSink } from '../runs/ledger';
import { keepsLocal } from '../scopes';
import type { SettingsStore } from '../settings';
import type { ToolScope, ToolSpec } from '../tools/registry';
import type { ControllerClient } from './controller';
import { gpuClass, gpuCount, gpuFits, listedRate, nextFits } from './gpu';

const log = logFor('compute-agent');

export const LEDGER_KEY = 'compute.agent_ledger';
export const SPEND_DAY_KEY = 'compute.spend_day';

export const DEFAULT_IDLE_MINUTES = 15;
const IDLE_MIN = 5;
const IDLE_MAX = 120;
/** A thread that did something with a node in this long is "using" it. */
const USE_WINDOW_MS = 6 * 60 * 60_000;
/** After the Controller fails to answer, ask it again no sooner than this (no retry storm). */
const DOWN_FOR_MS = 30_000;
const ACTIVE = new Set(['creating', 'starting', 'running']);
const FITTING = new Set(['creating', 'starting', 'running', 'stopped', 'stopping']);

export interface ComputeCaps {
  compute_usd_per_day: number;
  compute_nodes_max: number;
}

/* ---- the arguments ------------------------------------------------------------ */

const reasonField = z.string().max(500).default('');

export const CreateArgs = z
  .object({
    reason: reasonField,
    gpu_type_id: z.string().min(1).max(120),
    gpu_count: z.number().int().min(1).max(4).default(1),
    template_id: z.string().min(1).max(120).optional(),
    image: z.string().min(1).max(300).optional(),
    disk_gb: z.number().int().min(5).max(200).default(40),
    volume_gb: z
      .number()
      .int()
      .max(200)
      .refine((v) => v === 0 || v >= 10, 'A volume is 0 (none) or at least 10 GB.')
      .default(0),
    region: z.string().min(1).max(60).optional(),
    cloud: z.enum(['secure', 'community']).default('secure'),
    idle_stop_minutes: z.number().int().min(IDLE_MIN).max(IDLE_MAX).default(DEFAULT_IDLE_MINUTES),
    expected_hours: z.number().min(0.25).max(24).default(1),
    why_not_existing: z.string().max(500).optional(),
    name: z.string().min(1).max(80).optional(),
  })
  .strict()
  .refine((a) => Boolean(a.template_id) !== Boolean(a.image), {
    message: 'Give a template_id or an image, not both and not neither.',
    path: ['template_id'],
  });
export type CreateArgs = z.infer<typeof CreateArgs>;

export const ActionArgs = z
  .object({
    node: z.string().min(1).max(120),
    action: z.enum(['start', 'stop', 'restart', 'terminate']),
    reason: reasonField,
    expected_hours: z.number().min(0.25).max(24).default(1),
  })
  .strict();
export type ActionArgs = z.infer<typeof ActionArgs>;

function argsProblem(err: z.ZodError): string {
  const idle = err.issues.find((i) => i.path[0] === 'idle_stop_minutes');
  if (idle)
    return `An agent cannot turn the idle stop off or set it outside ${IDLE_MIN} to ${IDLE_MAX} minutes. Leave idle_stop_minutes out for ${DEFAULT_IDLE_MINUTES}.`;
  const i = err.issues[0];
  return `${i?.path.join('.') || 'The arguments'}: ${i?.message ?? 'not valid'}`;
}

/* ---- the snapshot and the ledger ---------------------------------------------- */

export interface Snapshot {
  nodes: ComputeNode[];
  provider: ProviderStatus;
  rules: Rule[];
  total_to_date: number;
  month: string;
}

interface LedgerNode {
  thread: string | null;
  run: string | null;
  reason: string;
  /** template_id or image: what "the same template" means. */
  template: string;
  gpu_type_id: string;
  created_at: string;
  idle_minutes: number;
}
/** What the agent notes about one call; the run ledger keeps it (RL1c), the setting no longer does. */
interface LogEntry {
  thread: string | null;
  run: string | null;
  tool: string;
  action: ComputeEffect['action'];
  node: string | null;
  node_name?: string | null;
  rate_usd_hour?: number | null;
  expected_hours?: number | null;
  reason: string;
  note: string;
}
/**
 * The bookkeeping the rules read: nodes an agent made, who uses them, and what agents added to today's spend.
 * The history of what was done (and why) moved into the run ledger in RL1c.
 */
interface Ledger {
  nodes: Record<string, LedgerNode>;
  users: Record<string, Record<string, string>>;
  spend: { at: string; usd: number; node: string; kind: 'create' | 'start' }[];
}
const emptyLedger = (): Ledger => ({ nodes: {}, users: {}, spend: [] });

interface SpendDay {
  day: string;
  month: string;
  base: number;
}

const money = (n: number) => `$${n.toFixed(2)}`;
const SETTINGS_HINT = 'Settings → Privacy and permissions → Safety limits (from your browser)';

const block = (rule: string, reason: string): FloorHit => ({ verdict: 'block', rule, reason });
const ask = (rule: string, reason: string): FloorHit => ({ verdict: 'ask', rule, reason });

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'x';

/** The tool's action names, as the gate sees them. */
export const COMPUTE_ACTIONS = {
  nodes: 'compute.nodes',
  create: 'compute.create',
  action: 'compute.node_action',
} as const;

export interface ComputeAgentDeps {
  client: ControllerClient;
  settings: SettingsStore;
  caps: () => ComputeCaps;
  now?: () => number;
  /** RL1c: where each action is recorded (the run ledger). Without one the action is logged and not kept. */
  effects?: ComputeEffectSink;
}

export class ComputeAgent {
  private readonly now: () => number;
  private ledger: Ledger = emptyLedger();
  private day: SpendDay | null = null;
  private down: { until: number; err: AncileError } | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private effects: ComputeEffectSink | undefined;

  constructor(private readonly deps: ComputeAgentDeps) {
    this.now = deps.now ?? Date.now;
    this.effects = deps.effects;
  }

  /** RL1c: the run ledger is made after this agent, so main wires it in here. */
  setEffects(effects: ComputeEffectSink): void {
    this.effects = effects;
  }

  async load(): Promise<void> {
    const l = await this.deps.settings.get<Ledger & { log?: unknown }>(LEDGER_KEY);
    this.ledger = l ? { ...emptyLedger(), ...l } : emptyLedger();
    // The action log moved into the run ledger (migration 0065); never write an old copy back.
    delete (this.ledger as { log?: unknown }).log;
    this.day = (await this.deps.settings.get<SpendDay>(SPEND_DAY_KEY)) ?? null;
  }

  private async save(): Promise<void> {
    const t = this.now();
    const live = (iso: string, ms: number) => t - Date.parse(iso) < ms;
    for (const [node, threads] of Object.entries(this.ledger.users)) {
      for (const [th, at] of Object.entries(threads)) if (!live(at, USE_WINDOW_MS)) delete threads[th];
      if (!Object.keys(threads).length) delete this.ledger.users[node];
    }
    this.ledger.spend = this.ledger.spend.filter((s) => live(s.at, 2 * 86_400_000));
    const ids = Object.keys(this.ledger.nodes);
    if (ids.length > 200) for (const id of ids.slice(0, ids.length - 200)) delete this.ledger.nodes[id];
    await this.deps.settings.set(LEDGER_KEY, this.ledger);
  }

  /** Serialise the checks-and-act of create/start/stop, so two runs asking at once do not both create. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /* ---- reading the Controller ---- */

  async snapshot(): Promise<Snapshot> {
    if (this.down && this.now() < this.down.until) throw this.down.err;
    const c = this.deps.client;
    try {
      const [nodes, provider, rules, costs] = await Promise.all([
        c.get<{ items: ComputeNode[] }>('/nodes'),
        c.get<ProviderStatus>('/provider'),
        c.get<{ items: Rule[] }>('/rules'),
        c.get<CostSummary>('/costs'),
      ]);
      this.down = null;
      this.settleNodeSpend(nodes.items, costs);
      return {
        nodes: nodes.items,
        provider,
        rules: rules.items,
        total_to_date: costs.total_to_date,
        month: costs.month,
      };
    } catch (err) {
      if (err instanceof AncileError && err.code === 'compute.unavailable')
        this.down = { until: this.now() + DOWN_FOR_MS, err };
      throw err;
    }
  }

  /**
   * RL1c: a node that is no longer on has a total from the Controller; the estimate made from the listed rate
   * when an agent asked for it is settled to that total. Never waits and never throws into the call.
   */
  private settleNodeSpend(nodes: ComputeNode[], costs: CostSummary): void {
    if (!this.effects) return;
    const off = (id: string) => {
      const n = nodes.find((x) => x.id === id);
      return !n || n.observed_state === 'stopped';
    };
    const done = (costs.nodes ?? [])
      .filter((c) => off(c.node_id))
      .map((c) => ({ node_id: c.node_id, compute_cost: c.compute_cost }));
    if (done.length) void this.effects.settleNodes(done).catch(() => undefined);
  }

  private localDay(): string {
    const d = new Date(this.now());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Dollars of GPU time today: the Controller's total since this day's first look, or what agents added, whichever is more. */
  async spendToday(snap: Pick<Snapshot, 'total_to_date' | 'month'>): Promise<number> {
    const today = this.localDay();
    if (!this.day || this.day.day !== today) {
      this.day = { day: today, month: snap.month, base: snap.total_to_date };
      await this.deps.settings.set(SPEND_DAY_KEY, this.day);
    } else if (this.day.month !== snap.month) {
      this.day = { day: today, month: snap.month, base: 0 };
      await this.deps.settings.set(SPEND_DAY_KEY, this.day);
    }
    const delta = Math.max(0, snap.total_to_date - this.day.base);
    const added = this.ledger.spend
      .filter((s) => new Date(Date.parse(s.at)).toDateString() === new Date(this.now()).toDateString())
      .reduce((a, s) => a + s.usd, 0);
    return Math.max(delta, added);
  }

  private usersOf(nodeId: string, except: string | null): string[] {
    const t = this.now();
    const out = new Set<string>();
    for (const [th, at] of Object.entries(this.ledger.users[nodeId] ?? {}))
      if (th !== except && t - Date.parse(at) < USE_WINDOW_MS) out.add(th);
    const made = this.ledger.nodes[nodeId]?.thread;
    if (made && made !== except) out.add(made);
    return [...out];
  }

  private idleMinutesFor(rules: Rule[], nodeId: string): number | null {
    let best: number | null = null;
    for (const r of rules)
      if (
        r.kind === 'idle_timeout' &&
        r.enabled &&
        (r.config.node_ids === '*' || r.config.node_ids.includes(nodeId))
      )
        best = best === null ? r.config.idle_minutes : Math.min(best, r.config.idle_minutes);
    return best;
  }

  private findNode(nodes: ComputeNode[], ref: string): ComputeNode | undefined {
    const r = ref.trim().toLowerCase();
    return nodes.find((n) => n.id === ref) ?? nodes.find((n) => n.name.toLowerCase() === r);
  }

  /* ---- the rules ---- */

  /**
   * What the fixed rules say about this call: a block, an ask, or null. Reads the Controller; if it cannot,
   * that is itself the answer (a block that says so), never a pass.
   */
  async assess(call: Pick<FixedCall, 'action' | 'args' | 'scope' | 'effective'>): Promise<FloorHit | null> {
    if (!Object.values(COMPUTE_ACTIONS).includes(call.action as never)) return null;
    // A private notebook sends nothing to a machine somebody else runs.
    if (call.effective && keepsLocal(call.effective))
      return block(
        'compute.private',
        'Compute nodes are remote machines, so this notebook does not use them. A private notebook keeps its work on this computer. Use a local model, or ask from a notebook that is not private.',
      );
    if (call.action === COMPUTE_ACTIONS.nodes) return null;
    if (call.action === COMPUTE_ACTIONS.create) return this.assessCreate(call);
    return this.assessAction(call);
  }

  private async withSnapshot(): Promise<{ snap: Snapshot } | { hit: FloorHit }> {
    try {
      return { snap: await this.snapshot() };
    } catch (err) {
      if (err instanceof AncileError)
        return {
          hit: block(
            err.code.startsWith('compute.') ? err.code : 'compute.unavailable',
            `${err.title}. ${err.hint}`,
          ),
        };
      throw err;
    }
  }

  private providerHit(p: ProviderStatus): FloorHit | null {
    if (p.connected && p.kind !== 'fake') return null;
    return block(
      'compute.no_provider',
      'No GPU provider is connected, so no node can be created or started. Add your RunPod key in Settings → Models → Where models run, then ask again.',
    );
  }

  private limitHit(snap: Snapshot, extra: number): FloorHit | null {
    const max = this.deps.caps().compute_nodes_max;
    const active = snap.nodes.filter((n) => ACTIVE.has(n.observed_state) && n.provider !== 'fake');
    if (active.length + extra <= max) return null;
    return block(
      'compute.node_limit',
      `${active.length} GPU node${active.length === 1 ? ' is' : 's are'} running or starting (${active
        .map((n) => n.name)
        .join(
          ', ',
        )}), and the most an agent may have at once is ${max}. Use one of them, or stop one, or raise the limit in ${SETTINGS_HINT}.`,
    );
  }

  private costHits(spend: number, estimate: number, rate: number): { block?: FloorHit; ask?: FloorHit } {
    const cap = this.deps.caps().compute_usd_per_day;
    const projected = spend + estimate;
    const line = `${money(rate)} an hour, about ${money(estimate)} for this run, ${money(spend)} already today, against a daily cap of ${money(cap)}`;
    if (projected > cap)
      return {
        block: block(
          'compute.daily_cap',
          `That would take today's compute spend past its cap: ${line}. Stop a node you are not using, wait until tomorrow, or raise the cap in ${SETTINGS_HINT}.`,
        ),
      };
    if (projected > cap / 2)
      return {
        ask: ask('compute.spend_half', `It takes today's compute spend past half the daily cap: ${line}.`),
      };
    return {};
  }

  private reasonAsk(reason: unknown): FloorHit | null {
    const p = reasonProblem(reason);
    return p ? ask('compute.reason', `${p}. Check why it wants this before you allow it.`) : null;
  }

  private joined(asks: (FloorHit | null | undefined)[]): FloorHit | null {
    const list = asks.filter((a): a is FloorHit => !!a);
    const first = list[0];
    return first ? { ...first, reason: list.map((a) => a.reason).join(' ') } : null;
  }

  private async assessCreate(call: Pick<FixedCall, 'args' | 'scope'>): Promise<FloorHit | null> {
    const parsed = CreateArgs.safeParse(call.args ?? {});
    if (!parsed.success) return block('compute.args', argsProblem(parsed.error));
    const a = parsed.data;
    const got = await this.withSnapshot();
    if ('hit' in got) return got.hit;
    const { snap } = got;
    const bad = this.providerHit(snap.provider);
    if (bad) return bad;

    // 1. Reuse first.
    const want = { name: a.gpu_type_id, count: a.gpu_count };
    const template = a.template_id ?? a.image ?? '';
    const fits = snap.nodes
      .filter(
        (n) =>
          FITTING.has(n.observed_state) && gpuFits({ name: n.gpu_type, count: gpuCount(n.gpu_type) }, want),
      )
      .map((n) => {
        const known = this.ledger.nodes[n.id]?.template;
        return {
          n,
          kind:
            known === undefined
              ? ('possible' as const)
              : known === template
                ? ('exact' as const)
                : ('other' as const),
        };
      })
      .sort((x, y) => rank(x.n.observed_state) - rank(y.n.observed_state));
    const exact = fits.find((f) => f.kind === 'exact');
    const possible = fits.find((f) => f.kind === 'possible');
    const reuseWords = (n: ComputeNode) =>
      n.observed_state === 'running'
        ? `${n.name} is already running with a ${n.gpu_type}. Use it`
        : n.observed_state === 'stopped' || n.observed_state === 'stopping'
          ? `${n.name} is stopped, with a ${n.gpu_type}. Start it with compute_node_action instead of creating another`
          : `${n.name} is still starting, with a ${n.gpu_type}. Wait for it to come up and use it; do not create another`;
    if (exact) return block('compute.reuse', `${reuseWords(exact.n)}.`);
    let different: FloorHit | null = null;
    if (possible) {
      const why = reasonProblem(a.why_not_existing);
      if (why)
        return block(
          'compute.reuse',
          `${reuseWords(possible.n)}. If it does not suit the work, create again with why_not_existing saying exactly why (what it lacks).`,
        );
      different = ask(
        'compute.different_fit',
        `A node that could do this already exists (${possible.n.name}, ${possible.n.gpu_type}); it says that one does not suit: "${reasonText(a.why_not_existing).slice(0, 200)}".`,
      );
    }

    // 4. Node limit.
    const limit = this.limitHit(snap, 1);
    if (limit) return limit;

    // 3. Cost.
    const price = listedRate(a.gpu_type_id, a.gpu_count);
    const estimate = price.usd_hr * a.expected_hours;
    const spend = await this.spendToday(snap);
    const cost = this.costHits(spend, estimate, price.usd_hr);
    if (cost.block) return cost.block;
    const unknown = price.known
      ? null
      : ask(
          'compute.unknown_gpu',
          `The GPU "${a.gpu_type_id}" is not on NVX Ancile's price list, so it is counted at ${money(price.usd_hr)} an hour.`,
        );

    // 2. A reason.
    return this.joined([this.reasonAsk(a.reason), different, unknown, cost.ask]);
  }

  private async assessAction(call: Pick<FixedCall, 'args' | 'scope'>): Promise<FloorHit | null> {
    const parsed = ActionArgs.safeParse(call.args ?? {});
    if (!parsed.success) return block('compute.args', argsProblem(parsed.error));
    const a = parsed.data;
    const got = await this.withSnapshot();
    if ('hit' in got) return got.hit;
    const { snap } = got;
    const node = this.findNode(snap.nodes, a.node);
    if (!node)
      return block(
        'compute.node_missing',
        `There is no node called "${a.node.slice(0, 60)}". Call compute_nodes to see the ones that exist.`,
      );
    const state = node.observed_state;
    if (state === 'terminated' || state === 'terminating')
      return block(
        'compute.node_gone',
        `${node.name} is ${state}, so nothing can be done with it. Create a new node if you need one.`,
      );

    const asks: (FloorHit | null)[] = [this.reasonAsk(a.reason)];
    const others = this.usersOf(node.id, call.scope.threadId ?? null);

    if (a.action === 'start') {
      if (ACTIVE.has(state)) return null; // already on: the tool answers that, nothing is started
      const bad = this.providerHit(snap.provider);
      if (bad) return bad;
      const limit = this.limitHit(snap, 1);
      if (limit) return limit;
      const spend = await this.spendToday(snap);
      const rate = node.hourly_rate;
      const cost = this.costHits(spend, rate * a.expected_hours, rate);
      if (cost.block) return cost.block;
      asks.push(cost.ask ?? null);
    } else if (a.action === 'restart') {
      if (state === 'starting' || state === 'creating')
        return block(
          'compute.node_busy',
          `${node.name} is still starting. Wait for it, then ask again if it needs a restart.`,
        );
      if (state === 'stopped' || state === 'stopping')
        return block('compute.node_busy', `${node.name} is stopped. Start it instead of restarting it.`);
    }
    if (a.action !== 'start' && others.length)
      asks.push(
        ask(
          'compute.in_use',
          `${node.name} is also in use by ${others.length === 1 ? 'another thread' : `${others.length} other threads`} (${others.map((t) => `thread ${t}`).join(', ')}). Doing this stops their work on it.`,
        ),
      );
    if (a.action === 'terminate')
      asks.push(
        ask(
          'compute.terminate',
          `It would delete ${node.name} and its disk, and everything saved on it. That cannot be undone, so it always asks.`,
        ),
      );
    return this.joined(asks);
  }

  /** The gate seam (permissions/fixed.ts). */
  readonly fixed: FixedCheck = {
    evaluate: (call) => this.assess(call),
    facts: (call) => this.facts(call),
  };

  /**
   * What Auto mode's decision model reads beside the arguments of a create or a node action: the
   * nodes that exist, how many run, today's spend against the cap. Data only; a rule has already
   * had its say and the model can ask or refuse but never allow what a rule refused.
   */
  private async facts(call: Pick<FixedCall, 'action' | 'args'>): Promise<unknown> {
    if (call.action !== COMPUTE_ACTIONS.create && call.action !== COMPUTE_ACTIONS.action) return null;
    const got = await this.withSnapshot();
    if ('hit' in got) return { compute: 'unavailable', why: got.hit.reason };
    const caps = this.deps.caps();
    const args = call.args && typeof call.args === 'object' ? (call.args as Record<string, unknown>) : {};
    return {
      reason_given: reasonText(args.reason),
      existing_nodes: got.snap.nodes
        .filter((n) => n.observed_state !== 'terminated')
        .map((n) => ({ name: n.name, state: n.observed_state, gpu: n.gpu_type, per_hour: n.hourly_rate })),
      running_or_starting: got.snap.nodes.filter((n) => ACTIVE.has(n.observed_state) && n.provider !== 'fake')
        .length,
      node_limit: caps.compute_nodes_max,
      spend_today: money(await this.spendToday(got.snap)),
      daily_cap: money(caps.compute_usd_per_day),
    };
  }

  /* ---- the tools ---- */

  /** What an approval shows for a compute call: the reason, the price, today's spend, the nodes that exist. */
  private async preview(tool: 'create' | 'action', args: unknown, scope?: ToolScope): Promise<unknown> {
    const got = await this.withSnapshot();
    if ('hit' in got) return { note: got.hit.reason };
    const { snap } = got;
    const spend = await this.spendToday(snap);
    const cap = this.deps.caps().compute_usd_per_day;
    const nodes = snap.nodes
      .filter((n) => n.observed_state !== 'terminated')
      .map((n) => ({
        name: n.name,
        state: n.observed_state,
        gpu: n.gpu_type,
        per_hour: n.hourly_rate,
      }));
    const common = { spend_today: money(spend), daily_cap: money(cap), existing_nodes: nodes };
    if (tool === 'create') {
      const p = CreateArgs.safeParse(args);
      if (!p.success) return { note: argsProblem(p.error), ...common };
      const price = listedRate(p.data.gpu_type_id, p.data.gpu_count);
      return {
        reason: reasonText(p.data.reason) || '(none given)',
        gpu: `${p.data.gpu_count > 1 ? `${p.data.gpu_count}× ` : ''}${p.data.gpu_type_id}`,
        runs: p.data.template_id ? `template ${p.data.template_id}` : `image ${p.data.image}`,
        price_per_hour: `${money(price.usd_hr)}${price.known ? ' (listed, about)' : ' (not on the price list, counted high)'}`,
        estimate_for_this_run: `${money(price.usd_hr * p.data.expected_hours)} for ${p.data.expected_hours} h`,
        stops_when_idle: `${p.data.idle_stop_minutes} minutes`,
        ...(p.data.why_not_existing && { why_not_an_existing_node: reasonText(p.data.why_not_existing) }),
        ...common,
      };
    }
    const p = ActionArgs.safeParse(args);
    if (!p.success) return { note: argsProblem(p.error), ...common };
    const node = this.findNode(snap.nodes, p.data.node);
    const users = node ? this.usersOf(node.id, scope?.threadId ?? null) : [];
    return {
      reason: reasonText(p.data.reason) || '(none given)',
      action: p.data.action,
      node: node ? `${node.name} (${node.observed_state}, ${node.gpu_type})` : p.data.node,
      ...(node &&
        p.data.action === 'start' && {
          price_per_hour: money(node.hourly_rate),
          estimate_for_this_run: money(node.hourly_rate * p.data.expected_hours),
        }),
      ...(p.data.action === 'terminate' && {
        warning: 'This deletes the node and its disk. It cannot be undone.',
      }),
      ...(users.length && { also_used_by: users.map((t) => `thread ${t}`) }),
      ...common,
    };
  }

  private async note(entry: LogEntry): Promise<void> {
    const rate = entry.rate_usd_hour ?? null;
    const hours = entry.expected_hours ?? null;
    await this.effects
      ?.recordCompute({
        runId: entry.run,
        threadId: entry.thread,
        effect: {
          at: new Date(this.now()).toISOString(),
          action: entry.action,
          by: 'agent',
          node_id: entry.node,
          node_name: entry.node_name ?? null,
          rate_usd_hour: rate,
          expected_hours: hours,
          estimated_usd: rate !== null && hours !== null ? Math.round(rate * hours * 1e7) / 1e7 : null,
          settled_usd: null,
          reason: entry.reason.slice(0, 500),
          note: entry.note.slice(0, 200),
        },
      })
      .catch(() => undefined);
    log.info(
      {
        tool: entry.tool,
        action: entry.action,
        node: entry.node,
        thread: entry.thread,
        reason: entry.reason.slice(0, 200),
      },
      'an agent used compute',
    );
    await this.save();
  }

  private async idleRule(nodeId: string, minutes: number, rules: Rule[]): Promise<void> {
    const have = this.idleMinutesFor(rules, nodeId);
    if (have !== null && have <= IDLE_MAX) return;
    await this.deps.client.send('POST', '/rules', {
      kind: 'idle_timeout',
      enabled: true,
      config: { node_ids: [nodeId], idle_minutes: minutes },
    });
  }

  /** If the idle rule cannot be set, the node is stopped again: a node without an idle stop is not left running. */
  private async idleOrStop(nodeId: string, minutes: number, rules: Rule[], key: string): Promise<void> {
    try {
      await this.idleRule(nodeId, minutes, rules);
    } catch (err) {
      let stopped = false;
      try {
        await this.deps.client.send('POST', `/nodes/${encodeURIComponent(nodeId)}/actions`, {
          action: 'stop',
          idempotency_key: `agent-stop-${key}`,
          reason: 'Agent: the idle stop could not be set, so the node was stopped again',
        });
        stopped = true;
      } catch {
        /* reported below */
      }
      throw new AncileError({
        code: 'compute.idle_rule_failed',
        title: 'The idle stop could not be set on the node',
        hint: stopped
          ? 'The node was stopped again so it does not run up a bill. Try again in a minute.'
          : 'The node could not be stopped either. Open Settings → Models → Where models run and stop it.',
        status: 502,
        errorClass: 'transient',
        cause: err,
      });
    }
  }

  private refuse(hit: FloorHit): AncileError {
    return new AncileError({
      code: hit.rule.startsWith('compute.') ? hit.rule : 'compute.refused',
      title: hit.reason,
      hint: 'Nothing was created or changed. Use the node that exists, or tell the person what is in the way.',
      status: 409,
      errorClass: 'permanent',
    });
  }

  tools(): ToolSpec[] {
    const scopeOf = (s?: ToolScope) => ({ threadId: s?.threadId ?? null });
    const fixedScope = (s?: ToolScope) => ({
      threadId: s?.threadId ?? null,
      notebookId: s?.notebookId ?? null,
      workspaceId: s?.workspaceId ?? 'default',
    });
    const reasonProp = {
      type: 'string',
      maxLength: 500,
      description:
        'Why, in a sentence the person will read before they allow it: what the work is and why it needs this. "Needed" or "for the task" is asked about.',
    };

    const nodes: ToolSpec = {
      name: 'compute_nodes',
      description:
        'List the GPU nodes: state, GPU, price per hour, idle stop, and which threads use each. Read only. Call it before creating a node: a node that already fits is used instead.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      action: COMPUTE_ACTIONS.nodes,
      tier: 'auto',
      destructive: false,
      readOnly: true,
      source: { kind: 'builtin' },
      resource: () => 'compute:nodes',
      execute: async (_args, ctx) => {
        const snap = await this.snapshot();
        const spend = await this.spendToday(snap);
        const caps = this.deps.caps();
        const me = ctx.scope?.threadId ?? null;
        return {
          provider: { kind: snap.provider.kind, connected: snap.provider.connected },
          spend_today: money(spend),
          daily_cap: money(caps.compute_usd_per_day),
          nodes_running_or_starting: snap.nodes.filter(
            (n) => ACTIVE.has(n.observed_state) && n.provider !== 'fake',
          ).length,
          node_limit: caps.compute_nodes_max,
          nodes: snap.nodes
            .filter((n) => n.observed_state !== 'terminated')
            .map((n) => ({
              id: n.id,
              name: n.name,
              state: n.observed_state,
              gpu: n.gpu_type,
              region: n.region,
              price_per_hour: n.hourly_rate,
              idle_stop_minutes: this.idleMinutesFor(snap.rules, n.id),
              healthy: n.healthy,
              serves: n.served_models,
              last_activity_at: n.last_activity_at,
              made_by_an_agent: Boolean(this.ledger.nodes[n.id]),
              used_by: this.usersOf(n.id, null).map((t) => (t === me ? 'this thread' : `thread ${t}`)),
            })),
        };
      },
    };

    const create: ToolSpec = {
      name: 'compute_create_node',
      description:
        'Rent a new GPU node. Only after compute_nodes shows no node that fits: a running or stopped node of the same GPU class or better with the same template is used instead, and this is refused. It stops itself when idle (15 minutes unless you set 5 to 120), counts against a daily spend cap and a limit on nodes running at once, and every call is read by the person.',
      inputSchema: {
        type: 'object',
        properties: {
          reason: reasonProp,
          gpu_type_id: { type: 'string', description: 'The provider\'s GPU id, such as "NVIDIA RTX A6000".' },
          gpu_count: { type: 'integer', minimum: 1, maximum: 4 },
          template_id: { type: 'string', description: 'A provider template id. Give this or image.' },
          image: { type: 'string', description: 'A container image. Give this or template_id.' },
          disk_gb: { type: 'integer', minimum: 5, maximum: 200 },
          volume_gb: { type: 'integer', maximum: 200, description: '0 for none, otherwise 10 or more.' },
          region: { type: 'string' },
          cloud: { type: 'string', enum: ['secure', 'community'] },
          idle_stop_minutes: {
            type: 'integer',
            minimum: IDLE_MIN,
            maximum: IDLE_MAX,
            description: 'Default 15. It cannot be turned off.',
          },
          expected_hours: {
            type: 'number',
            minimum: 0.25,
            maximum: 24,
            description: 'How long you expect to need it: used for the cost estimate. Default 1.',
          },
          why_not_existing: {
            type: 'string',
            maxLength: 500,
            description: 'Only when a node that could do this exists: exactly what it lacks.',
          },
          name: { type: 'string', maxLength: 80 },
        },
        required: ['reason', 'gpu_type_id'],
        additionalProperties: false,
      },
      action: COMPUTE_ACTIONS.create,
      tier: 'gated',
      destructive: false,
      source: { kind: 'builtin' },
      resource: (args) => {
        const g = args && typeof args === 'object' ? (args as { gpu_type_id?: unknown }).gpu_type_id : '';
        return `compute:create/${slug(typeof g === 'string' ? g : '')}`;
      },
      preview: (args, scope) => this.preview('create', args, scope),
      execute: (args, ctx) =>
        this.locked(async () => {
          const parsed = CreateArgs.safeParse(args ?? {});
          if (!parsed.success)
            throw new AncileError({
              code: 'compute.args',
              title: argsProblem(parsed.error),
              hint: 'Fix the arguments and call again.',
              status: 400,
              errorClass: 'permanent',
            });
          const a = parsed.data;
          // The rules again, on fresh numbers, inside the lock: a node another run made a moment ago is seen here.
          this.down = null;
          const hit = await this.assess({
            action: COMPUTE_ACTIONS.create,
            args,
            scope: fixedScope(ctx.scope),
            effective: null,
          });
          if (hit?.verdict === 'block') throw this.refuse(hit);
          const price = listedRate(a.gpu_type_id, a.gpu_count);
          const name =
            a.name ??
            `agent ${gpuClass(a.gpu_type_id)?.label ?? a.gpu_type_id} ${ulid().slice(-4).toLowerCase()}`;
          let out: { operation_id: string; node_id: string };
          try {
            out = await this.deps.client.send('POST', '/nodes/create', {
              name,
              idempotency_key: `agent-${ctx.idempotencyKey}`.slice(0, 200),
              reason: `Agent: ${reasonText(a.reason)}`.slice(0, 500),
              spec: {
                gpu_type_id: a.gpu_type_id,
                gpu_count: a.gpu_count,
                ...(a.template_id && { template_id: a.template_id }),
                ...(a.image && { image: a.image }),
                ...(a.region && { region: a.region }),
                cloud: a.cloud,
                container_disk_gb: a.disk_gb,
                volume_gb: a.volume_gb,
              },
            });
          } catch (err) {
            if (err instanceof AncileError && /capacity/i.test(err.code)) {
              const next = nextFits(a.gpu_type_id);
              await this.note({
                thread: scopeOf(ctx.scope).threadId,
                run: ctx.runId ?? null,
                tool: 'compute_create_node',
                action: 'create',
                node: null,
                reason: reasonText(a.reason),
                note: `no capacity for ${a.gpu_type_id}`,
              });
              return {
                created: false,
                why: 'The provider has none of that GPU free right now.',
                next_fit: next.map((g) => ({
                  gpu_type_id: g.id,
                  label: g.label,
                  about_per_hour: g.usd_hr,
                  vram_gb: g.vram_gb,
                })),
                advice: next.length
                  ? `Nothing was created. The next fit is ${next[0]?.label} (about ${money(next[0]?.usd_hr ?? 0)} an hour); call compute_create_node again with it, and say in the reason that it is a swap.`
                  : 'Nothing was created. Try a different region, or tell the person.',
              };
            }
            throw err;
          }
          const rules = (
            await this.deps.client.get<{ items: Rule[] }>('/rules').catch(() => ({ items: [] as Rule[] }))
          ).items;
          this.ledger.nodes[out.node_id] = {
            thread: scopeOf(ctx.scope).threadId,
            run: ctx.runId ?? null,
            reason: reasonText(a.reason),
            template: a.template_id ?? a.image ?? '',
            gpu_type_id: a.gpu_type_id,
            created_at: new Date(this.now()).toISOString(),
            idle_minutes: a.idle_stop_minutes,
          };
          this.ledger.spend.push({
            at: new Date(this.now()).toISOString(),
            usd: price.usd_hr * a.expected_hours,
            node: out.node_id,
            kind: 'create',
          });
          await this.note({
            thread: scopeOf(ctx.scope).threadId,
            run: ctx.runId ?? null,
            tool: 'compute_create_node',
            action: 'create',
            node: out.node_id,
            node_name: name,
            rate_usd_hour: price.usd_hr,
            expected_hours: a.expected_hours,
            reason: reasonText(a.reason),
            note: `${a.gpu_type_id}, about ${money(price.usd_hr)} an hour`,
          });
          await this.idleOrStop(out.node_id, a.idle_stop_minutes, rules, ctx.idempotencyKey);
          return {
            created: true,
            node_id: out.node_id,
            operation_id: out.operation_id,
            name,
            about_per_hour: price.usd_hr,
            stops_when_idle_after_minutes: a.idle_stop_minutes,
            advice:
              'The node takes a few minutes to start. Wait for it (compute_nodes shows its state) and use it; do not create another.',
          };
        }),
    };

    const act: ToolSpec = {
      name: 'compute_node_action',
      description:
        'Start, stop, restart or terminate a GPU node. Start counts against the daily spend cap and the node limit. Stop and restart ask when another thread is using the node. Terminate deletes the disk and always asks the person.',
      inputSchema: {
        type: 'object',
        properties: {
          node: { type: 'string', description: 'The node id or name, from compute_nodes.' },
          action: { type: 'string', enum: ['start', 'stop', 'restart', 'terminate'] },
          reason: reasonProp,
          expected_hours: {
            type: 'number',
            minimum: 0.25,
            maximum: 24,
            description: 'For start: how long you expect to need it.',
          },
        },
        required: ['node', 'action', 'reason'],
        additionalProperties: false,
      },
      action: COMPUTE_ACTIONS.action,
      tier: 'gated',
      destructive: false,
      source: { kind: 'builtin' },
      resource: (args) => {
        const o = args && typeof args === 'object' ? (args as { node?: unknown; action?: unknown }) : {};
        return `compute:node/${slug(typeof o.node === 'string' ? o.node : '')}/${typeof o.action === 'string' ? slug(o.action) : 'x'}`;
      },
      preview: (args, scope) => this.preview('action', args, scope),
      execute: (args, ctx) =>
        this.locked(async () => {
          const parsed = ActionArgs.safeParse(args ?? {});
          if (!parsed.success)
            throw new AncileError({
              code: 'compute.args',
              title: argsProblem(parsed.error),
              hint: 'Fix the arguments and call again.',
              status: 400,
              errorClass: 'permanent',
            });
          const a = parsed.data;
          this.down = null;
          const hit = await this.assess({
            action: COMPUTE_ACTIONS.action,
            args,
            scope: fixedScope(ctx.scope),
            effective: null,
          });
          if (hit?.verdict === 'block') throw this.refuse(hit);
          const snap = await this.snapshot();
          const node = this.findNode(snap.nodes, a.node);
          if (!node)
            throw this.refuse(
              block('compute.node_missing', `There is no node called "${a.node.slice(0, 60)}".`),
            );
          const thread = scopeOf(ctx.scope).threadId;
          const on = ACTIVE.has(node.observed_state);
          if (
            (a.action === 'start' && on) ||
            (a.action === 'stop' && (node.observed_state === 'stopped' || node.observed_state === 'stopping'))
          )
            return {
              done: false,
              node: node.name,
              state: node.observed_state,
              advice:
                a.action === 'start'
                  ? 'It is already on (or starting). Wait for it and use it.'
                  : 'It is already stopped.',
            };
          const out = await this.deps.client.send<{ operation_id?: string }>(
            'POST',
            `/nodes/${encodeURIComponent(node.id)}/actions`,
            {
              action: a.action,
              idempotency_key: `agent-${ctx.idempotencyKey}`.slice(0, 200),
              reason: `Agent: ${reasonText(a.reason)}`.slice(0, 500),
            },
          );
          if (a.action === 'start' || a.action === 'restart') {
            if (thread) {
              const users = this.ledger.users[node.id] ?? {};
              users[thread] = new Date(this.now()).toISOString();
              this.ledger.users[node.id] = users;
            }
            if (a.action === 'start')
              this.ledger.spend.push({
                at: new Date(this.now()).toISOString(),
                usd: node.hourly_rate * a.expected_hours,
                node: node.id,
                kind: 'start',
              });
          }
          if (a.action === 'terminate') {
            delete this.ledger.users[node.id];
            delete this.ledger.nodes[node.id];
          }
          const rented = a.action === 'start';
          await this.note({
            thread,
            run: ctx.runId ?? null,
            tool: 'compute_node_action',
            action: a.action,
            node: node.id,
            node_name: node.name,
            rate_usd_hour: rented ? node.hourly_rate : null,
            expected_hours: rented ? a.expected_hours : null,
            reason: reasonText(a.reason),
            note: node.name,
          });
          if (a.action === 'start' || a.action === 'restart')
            await this.idleOrStop(node.id, DEFAULT_IDLE_MINUTES, snap.rules, ctx.idempotencyKey);
          return {
            done: true,
            node: node.name,
            action: a.action,
            operation_id: out?.operation_id ?? null,
            advice:
              a.action === 'terminate'
                ? 'The node and its disk are being deleted.'
                : 'Asked. It can take a minute or two; compute_nodes shows its state.',
          };
        }),
    };

    return [nodes, create, act];
  }
}

/** Running nodes are the best to reuse, then starting ones, then stopped. */
function rank(state: string): number {
  return state === 'running' ? 0 : state === 'starting' || state === 'creating' ? 1 : 2;
}
