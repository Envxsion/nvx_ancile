/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: the service, and the question that waits
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.7, §8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold what surface_emit and the answer route share: the
 *           |  checker's context, the rules for a question that pauses
 *           |  a run, and the answer coming back.
 *  How      |  A choices or form call with `wait: true` pauses the run
 *           |  on that tool call as an approval does: the tool's hold
 *           |  hook (tools/registry.ts) stores the question as
 *           |  `waiting` with a deadline and the pipeline checkpoints
 *           |  and releases the worker and the lease. The answer
 *           |  (POST /surfaces/:id/answer), a dismissal, or the clock
 *           |  moves it to a final status with one conditional update,
 *           |  and the run is resumed; the tool then runs and returns
 *           |  the answer (ids and values) as its result, or says the
 *           |  default was used. How long a question waits follows the
 *           |  autonomy tier and is never longer than an approval's
 *           |  own limit. On Auto it waits only for taste (a choice
 *           |  with previews), what cannot be undone and a critical
 *           |  decision (with its assumption); anything else
 *           |  proceeds on its default and says so. One question at a
 *           |  time in a thread, three in a run. While an approval is
 *           |  open in the thread the question waits behind it: it
 *           |  cannot be answered, so nothing can pass for the gate.
 *  Note     |  A question's timer lives in this process; start() puts
 *           |  the clock back after a restart and settles any that ran
 *           |  out while Core was down. A run held on a question is not
 *           |  resumed by the approvals' reconcile pass (heldRuns).
 * ------------------------------------------------------------------
 */

import {
  ALL_ACTIONS,
  type AutonomyTier,
  type CheckedSurface,
  checkAnswer,
  checkSurface,
  composeActions,
  normaliseViewCall,
  type Surface,
  type SurfaceAnswerRequest,
  type SurfaceCheck,
  type SurfaceCheckContext,
  type SurfaceSource,
} from '@nvx/contracts';
import type { DecisionResult } from '../permissions/decide';
import type { GateRequest } from '../permissions/gate';
import {
  surfaceAlreadyAnswered,
  surfaceBadAnswer,
  surfaceBadPress,
  surfaceBehindGate,
  surfaceNotFound,
} from './errors';
import type { SurfaceStore } from './store';
import type { Vetted, ViewService } from './views/service';

/** How long a question waits for the person, by autonomy tier. Never more than an approval's own limit. */
export const QUESTION_WAIT_MS: Record<AutonomyTier, number> = {
  manual: 24 * 60 * 60_000,
  balanced: 30 * 60_000,
  auto: 6 * 60_000,
};

const QUESTION_KINDS = ['choices', 'form'];

export interface Scope {
  threadId: string | null;
  notebookId: string | null;
}

export interface SurfaceDeps {
  store: SurfaceStore;
  workspaceId: string;
  /** The autonomy tier in force for this thread or notebook. */
  tier(scope: Scope): Promise<AutonomyTier>;
  /** Does this thread keep its data on this computer (a private notebook)? */
  keepsLocal(scope: Scope): Promise<boolean>;
  /** Has the run read outside content (a page, a file, a tool's output)? */
  tainted(ref: { runId: string | null; threadId: string | null }): Promise<boolean>;
  /** Is an approval open in this thread? */
  openApproval(threadId: string): Promise<boolean>;
  /** Wake a run that is paused. */
  resume(runId: string): Promise<unknown>;
  approvalTtlMs?: number;
  /** The permission gate: a press on an action card is decided here, with the run's own taint. */
  gate?: { check(req: GateRequest): Promise<DecisionResult> };
  /** Who presses (the single local owner by default). */
  principal?: { userId: string; principal: string };
  /** Tests: how long a question waits in a tier, in place of QUESTION_WAIT_MS. */
  waitMs?: Partial<Record<AutonomyTier, number>>;
  now?: () => number;
  /** DI3b: the views a chart, table, timeline or figures spec may name, and the rules that need their data. */
  views?: ViewService;
}

/** The registry actions an action card may offer, and which of them are destructive. */
export const registryActions: NonNullable<SurfaceCheckContext['actions']> = (() => {
  const byId = new Map(ALL_ACTIONS.map((a) => [a.id, a]));
  return {
    has: (id) => byId.has(id),
    destructive: (id) => {
      const a = byId.get(id);
      return !!a && (a.group === 'destructive' || a.risk === 'delete');
    },
  };
})();

const REGISTRY = new Map(ALL_ACTIONS.map((a) => [a.id, a]));

/** What a press on an action card comes to at the gate. Nothing has run: the Cockpit runs `allow` itself and shows `ask`. */
export interface PressResult {
  outcome: DecisionResult['outcome'];
  /** The registry action the press will run (its arguments are the card's, nothing hidden). */
  action: string;
  label: string;
  risk: string;
  /** Why it asks or is refused, in the gate's own words. */
  reason?: string;
}

export type Admit =
  | { ok: true; mode: 'wait'; waitMs: number }
  | { ok: true; mode: 'show'; why?: string }
  | { ok: false; why: string };

export interface HoldContext {
  runId?: string | undefined;
  callId?: string | undefined;
  scope?: { threadId?: string | null; notebookId?: string | null } | undefined;
}

export class SurfaceService {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly now: () => number;

  constructor(readonly deps: SurfaceDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Give the service the permission gate (main.ts, once the gate exists). Until then a press is refused. */
  bindGate(gate: NonNullable<SurfaceDeps['gate']>): void {
    this.deps.gate = gate;
  }

  /** What the checker needs to know that the call cannot say. */
  async checkContext(scope: Scope, runId: string | null): Promise<SurfaceCheckContext> {
    const earlier = runId ? await this.deps.store.forRun(runId) : [];
    return {
      actions: registryActions,
      tainted: await this.deps.tainted({ runId, threadId: scope.threadId }).catch(() => true),
      earlier: earlier.map((s) => ({ kind: s.kind })),
      ...(this.deps.views && { views: this.deps.views.lookup }),
    };
  }

  /** DI3b: a data kind's rules that need the data (run once, no model), and the digest when asked for. */
  async vet(call: CheckedSurface, scope: Scope & { runId?: string | null }): Promise<Vetted> {
    return this.deps.views?.vet(call, scope) ?? { problems: [], saved: 0 };
  }

  async check(
    raw: unknown,
    scope: Scope,
    runId: string | null,
  ): Promise<SurfaceCheck & { read_as?: string[] }> {
    // DI3b: a chart, table, timeline or figures in the words models already use is read as ours first.
    const { call, notes } = normaliseViewCall(raw, this.deps.views?.lookup);
    const checked = checkSurface(call, await this.checkContext(scope, runId));
    return notes.length ? { ...checked, read_as: notes } : checked;
  }

  /** May this call pause the run, or should the surface just be shown with its default? */
  async admit(call: CheckedSurface, scope: Scope, runId: string | null): Promise<Admit> {
    const wants = QUESTION_KINDS.includes(call.kind) && (call.spec as { wait?: boolean }).wait === true;
    if (!wants) return { ok: true, mode: 'show' };
    const tier = await this.deps.tier(scope);
    if (tier === 'auto') {
      // AZ1: in Auto nothing waits for a click, so no question does, whatever it is about. A question of taste, a
      // lasting one or one that matters (the checker needs its `assumption`) used to wait up to six minutes; it
      // is now shown with its default, and the agent is told to take the safe road where it cannot be undone.
      const taste = call.kind === 'choices' && call.spec.options.some((o) => o.preview);
      const lasting = (call.spec as { irreversible?: boolean }).irreversible === true;
      const critical = (call.spec as { critical?: boolean }).critical === true;
      return {
        ok: true,
        mode: 'show',
        why:
          taste || lasting || critical
            ? 'NVX Ancile is set to Auto, so this was not waited for. Take the safest option, do nothing that cannot be undone, and say what you assumed.'
            : 'NVX Ancile is set to Auto, so this was not waited for. Carry on with the default and say what you assumed.',
      };
    }
    if (scope.threadId && (await this.deps.store.waiting(scope.threadId)).length > 0)
      return {
        ok: false,
        why: 'Another question is already waiting in this thread. Decide, and say what you assumed.',
      };
    const asked = runId ? (await this.deps.store.forRun(runId)).filter((s) => s.wait).length : 0;
    if (asked >= 3)
      return {
        ok: false,
        why: 'Three questions have already been asked in this answer. Decide, and say what you assumed.',
      };
    const cap = Math.min(
      this.deps.waitMs?.[tier] ?? QUESTION_WAIT_MS[tier],
      this.deps.approvalTtlMs ?? QUESTION_WAIT_MS.manual,
    );
    return { ok: true, mode: 'wait', waitMs: cap };
  }

  /** The tool's hold hook: store a waiting question and say so, or return null to run the tool as usual. */
  async hold(args: unknown, ctx: HoldContext): Promise<string | null> {
    if (!ctx.runId || !ctx.callId) return null;
    const had = await this.deps.store.forCall(ctx.runId, ctx.callId);
    if (had) {
      if (had.status !== 'waiting') return null;
      this.arm(had);
      return had.id;
    }
    const scope = { threadId: ctx.scope?.threadId ?? null, notebookId: ctx.scope?.notebookId ?? null };
    const checked = await this.check(args, scope, ctx.runId);
    if (!checked.ok) return null;
    const admitted = await this.admit(checked.call, scope, ctx.runId);
    if (!admitted.ok || admitted.mode !== 'wait') return null;
    const row = await this.store(checked.call, scope, ctx, new Date(this.now() + admitted.waitMs));
    this.arm(row);
    return row.id;
  }

  /** Keep a checked call. A `deadline` makes it a question the run waits on. */
  async store(
    call: CheckedSurface,
    scope: Scope,
    ctx: HoldContext,
    deadline: Date | null,
    source: SurfaceSource = 'model',
  ): Promise<Surface> {
    return this.deps.store.create({
      workspaceId: this.deps.workspaceId,
      threadId: scope.threadId,
      notebookId: scope.notebookId,
      runId: ctx.runId ?? null,
      callId: ctx.callId ?? null,
      kind: call.kind,
      spec: call.spec as unknown as Record<string, unknown>,
      source,
      private: await this.deps.keepsLocal(scope).catch(() => true),
      tainted: await this.deps
        .tainted({ runId: ctx.runId ?? null, threadId: scope.threadId })
        .catch(() => true),
      wait: deadline !== null,
      deadline,
    });
  }

  /** The surface as the Cockpit reads it: with whether an approval is open ahead of it. */
  async read(id: string): Promise<Surface | null> {
    const s = await this.deps.store.get(id, this.deps.workspaceId);
    if (!s) return null;
    const behind = s.status === 'waiting' && !!s.thread_id && (await this.deps.openApproval(s.thread_id));
    return { ...s, behind_gate: behind };
  }

  async answer(id: string, req: SurfaceAnswerRequest): Promise<Surface> {
    const s = await this.deps.store.get(id, this.deps.workspaceId);
    if (!s) throw surfaceNotFound();
    // A question the model only showed (no wait) is answered too: the run is over, so the answer goes back as the
    // person's next message (the Cockpit sends it) rather than waking a run. A form drawn
    // with no wait would otherwise have no button, and nothing could be done with it.
    const shown = s.status === 'shown' && (s.kind === 'choices' || s.kind === 'form');
    if (s.status !== 'waiting' && !shown) throw surfaceAlreadyAnswered();
    if (!shown && s.thread_id && (await this.deps.openApproval(s.thread_id))) throw surfaceBehindGate();
    let settled: Surface | null;
    if (req.dismissed) settled = await this.deps.store.settle(id, 'dismissed', null);
    else {
      const c = checkSurface({ kind: s.kind, spec: s.spec }, { byPerson: true });
      if (!c.ok) throw surfaceBadAnswer(['The stored question can no longer be read.']);
      const fit = checkAnswer(c.call, req.answer ?? {});
      if (!fit.ok) throw surfaceBadAnswer(fit.problems);
      settled = await this.deps.store.settle(id, 'answered', req.answer ?? {});
    }
    if (!settled) throw surfaceAlreadyAnswered();
    this.disarm(id);
    if (!shown && settled.run_id) await this.deps.resume(settled.run_id).catch(() => undefined);
    return settled;
  }

  /**
   * A press on an action card, decided at the permission gate on the registry action and its real arguments.
   * The request carries the card's own run id, so the gate reads that run's taint exactly as it would for the
   * run's own tool call: an action that sends asks even where it was allowed before, and a destructive one asks.
   * TODO(phase-5): an `ask` becomes an approval card with a preview; today the Cockpit shows the gate's reason.
   */
  async press(id: string, actionId: string): Promise<PressResult> {
    const s = await this.deps.store.get(id, this.deps.workspaceId);
    if (!s) throw surfaceNotFound();
    const spec = s.spec as { actions?: { id: string; label: string; action: string }[] };
    // An action card names its actions; a compose card (CMP1) names them on its buttons.
    const offered =
      s.kind === 'action' ? spec.actions : s.kind === 'compose' ? composeActions(s.spec) : undefined;
    const chosen = offered?.find((a) => a.id === actionId);
    const def = chosen ? REGISTRY.get(chosen.action) : undefined;
    if (!chosen || !def || !this.deps.gate) throw surfaceBadPress();
    const who = this.deps.principal ?? { userId: 'owner', principal: 'person:owner' };
    const d = await this.deps.gate.check({
      ...who,
      action: `surface.press.${def.risk}`,
      resource: `surface:thread/${s.thread_id ?? 'none'}/action/${def.id}`,
      toolTier: def.risk === 'read' ? 'auto' : 'gated',
      destructive: registryActions.destructive(def.id),
      scope: { threadId: s.thread_id, notebookId: s.notebook_id, workspaceId: this.deps.workspaceId },
      runId: s.run_id,
      traceId: `press_${s.id}`,
      tool: 'surface_press',
      args: { action: def.id, label: chosen.label, risk: def.risk },
    });
    const reason = 'reason' in d ? d.reason : undefined;
    return {
      outcome: d.outcome,
      action: def.id,
      label: chosen.label,
      risk: def.risk,
      ...(reason !== undefined && { reason }),
    };
  }

  /** The clock ran out: the default is used and the run goes on. */
  async expire(id: string): Promise<void> {
    this.disarm(id);
    const settled = await this.deps.store.settle(id, 'timed_out', null);
    if (settled?.run_id) await this.deps.resume(settled.run_id).catch(() => undefined);
  }

  /** Is this run paused on a question that is still open? */
  async isHeld(runId: string): Promise<boolean> {
    return (await this.deps.store.waiting()).some((s) => s.run_id === runId);
  }

  /** After a restart: put each waiting question's clock back, and settle any that ran out while Core was down. */
  async start(): Promise<void> {
    for (const s of await this.deps.store.waiting()) this.arm(s);
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private arm(s: Surface): void {
    if (this.timers.has(s.id) || !s.deadline) return;
    const delay = Math.max(0, Date.parse(s.deadline) - this.now());
    const t = setTimeout(() => void this.expire(s.id), Math.min(delay, 2 ** 31 - 1));
    t.unref?.();
    this.timers.set(s.id, t);
  }

  private disarm(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }
}

/**
 * Runs held on an open question. main.ts creates one early (the approvals' reconcile pass is built before the
 * routes), and the wiring binds it to the service later: until then nothing is held.
 */
export class HeldRuns {
  /**
   * An approval's own limit, in milliseconds: a question never waits longer (main.ts gives it). The gate rides
   * along because main.ts hands this one object to the wiring, which binds it to the service so a press is decided.
   */
  constructor(
    readonly approvalTtlMs?: number,
    readonly gate?: SurfaceDeps['gate'],
  ) {}

  private service: Pick<SurfaceService, 'isHeld'> | null = null;
  bind(s: Pick<SurfaceService, 'isHeld'>): void {
    this.service = s;
  }
  async has(runId: string): Promise<boolean> {
    return (await this.service?.isHeld(runId).catch(() => false)) ?? false;
  }
}
