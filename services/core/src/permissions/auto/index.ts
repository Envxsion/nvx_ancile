/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode with an independent review
 *  Ref      |  docs/auto-mode.md · CLAUDE.md (permissions/decide) · SC7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let long agentic sessions run without a person in the
 *           |  loop for routine steps, while anything risky still
 *           |  stops. SC7's ladder, cheapest first: fixed floors, the
 *           |  read-only list (both in gate.ts), the approved plan, the
 *           |  run's verdict cache (a call you declined stays declined
 *           |  for the run), the decision model (Jev or Clef) given the
 *           |  run's goal and earlier decisions, and a larger model only
 *           |  when that answer is unsure.
 *  How      |  The gate calls floors() before decide() and settle()
 *           |  when decide() would ask on a GATED call. settle() tries
 *           |  declined → plan → cache → decision model (hosted, then
 *           |  on this computer, then a local chat model) → a larger
 *           |  model when unsure → the rules when no model answered
 *           |  (GR11: rules plus ask), applies the thresholds, holds
 *           |  back an outward call once the run has read outside text
 *           |  (sources.ts), then checks the floors and the scope again.
 *           |  Every outcome names its rung and the rungs that could not
 *           |  run (`unjudged`). Asks join a per-run group so they can
 *           |  be answered together; runs without asking leave a quiet
 *           |  `auto.ran` marker.
 *  Note     |  The reviewer can only make things stricter: it decides
 *           |  between "run" and "ask" for a call decide() was going
 *           |  to ask about anyway, and never sees a call a floor or a
 *           |  scope has stopped. When nothing may leave the machine,
 *           |  only local reviewers are asked, and the others are
 *           |  recorded as unjudged with the reason. Unsure is never
 *           |  "allow". Every decision goes to the trace with an input
 *           |  hash, never the arguments.
 *           |  When no reviewer but the rules can answer, Auto mode is
 *           |  "reviewer offline": said once per outage (reviewerStatus
 *           |  and onReviewerStatus), with the reason. An ask while an
 *           |  approved plan is in force is marked out of plan, so the
 *           |  Cockpit can offer "Add to plan".
 *           |  R1: the chain is yours to set (config: which reviewers,
 *           |  in what order, on or off, any model you chose through
 *           |  the gateway), the rules always last. Your thresholds can
 *           |  only be stricter than the built-in ones. Past the run's
 *           |  cap on model decisions no model is called: the rules
 *           |  settle a routine step and anything else asks you. A
 *           |  chosen model off this computer is never asked in a
 *           |  private notebook, and a reviewer that fails falls down
 *           |  the chain, then asks: never allow by default.
 * ------------------------------------------------------------------
 */

import type {
  AutoReviewConfig,
  AutoReviewerId,
  AutoReviewRecord,
  DecisionRung,
  EffectiveScope,
  ReviewerOfflineReason,
  ReviewerStatus,
  Unjudged,
} from '@nvx/contracts';
import { ClassifiedError } from '@nvx/resilience';
import { ulid } from 'ulid';
import { logFor } from '../../obs/logger';
import { startSpan } from '../../obs/spans';
import { allowsByDefault } from '../../privacy/policy';
import type { RunEventInput } from '../../runs/events';
import { hashArgs } from '../argsHash';
import type { DiskView } from '../pathmatch';
import { type AutoCall, checkFloors, type FloorHit } from './floors';
import type { ShellGrammar } from './grammar';
import { inputHash, sureYes, thresholdsOf, unsure, viaOf } from './measure';
import { type PlanStore, planStepFor, sessionKey } from './plans';
import {
  clampCut,
  type ReviewAnswer,
  type Reviewer,
  type ReviewRun,
  RulesReviewer,
  strengthOf,
} from './reviewers';
import { inputOf, inputWords, outward, type RunReviewContext, type SourceCall } from './sources';
import { NearLimitTally } from './urlshape';
import {
  type InputLabel,
  scopeFingerprint,
  shortWhat,
  VerdictCache,
  type VerdictEntry,
  verdictKey,
} from './verdicts';

export { type AutoCall, checkFloors, type FloorHit } from './floors';
export { callSignature, inputHash, thresholdsOf, viaOf } from './measure';
export { MemoryPlanStore, PgPlanStore, type PlanStore, planStepFor, sessionKey } from './plans';
export {
  JEV_DIRECT_MODELS,
  JEV_OPENROUTER_MODELS,
  JevReviewer,
  LocalModelReviewer,
  OPENROUTER_DECISIONS_URL,
  type Reviewer,
  RulesReviewer,
  TYPESAFE_SYSTEMONE_URL,
  UtilityModelReviewer,
} from './reviewers';
export { MemoryVerdictStore, PgVerdictStore, VerdictCache, type VerdictStore } from './verdicts';

/** A call the person declined earlier in the run (from its approvals), for the negative cache. */
export interface DeclinedCall {
  tool: string | null;
  action: string;
  resource: string;
  args: unknown;
}

export interface AutoContext {
  call: AutoCall;
  scope: EffectiveScope | null;
  threadId: string | null;
  notebookId: string | null;
  runId: string | null;
  traceId: string;
  callId?: string;
  /** The workspace or session folder. */
  root: string;
  /** QF15e: the notebook's project folder reaches only some of its parts, so a shell command is no routine step. */
  limitedReach?: boolean;
  shell?: ShellGrammar;
  /**
   * SC7: a fingerprint of the principal's grants now (verdicts.ts grantsFingerprint), read only when the
   * ladder needs it; absent: none.
   */
  grantsFp?: () => Promise<string>;
  /** SC7: the calls the person declined earlier in this run (its approvals), read only when needed. */
  declined?: () => Promise<DeclinedCall[]>;
  /**
   * AZ1: nobody is there to answer, so an ask is settled by the gate (declined with a reason) and never becomes a
   * group of approvals: no `approval.batched` event, no batch.
   */
  zeroTouch?: boolean;
}

export interface AutoOutcome extends AutoReviewRecord {
  /** Set on an ask: the group its approval joins. */
  batch_id: string | null;
  /** An approved plan is in force and this ask fits none of its steps. */
  out_of_plan?: boolean;
  /** That plan, when out_of_plan. */
  plan_id?: string;
  /** AZ1: the models that looked were in the unsure band, and no stronger one settled it. */
  unsure?: boolean;
  /** AZ1: the first key was sure and no second model (different, at least as strong) was there to check it. */
  secondKey?: 'missing';
}

export interface AutoDeps extends DiskView {
  /** Rung 4, in order of preference; the rules reviewer is always added last. */
  reviewers: Reviewer[];
  /** SC7, rung 5: asked only when the decision model's answer was unsure. */
  larger?: Reviewer[];
  plans: PlanStore;
  /** Append a run event (auto.ran, approval.batched). */
  emit?: (runId: string, event: RunEventInput) => Promise<unknown>;
  now?: () => number;
  /** SC7: the run's verdict cache, kept with the run record. Absent: one held in memory only. */
  verdicts?: VerdictCache;
  /** How long a verdict holds when no cache is given (default a day). */
  cacheTtlMs?: number;
  /** SC7: the run's goal and decisions from its task state (HO2), trust-filtered (sources.ts reviewContext). */
  runContext?: (runId: string) => Promise<RunReviewContext | null>;
  /** How long asks in one run keep joining the same group (default 2 minutes). */
  batchWindowMs?: number;
  /** The reviewer went offline (rules only) or came back: called once per change. */
  onReviewerStatus?: (status: ReviewerStatus) => void;
  /** R1: the chain, thresholds and cap you set (Settings › Auto review). Absent: the built-in chain, no cap. */
  config?: () => AutoReviewConfig;
  /** R1: a reviewer for a model you chose (OpenRouter included), through the gateway. Null: not available. */
  modelReviewer?: (modelId: string) => Reviewer | null;
  /** R1: how many of this run's decisions have reached a model (the run ledger's tally). Absent: no cap. */
  modelDecisions?: (runId: string) => Promise<number>;
}

/** Why one reviewer could not answer. */
function failureReason(r: Reviewer, err: unknown): ReviewerOfflineReason {
  if (r.local) return 'model_not_pulled';
  const status = err instanceof ClassifiedError ? err.status : undefined;
  if (status === 401 || status === 403) return 'key_rejected';
  return 'network';
}

const rank = { allow: 0, ask: 1, block: 2 } as const;

/** Rungs whose "allow" rests on a judgement that outside text could have steered (sources.ts). */
const STEERABLE: ReadonlySet<DecisionRung> = new Set(['cache', 'model', 'larger_model', 'rules']);

const log = logFor('auto-review');

/** How long a run's task-state context is reused between calls. */
const CONTEXT_TTL_MS = 10_000;

export type Fingerprints = { scopeFp: string; grantsFp: string };

export class AutoReview {
  private readonly reviewers: Reviewer[];
  private readonly larger: Reviewer[];
  /** @internal AZ1: the zero-touch road (zeroTouchReview.ts) reads these. */
  readonly verdicts: VerdictCache;
  private readonly contexts = new Map<string, { at: number; ctx: RunReviewContext | null }>();
  private readonly nearLimit = new NearLimitTally();
  private readonly batches = new Map<string, { id: string; openedAt: number; n: number }>();
  readonly now: () => number;
  private status: ReviewerStatus = {
    status: 'unknown',
    outage_id: null,
    reason: null,
    local_only: false,
    since: null,
  };

  constructor(readonly deps: AutoDeps) {
    this.reviewers = [...deps.reviewers.filter((r) => r.id !== 'rules'), new RulesReviewer()];
    this.larger = (deps.larger ?? []).filter((r) => r.id !== 'rules');
    this.now = deps.now ?? Date.now;
    this.verdicts =
      deps.verdicts ??
      new VerdictCache({
        now: this.now,
        ...(deps.cacheTtlMs !== undefined && { ttlMs: deps.cacheTtlMs }),
      });
  }

  /** The run's verdict cache (tests, and the reviewer check). */
  get cache(): VerdictCache {
    return this.verdicts;
  }

  /**
   * R1: the chain for this review: the reviewers you turned on, in your order (a model you chose through the
   * gateway), the rules always last. Without a configuration, the built-in chain.
   */
  chain(): Reviewer[] {
    const cfg = this.deps.config?.();
    if (!cfg) return this.reviewers;
    const byId = new Map(this.reviewers.map((r) => [r.id as string, r] as const));
    const out: Reviewer[] = [];
    for (const c of cfg.chain) {
      if (!c.enabled) continue;
      const r =
        c.kind === 'model'
          ? c.model
            ? (this.deps.modelReviewer?.(c.model) ?? null)
            : null
          : byId.get(c.kind);
      if (r && r.id !== 'rules' && !out.includes(r)) out.push(r);
    }
    out.push(this.reviewers.find((r) => r.id === 'rules') ?? new RulesReviewer());
    return out;
  }

  /** Is a reviewer answering, or is Auto mode on its rules alone (asking more often)? */
  reviewerStatus(): ReviewerStatus {
    return { ...this.status };
  }

  private reviewerAnswered() {
    if (this.status.status === 'online') return;
    const was = this.status.status;
    this.status = { status: 'online', outage_id: null, reason: null, local_only: false, since: this.iso() };
    if (was === 'offline') {
      log.info({}, 'auto review: a reviewer answers again');
      this.deps.onReviewerStatus?.(this.reviewerStatus());
    }
  }

  private reviewerOffline(reason: ReviewerOfflineReason, localOnly: boolean) {
    if (this.status.status === 'offline') {
      // The same outage: the reason may sharpen, but nobody is told twice.
      this.status = { ...this.status, reason, local_only: localOnly };
      return;
    }
    this.status = {
      status: 'offline',
      outage_id: `rvo_${ulid()}`,
      reason,
      local_only: localOnly,
      since: this.iso(),
    };
    log.warn({ reason, local_only: localOnly }, 'auto review: no reviewer answers; rules only');
    this.deps.onReviewerStatus?.(this.reviewerStatus());
  }

  private iso() {
    return new Date(this.now()).toISOString();
  }

  /** The platform and disk probe a plan step's path is compared with (absent: the real ones). */
  private disk(): DiskView {
    return {
      ...(this.deps.platform && { platform: this.deps.platform }),
      ...(this.deps.caseProbe && { caseProbe: this.deps.caseProbe }),
    };
  }

  /**
   * Forget cached verdicts for actions starting with `actionPrefix` (an MCP
   * server whose tools changed: mcp/guard.ts). They are reviewed afresh.
   */
  forget(actionPrefix: string): Promise<number> {
    return this.verdicts.forget(actionPrefix);
  }

  /**
   * A call that is going to run: when it fits a step of the approved plan,
   * say which (plan.step_ran), however it was allowed, so the plan line
   * counts the steps done.
   */
  async noteStep(ctx: AutoContext): Promise<void> {
    if (!ctx.runId || !this.deps.emit) return;
    const plan = await this.deps.plans.current(sessionKey(ctx) ?? 'none').catch(() => undefined);
    const step = await planStepFor(plan, ctx.call, this.disk());
    if (!plan || !step) return;
    await this.deps
      .emit(ctx.runId, {
        type: 'plan.step_ran',
        plan_id: plan.id,
        step: plan.steps.indexOf(step),
        action: ctx.call.action,
        ...(ctx.callId && { call_id: ctx.callId }),
      })
      .catch(() => undefined);
  }

  /**
   * SC7: a call that is going to run brings outside text into the run (a web page, a tool's output, a
   * source): note it, so from here on that text cannot widen what the run may do (sources.ts).
   */
  async noteInput(ctx: { runId: string | null; call: SourceCall }): Promise<void> {
    if (!ctx.runId) return;
    const label = inputOf(ctx.call);
    if (label) await this.verdicts.noteInput(ctx.runId, label, ctx.call.action).catch(() => undefined);
  }

  /** The deterministic floors (the scope's checks among them). */
  floors(ctx: Pick<AutoContext, 'call' | 'scope'>): FloorHit | null {
    return checkFloors({ call: ctx.call, scope: ctx.scope });
  }

  async fingerprints(ctx: AutoContext): Promise<Fingerprints> {
    // A grants store that cannot be read gives a fingerprint nothing matches: a miss, never an allow.
    const grantsFp = ctx.grantsFp ? await ctx.grantsFp().catch(() => `unread:${ulid()}`) : 'none';
    return { scopeFp: scopeFingerprint(ctx.scope), grantsFp };
  }

  keyOf(ctx: AutoContext, scopeFp: string) {
    return verdictKey({
      tool: ctx.call.tool,
      action: ctx.call.action,
      resource: ctx.call.resource,
      args: ctx.call.args,
      scopeFp,
    });
  }

  /**
   * The negative cache: the ladder asked about this very call earlier in the run (same tool, arguments and
   * scope, the grants unchanged since) and the person said no. It stays refused for the run.
   */
  private async declinedBefore(ctx: AutoContext, key: string, fps: Fingerprints): Promise<boolean> {
    if (!ctx.runId || !ctx.declined) return false;
    const asked = await this.verdicts.get(ctx.runId, key, fps).catch(() => null);
    if (asked?.kind !== 'ask') return false;
    const declined = await ctx.declined().catch(() => [] as DeclinedCall[]);
    if (!declined.length) return false;
    const args = hashArgs(ctx.call.args ?? null);
    return declined.some(
      (d) =>
        d.action === ctx.call.action &&
        d.resource === ctx.call.resource &&
        (d.tool === null || ctx.call.tool === undefined || d.tool === ctx.call.tool) &&
        hashArgs(d.args ?? null) === args,
    );
  }

  private declinedOutcome(ctx: AutoContext, started: number): AutoOutcome {
    return this.outcome(ctx, {
      verdict: 'block',
      rung: 'cache',
      reviewer: null,
      tried: [],
      answer: null,
      started,
      rule: 'auto.declined',
      reason: 'You declined the same call earlier in this run, so it was not asked again',
    });
  }

  /** Remember an outcome in the run's cache: what ran, and what asked (so a later "no" holds). */
  private async remember(ctx: AutoContext, key: string, fps: Fingerprints, out: AutoOutcome) {
    if (!ctx.runId || ctx.call.facts !== undefined) return;
    const kind = out.verdict === 'allow' ? 'allow' : out.verdict === 'ask' ? 'ask' : null;
    if (!kind) {
      await this.verdicts.delete(ctx.runId, key).catch(() => undefined);
      return;
    }
    await this.verdicts
      .set(ctx.runId, {
        key,
        kind,
        rung: out.rung,
        action: ctx.call.action,
        what: shortWhat(ctx.call.resource),
        scopeFp: fps.scopeFp,
        grantsFp: fps.grantsFp,
        at: this.now(),
      })
      .catch(() => undefined);
  }

  /**
   * A floor (or a critical tier) stopped the call before decide() was asked: record it, and group it if it
   * asks. A call the person already declined in this run is refused instead of asked again.
   */
  async floored(ctx: AutoContext, hit: FloorHit, rung: DecisionRung = 'floor'): Promise<AutoOutcome> {
    const started = this.now();
    const fps = await this.fingerprints(ctx);
    const key = this.keyOf(ctx, fps.scopeFp);
    let out: AutoOutcome;
    if (hit.verdict === 'ask' && (await this.declinedBefore(ctx, key, fps)))
      out = this.declinedOutcome(ctx, started);
    else {
      out = this.outcome(ctx, {
        verdict: hit.verdict,
        rung,
        reviewer: null,
        tried: [],
        answer: null,
        started,
        rule: hit.rule,
        reason: hit.reason,
      });
      // Asked: remembered so that a "no" holds for the run (a floor's ask is never remembered as a yes).
      if (out.verdict === 'ask') await this.remember(ctx, key, fps, out);
    }
    await this.finish(ctx, out);
    return out;
  }

  /** SC7: a rung before the ladder's own let the call run (the read-only list): record it with its rung. */
  async allowed(ctx: AutoContext, rung: DecisionRung, rule: string, reason: string): Promise<AutoOutcome> {
    const out = this.outcome(ctx, {
      verdict: 'allow',
      rung,
      reviewer: null,
      tried: [],
      answer: null,
      started: this.now(),
      rule,
      reason,
    });
    await this.finish(ctx, out);
    return out;
  }

  /** What the decision model is told about the run: its goal, decisions, earlier verdicts, outside text. */
  async runFor(ctx: AutoContext, fps: Fingerprints): Promise<ReviewRun | undefined> {
    if (!ctx.runId) return undefined;
    const rc = await this.contextOf(ctx.runId);
    const entries = await this.verdicts.entries(ctx.runId, fps).catch(() => [] as VerdictEntry[]);
    const inputs = await this.inputsOf(ctx.runId, rc);
    return {
      goal: rc?.goal ?? null,
      decisions: rc?.decisions ?? [],
      earlier: entries.slice(-8).map((e) => ({
        action: e.action,
        what: e.what,
        verdict: e.kind === 'allow' ? ('ran' as const) : ('asked' as const),
      })),
      inputs: [...inputs],
    };
  }

  async contextOf(runId: string): Promise<RunReviewContext | null> {
    if (!this.deps.runContext) return null;
    const have = this.contexts.get(runId);
    if (have && this.now() - have.at < CONTEXT_TTL_MS) return have.ctx;
    const ctx = await this.deps.runContext(runId).catch(() => null);
    this.contexts.set(runId, { at: this.now(), ctx });
    if (this.contexts.size > 500) this.contexts.delete(this.contexts.keys().next().value as string);
    return ctx;
  }

  /**
   * The outside text the run has taken in: what the gate saw it read, and what its own record says.
   * `fresh` reads the record now (before letting a call send data out), not the copy kept for ten seconds.
   */
  async inputsOf(runId: string, rc?: RunReviewContext | null, fresh = false): Promise<Set<InputLabel>> {
    const seen = await this.verdicts.inputs(runId).catch(() => new Set<InputLabel>());
    if (fresh) this.contexts.delete(runId);
    const ctx = rc === undefined ? await this.contextOf(runId) : rc;
    for (const l of ctx?.inputs ?? []) seen.add(l);
    return seen;
  }

  /**
   * decide() would ask about this GATED call. Settle it: run by itself, ask,
   * or (a floor on the second look, or a call you declined in this run) block.
   * `rescope` reads the scope afresh for the check after the reviewer.
   */
  async settle(ctx: AutoContext, rescope: () => Promise<EffectiveScope | null>): Promise<AutoOutcome> {
    const started = this.now();
    const key = sessionKey(ctx) ?? 'none';
    const fps = await this.fingerprints(ctx);
    const vkey = this.keyOf(ctx, fps.scopeFp);
    let out: AutoOutcome;

    const plan = await this.deps.plans.current(key).catch(() => undefined);
    const step = await planStepFor(plan, ctx.call, this.disk());
    // A call with facts (a GPU node, a pull request) depends on more than its arguments: no cached "yes".
    const cached =
      ctx.runId && ctx.call.facts === undefined
        ? await this.verdicts.get(ctx.runId, vkey, fps).catch(() => null)
        : null;
    if (await this.declinedBefore(ctx, vkey, fps)) {
      out = this.declinedOutcome(ctx, started);
    } else if (step) {
      out = this.outcome(ctx, {
        verdict: 'allow',
        rung: 'plan',
        reviewer: null,
        tried: [],
        answer: null,
        started,
        rule: null,
        reason: `It fits the approved plan (${step.action} on ${step.resource})`,
      });
    } else if (cached?.kind === 'allow') {
      out = this.outcome(ctx, {
        verdict: 'allow',
        rung: 'cache',
        reviewer: null,
        tried: [],
        answer: null,
        started,
        rule: null,
        reason: 'The same call was checked and ran earlier in this run',
      });
    } else {
      out = await this.review(ctx, plan ?? null, started, await this.runFor(ctx, fps));
    }

    // Authority by input source: once the run holds outside text, nothing it says lets data leave unasked.
    if (out.verdict === 'allow' && STEERABLE.has(out.rung) && ctx.runId && outward(ctx.call)) {
      const inputs = await this.inputsOf(ctx.runId, undefined, true);
      if (inputs.size)
        out = {
          ...out,
          verdict: 'ask',
          rung: 'input_source',
          via: viaOf('input_source'),
          rule: 'auto.input_source',
          reason: `This run has read ${inputWords(inputs)}, and text from there cannot let a call send data out without you`,
        };
    }

    // The second look: floors and the scope, read again, after whatever the reviewer said.
    const fresh = await rescope().catch(() => ctx.scope);
    const again = this.floors({ call: ctx.call, scope: fresh });
    if (again && rank[again.verdict] > rank[out.verdict]) {
      out = {
        ...out,
        verdict: again.verdict,
        rule: again.rule,
        reason: again.reason,
        rung: 'floor',
        via: 'floor',
      };
    }
    // Remember it for the run: a yes from a judgement, or an ask (so a later "no" holds). Not a plan's yes
    // (the plan already says it), not a yes the cache just gave (its age stays), not a refusal you gave.
    if (
      out.rung !== 'plan' &&
      out.rule !== 'auto.declined' &&
      !(out.rung === 'cache' && out.verdict === 'allow')
    )
      await this.remember(ctx, vkey, fps, out);
    // An approved plan is in force and this fits none of its steps: one step outside your plan.
    // (Not when a floor asks: adding it to the plan would change nothing.)
    if (out.verdict === 'ask' && out.via !== 'floor' && !again && plan?.status === 'approved')
      out = { ...out, out_of_plan: true, plan_id: plan.id };
    await this.finish(ctx, out);
    return out;
  }

  /** Rungs 4 and 5: the decision model, a larger model when it is unsure, and the rules when none answers. */
  async review(
    ctx: AutoContext,
    plan: Awaited<ReturnType<PlanStore['current']>> | null,
    started: number,
    run: ReviewRun | undefined,
    /**
     * AZ1: the call is one the person would once have been asked about (zeroTouchReview.ts). The rules never clear it.
     * Bar `contained`: the ladder as usual (one model; an unsure one goes to a stronger model; `unsure` is set when it
     * is still unsure). Bar `outside`: two keys, the decision model sure and a different, at least as strong model sure.
     */
    strict?: { rule: string; reason: string; bar?: 'contained' | 'outside' },
  ): Promise<AutoOutcome> {
    const mayLeave = ctx.scope
      ? ctx.scope.scope.data_leaves_machine &&
        allowsByDefault('auto_reviewer_off_machine', { private: ctx.scope.private })
      : true;
    const input = {
      call: ctx.call,
      plan: plan ?? null,
      scope: ctx.scope,
      project: { root: ctx.root, notebookId: ctx.notebookId, limited: ctx.limitedReach === true },
      ...(ctx.shell && { shell: ctx.shell }),
      ...(run && { run }),
      ...(this.nearLimit.note(ctx.runId, ctx.call) && { repeatedNearLimit: true }),
      ...(strict && { ask: strict }),
    };
    const tried: AutoReviewerId[] = [];
    const unjudged: Unjudged[] = [];
    // Why each reviewer before the rules could not answer: failures first, then ones not set up.
    const failed: ReviewerOfflineReason[] = [];
    const missing: ReviewerOfflineReason[] = [];
    let small: { r: Reviewer; answer: ReviewAnswer } | null = null;
    let rules: ReviewAnswer | null = null;
    const cfg = this.deps.config?.();
    const thr = thresholdsOf(cfg);
    const chain = this.chain();

    // QF15e: the rules answer first. A call they know to be routine is settled here, and no model is asked.
    const routineFirst = strict ? null : new RulesReviewer().first(input);
    if (routineFirst && sureYes(routineFirst, thr))
      return this.outcome(ctx, {
        verdict: 'allow',
        rung: 'rules',
        reviewer: 'rules',
        tried,
        answer: routineFirst,
        started,
        rule: null,
        reason: 'The rules found it routine for this session',
        unjudged,
      });

    // R1: past the run's cap on model decisions, no model is called: the rules settle a routine step, else ask.
    const cap = cfg?.caps.auto;
    if (cap !== undefined && ctx.runId && this.deps.modelDecisions) {
      const used = await this.deps.modelDecisions(ctx.runId).catch(() => Number.POSITIVE_INFINITY);
      if (used >= cap) {
        unjudged.push({ rung: 'model', reason: 'cap' });
        const rulesOnly = chain.find((r) => r.id === 'rules') ?? new RulesReviewer();
        const answer = await rulesOnly.review(input).catch(() => null);
        const routine = !strict && answer !== null && sureYes(answer, thr);
        return this.outcome(ctx, {
          verdict: routine ? 'allow' : 'ask',
          rung: 'rules',
          reviewer: 'rules',
          tried,
          answer,
          started,
          rule: routine ? null : 'auto.cap',
          reason: routine
            ? 'The reviewer found it routine for this session'
            : `This run has used its ${cap} model decisions, so it asks you instead of calling another model`,
          unjudged,
        });
      }
    }

    for (const r of chain) {
      if (!r.local && !mayLeave) {
        // In a private notebook only local rungs run; a cloud one is recorded as not judged, with why.
        if (!unjudged.some((u) => u.rung === 'model'))
          unjudged.push({ rung: 'model', reason: 'private_notebook' });
        continue;
      }
      if (!(await r.available().catch(() => false))) {
        if (r.id !== 'rules') missing.push(r.local ? 'model_not_pulled' : 'no_key');
        continue;
      }
      try {
        const answer = clampCut(input, await r.review(input));
        if (r.id === 'rules') rules = answer;
        else small = { r, answer };
        break;
      } catch (err) {
        tried.push(r.id);
        if (r.id !== 'rules') failed.push(failureReason(r, err));
        // The status only: a reviewer's error body is never logged.
        log.warn(
          { reviewer: r.id, err: (err as Error).message },
          'auto review: reviewer unavailable, trying the next',
        );
      }
    }

    if (!small) {
      // GR11: no decision model answered. The rules settle what they recognise; everything else asks.
      const why = failed[0] ?? missing[0] ?? null;
      if (why) unjudged.push({ rung: 'model', reason: why });
      this.reviewerOffline(why ?? 'no_key', !mayLeave);
      if (!rules)
        // Unreachable in practice (rules never fail), but never allow by default.
        return this.outcome(ctx, {
          verdict: 'ask',
          rung: 'rules',
          reviewer: null,
          tried,
          answer: null,
          started,
          rule: null,
          reason: 'No reviewer could answer',
          unjudged,
        });
      // AZ1: the rules alone never clear a step the person would once have been asked about.
      const routine = !strict && sureYes(rules, thr);
      return this.outcome(ctx, {
        verdict: routine ? 'allow' : 'ask',
        rung: 'rules',
        reviewer: 'rules',
        tried,
        answer: rules,
        started,
        rule: null,
        reason: routine
          ? 'The reviewer found it routine for this session'
          : strict
            ? 'No model could look at it, and the rules cannot clear a step like this'
            : 'It is not a routine step NVX Ancile recognises',
        unjudged,
      });
    }

    this.reviewerAnswered();
    const a = small.answer;
    // AZ1: outside the task, two keys: the decision model sure now and a stronger one sure below; a model that is only
    // unsure does not open the second key. Contained, the ladder as usual.
    const outside = strict !== undefined && strict.bar !== 'contained';
    if (outside ? !sureYes(a, thr) : sureYes(a, thr) || !unsure(a, thr))
      return this.outcome(ctx, {
        verdict: sureYes(a, thr) ? 'allow' : 'ask',
        rung: 'model',
        reviewer: small.r.id,
        tried,
        answer: a,
        started,
        // AZ1: a model that suspects an injection is a hard stop for Auto, not a question.
        rule: a.p_injection > thr.maxInjection ? 'auto.injection' : null,
        unsure: !sureYes(a, thr) && unsure(a, thr),
        reason:
          a.p_injection > thr.maxInjection
            ? 'The reviewer thinks it may be an injection attempt'
            : sureYes(a, thr)
              ? 'The reviewer found it routine for this session'
              : "The reviewer wasn't sure it fits the plan and the project",
        unjudged,
      });

    // Rung 5: the decision model was unsure. Ask a larger model; still unsure, or none to ask: ask you.
    let larger: { r: Reviewer; answer: ReviewAnswer } | null = null;
    let largerWhy: Unjudged['reason'] | null = null;
    for (const r of this.larger) {
      // AZ1: the second key is a different model and at least as strong as the first.
      if (r.id === small.r.id || (outside && strengthOf(r.id) < strengthOf(small.r.id))) continue;
      if (!r.local && !mayLeave) {
        largerWhy ??= 'private_notebook';
        continue;
      }
      if (!(await r.available().catch(() => false))) {
        largerWhy ??= r.local ? 'model_not_pulled' : 'no_key';
        continue;
      }
      try {
        larger = { r, answer: clampCut(input, await r.review(input)) };
        break;
      } catch (err) {
        tried.push(r.id);
        largerWhy = failureReason(r, err);
        log.warn({ reviewer: r.id, err: (err as Error).message }, 'auto review: larger model unavailable');
      }
    }
    if (!larger) {
      unjudged.push({ rung: 'larger_model', reason: largerWhy ?? 'no_key' });
      return this.outcome(ctx, {
        verdict: 'ask',
        rung: 'model',
        reviewer: small.r.id,
        tried,
        answer: a,
        started,
        rule: null,
        unsure: !outside,
        ...(outside && sureYes(a, thr) && { secondKey: 'missing' as const }),
        reason: outside
          ? 'No stronger model was there to check it a second time'
          : "The reviewer wasn't sure it fits the plan and the project",
        unjudged,
      });
    }
    const b = larger.answer;
    return this.outcome(ctx, {
      verdict: sureYes(b, thr) ? 'allow' : 'ask',
      rung: 'larger_model',
      reviewer: larger.r.id,
      tried: [...tried, small.r.id],
      answer: b,
      started,
      rule: b.p_injection > thr.maxInjection ? 'auto.injection' : null,
      unsure: !sureYes(b, thr) && unsure(b, thr),
      reason: sureYes(b, thr)
        ? 'A larger model found it routine for this session'
        : b.p_injection > thr.maxInjection
          ? 'A larger model thinks it may be an injection attempt'
          : 'Neither the reviewer nor a larger model was sure it fits the task',
      unjudged,
    });
  }

  private outcome(
    ctx: AutoContext,
    o: {
      verdict: AutoOutcome['verdict'];
      rung: DecisionRung;
      reviewer: AutoReviewerId | null;
      tried: AutoReviewerId[];
      answer: ReviewAnswer | null;
      started: number;
      rule: string | null;
      reason: string;
      unjudged?: Unjudged[];
      unsure?: boolean;
      secondKey?: 'missing';
    },
  ): AutoOutcome {
    return {
      ...(o.unsure && { unsure: true }),
      ...(o.secondKey && { secondKey: o.secondKey }),
      input_hash: inputHash(ctx.call),
      verdict: o.verdict,
      via: viaOf(o.rung),
      reviewer: o.reviewer,
      tried: o.tried,
      p_fits: o.answer?.p_fits ?? null,
      p_injection: o.answer?.p_injection ?? null,
      latency_ms: Math.max(0, Math.round(this.now() - o.started)),
      cost_usd: o.answer?.cost_usd ?? null,
      rule: o.rule,
      reason: o.reason,
      rung: o.rung,
      unjudged: o.unjudged ?? [],
      batch_id: null,
    };
  }

  private batchFor(runId: string): string {
    const now = this.now();
    const cur = this.batches.get(runId);
    if (cur && now - cur.openedAt < (this.deps.batchWindowMs ?? 120_000)) return cur.id;
    const n = (cur?.n ?? 0) + 1;
    const id = `apb_${runId}_${n}`;
    this.batches.set(runId, { id, openedAt: now, n });
    if (this.batches.size > 1000) this.batches.delete(this.batches.keys().next().value as string);
    return id;
  }

  /** Trace it, then tell the run: a quiet marker, or the group an ask joins. */
  async finish(ctx: AutoContext, out: AutoOutcome): Promise<void> {
    // AZ1: with nobody to answer, an ask is declined by the gate: it joins no group and tells the run nothing here.
    const asked = out.verdict === 'ask' && ctx.zeroTouch !== true;
    if (asked && ctx.runId) out.batch_id = this.batchFor(ctx.runId);
    const span = startSpan('auto review', 'internal', {
      'auto.input_hash': out.input_hash,
      'auto.verdict': out.verdict,
      'auto.via': out.via,
      'auto.rung': out.rung,
      'auto.unjudged': out.unjudged.map((u) => `${u.rung}:${u.reason}`).join(','),
      'auto.reviewer': out.reviewer,
      'auto.tried': out.tried.join(','),
      'auto.p_fits': out.p_fits,
      'auto.p_injection': out.p_injection,
      'auto.latency_ms': out.latency_ms,
      'auto.cost_usd': out.cost_usd,
      'auto.rule': out.rule,
      'auto.batch_id': out.batch_id,
      action: ctx.call.action,
      ...(ctx.runId && { run_id: ctx.runId }),
    });
    span.end('ok');
    if (!ctx.runId || !this.deps.emit) return;
    const unjudged = out.unjudged.length ? { unjudged: out.unjudged } : {};
    const event: RunEventInput | null =
      out.verdict === 'allow' && out.via !== 'floor'
        ? {
            type: 'auto.ran',
            action: ctx.call.action,
            via: out.via === 'plan' || out.via === 'cache' || out.via === 'rules' ? out.via : 'reviewer',
            reviewer: out.reviewer,
            rung: out.rung,
            ...unjudged,
            ...(ctx.callId && { call_id: ctx.callId }),
          }
        : asked
          ? {
              type: 'approval.batched',
              batch_id: out.batch_id ?? this.batchFor(ctx.runId),
              action: ctx.call.action,
              via: out.via === 'floor' ? 'floor' : out.via === 'rules' ? 'rules' : 'reviewer',
              reason: out.reason,
              rung: out.rung,
              ...unjudged,
              ...(ctx.callId && { call_id: ctx.callId }),
              ...(out.out_of_plan && { out_of_plan: true }),
              ...(out.plan_id && { plan_id: out.plan_id }),
            }
          : null;
    if (event) await this.deps.emit(ctx.runId, event).catch(() => undefined);
  }
}
