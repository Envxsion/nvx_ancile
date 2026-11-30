/**
 * ------------------------------------------------------------------
 *  Title    |  The permission gate
 *  Ref      |  DESIGN.md §5.3, CLAUDE.md ("every tool call goes
 *           |  through permissions/decide, on the real arguments,
 *           |  at execution time") · docs/scopes.md · docs/auto-mode.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one function every tool call passes before it runs.
 *           |  It checks the scope, asks decide() on the call's real
 *           |  resource, lets Auto mode settle what decide() would ask
 *           |  about, writes the outcome to the decision log, and
 *           |  counts grant use.
 *  How      |  Core's own API and key file (selfguard.ts: a call that
 *           |  reaches the API or names the install key is refused,
 *           |  in every preset) → the block floors that hold in every
 *           |  preset (auto/floors.ts blockFloors: a disk formatted, the
 *           |  machine powered off, a fork bomb, the root or home wiped,
 *           |  a protected file written; Auto mode runs the same rules in
 *           |  its own floors) → scope (a floor, in every preset) →
 *           |  the MCP rug-pull guard (a tool added or changed since
 *           |  its server was approved is refused, in every preset) →
 *           |  Auto mode floors → decide() → for a GATED ask, a shell
 *           |  command that only reads (SC5, auto/readonly.ts; Balanced,
 *           |  Hands-off and Auto) → Auto mode's plan, cache and
 *           |  reviewer, with floors and scope checked again after.
 *           |  Returns the decision; asking the person (an approval) is
 *           |  the caller's job, because only the caller knows how to
 *           |  pause and resume its run.
 *           |  recheck() is for a call a person has just approved and
 *           |  that is about to run: everything above that can say no
 *           |  (Core's API and key, scope, the MCP guard, a block floor,
 *           |  a policy forbid, a denying grant) is asked again on the
 *           |  call's real arguments, so a scope narrowed or a rule added
 *           |  while it waited still applies. It never asks again and
 *           |  never calls a reviewer: the person has answered.
 *           |  SC3a adds, in every preset: floor.known_secret (a stored
 *           |  secret's value in a call to another place) and the harm
 *           |  floors that refuse (harm.ts) beside the refusals above;
 *           |  and, before any grant is consulted, the floors that ask
 *           |  every time and that no grant can satisfy: a key written
 *           |  out in full, a lot of text in a web address, text
 *           |  addressed to an AI (auto/floors.ts dataOutFloors), and
 *           |  the harm floors that ask (attack tooling, many recipients).
 *           |  CT1 adds the fixed checks (fixed.ts: compute and outward
 *           |  repository actions) on the real arguments: a block
 *           |  refuses in every preset and again on recheck(); an ask
 *           |  asks every time, as critical, after any policy that
 *           |  forbids the call has had its say; Auto mode's decision
 *           |  model is shown their facts as data and never overrules
 *           |  them.
 *           |  SC6 adds the outbound floors (outbound.ts), in every
 *           |  preset: a cloud metadata address, after DNS and in any
 *           |  spelling, refuses beside the refusals above (and again
 *           |  on recheck()); a private address, an off-registry
 *           |  install, an install hook and a write to a file that runs
 *           |  later ask, critical, before any grant (with Auto mode on,
 *           |  inside its floors, where a block still wins). A person's
 *           |  yes to a private host or such a file holds for the rest
 *           |  of the run.
 *  Note     |  A scope or floor refusal is logged as policy_deny with
 *           |  the rule as its policy id (scope.network, floor.…), so
 *           |  the Why view can say which rule it was.
 * ------------------------------------------------------------------
 */

import type {
  AutonomyInput,
  AutonomyResolution,
  AutonomyTier,
  AutoRule,
  DecisionRung,
  EffectiveScope,
  Tier,
} from '@nvx/contracts';
import type { McpToolCheck, McpToolGate } from '../mcp/guard';
import { BULK_RECIPIENTS, type HarmIntent } from '../safety/harmIntent';
import { askReason, type NeedToKnow, trimMessage } from '../safety/needToKnow';
import { checkToolCall, keepsLocal, leavingAllowed, type ScopeResolver } from '../scopes';
import { webRefusal } from '../search/web-mode';
import type { AutoContext, AutoReview } from './auto';
import { askFloors } from './auto/askFloors';
import { blockFloors, type FloorHit } from './auto/floors';
import { grammarOf, type ShellGrammar } from './auto/grammar';
import { readOnlyShell } from './auto/readonly';
import { outward } from './auto/sources';
import { grantsFingerprint } from './auto/verdicts';
import { principalKind } from './cedar';
import { type DecideDeps, type DecisionResult, decide, type PolicyEvaluator } from './decide';
import type { FixedCheck } from './fixed';
import { leavesComputer, shellCommand } from './gateShell';
import { destinationOf, messageText } from './gateText';
import { HarmGuard, isSend, recipientsOf } from './harm';
import { normalizeResource } from './normalize';
import { OutboundGuard } from './outbound';
import { isOwnNoteAppend, ownNoteAllowed } from './ownNote';
import {
  isLimited,
  type ProjectFolder,
  type ProjectFolderFinder,
  projectCounts,
  reachFloor,
  shellContext,
  shellStart,
} from './project';
import { projectForRun } from './runFolder';
import { rungOfDeny } from './rung';
import { carriesKnownSecret } from './secretGuard';
import { currentSelfTargets, type SelfTargets, selfFloor } from './selfguard';
import type { PermissionStore } from './store';
import { outwardCapable, TAINT_RULE, type TaintLedger, taintReason } from './taint';
import { userRuleHit } from './userRules';

/** The one caller whose web lookups may be eased (claim text only, factcheck/web.ts). */
export const FACTCHECK_WEB_TOOL = 'factcheck.web';

export interface GateRequest {
  userId: string;
  principal: string;
  action: string;
  resource: string;
  toolTier: Tier;
  destructive: boolean;
  scope: { threadId?: string | null; notebookId?: string | null; workspaceId: string };
  runId: string | null;
  traceId: string;
  /** Raised by an unattended automation (base.cedar escalates it). */
  automation?: boolean;
  /** QF15e: the notebook an automation belongs to, for its one exemption: adding a line to a note there (ownNote.ts). */
  ownNotebookId?: string | null;
  /** The tool's own name and real arguments: Auto mode's floors and reviewer read them as data. */
  tool?: string;
  args?: unknown;
  /** GH1a: the grammar the shell runner will use (auto/grammar.ts); the rungs that allow apply only where a reader exists. */
  shell?: ShellGrammar;
  /** The call this decides, for Auto mode's run events. */
  callId?: string;
  /**
   * A gated call that needs nobody's yes: if decide() would only ask, it is allowed. A forbid, a
   * denying grant, the scope and the Auto floors all still apply, and a critical ask still asks.
   * Only fact-check web lookups of claim text use this (factcheck/web.ts).
   */
  eased?: boolean;
  /**
   * The person allowed this for a private notebook in Settings → Private notebooks: the private
   * notebook's "nothing leaves this machine" floor is not applied to this one call. Network off,
   * denied tools and tool presets still are.
   */
  leaveOk?: boolean;
}

type Denied = Extract<DecisionResult, { outcome: 'deny' }>;

export interface Gate {
  check(req: GateRequest): Promise<DecisionResult>;
  /**
   * A call the person has approved, about to run: the refusals that can still apply, decided again on
   * its real arguments. A deny means do not run it; null means it may (it never says "ask": the answer is in).
   */
  recheck(req: GateRequest): Promise<Denied | null>;
  /**
   * What a tool call came back with, for the harm floors that count outcomes (repeated failed sign-ins to
   * one host). Never changes a decision already made; only the next call meets the floor.
   */
  observe?(o: { runId: string | null; action: string; resource: string; result: unknown }): void;
}

/** SC7: the rung of a result the gate did not name one for. */
function rungOfResult(r: Exclude<DecisionResult, { outcome: 'ask' }>): DecisionRung {
  if (r.outcome === 'deny') return rungOfDeny(r.via, r.policyId);
  if (r.via === 'grant') return 'grant';
  if (r.via === 'review') return 'model';
  return r.rule?.startsWith('readonly.') ? 'allowlist' : 'policy';
}

/** A lazy value, worked out at most once. */
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    p ??= f();
    return p;
  };
}

/** SC7: the result with its rung named, so the caller (and the Why view) can say what decided it. */
function withRung<T extends DecisionResult>(r: T): T {
  if (r.rung) return r;
  return { ...r, rung: r.outcome === 'ask' ? 'policy' : rungOfResult(r) };
}

const harmCall = (req: GateRequest) => ({
  action: req.action,
  resource: req.resource,
  runId: req.runId,
  ...(req.tool && { tool: req.tool }),
  ...(req.args !== undefined && { args: req.args }),
});

export interface GateAuto {
  review: AutoReview;
  /** Is the Auto preset on right now? Read per call. With `autonomy` given, the call's tier says instead. */
  enabled(): boolean;
}

/**
 * R1: the autonomy tier of each call (the narrowest setting for its thread, notebook or private notebooks)
 * and the policy that tier runs under. The floors run before any of it, in every tier.
 */
export interface GateAutonomy {
  for(input: AutonomyInput): AutonomyResolution;
  policyFor(tier: AutonomyTier): PolicyEvaluator;
}

/** R1: a call's tier, and the decide() dependencies it runs under. */
interface TierView {
  res: AutonomyResolution | null;
  autoOn: boolean;
  policy: PolicyEvaluator;
}

export function createGate(
  deps: Omit<DecideDeps, 'grants'> & {
    store: PermissionStore;
    /** Scopes (docs/scopes.md): checked on every call, in every preset. */
    scopes?: ScopeResolver;
    /** Auto mode (docs/auto-mode.md). */
    auto?: GateAuto;
    /** MCP tool lists you approved (mcp/guard.ts): new and changed tools are refused. */
    mcpTools?: McpToolGate;
    /** Private notebooks: a tool server away from this computer needs the person's yes for that notebook (privacy/mcp.ts). */
    mcpPrivate?: {
      check(
        server: string,
        notebookId: string | null | undefined,
      ): Promise<{ ok: true } | { ok: false; code: string; reason: string }>;
    };
    /** Where Core and the Cockpit listen (selfguard.ts). Absent: what main.ts configured at start. */
    self?: SelfTargets;
    /** SC3a: the fixed harm floors and their caps (harm.ts). Absent: the default caps. */
    harm?: HarmGuard;
    /** CT1: rules that look at the real arguments and what they touch (nodes, spend, pull requests): fixed.ts. */
    fixed?: FixedCheck;
    /**
     * SC6: the network and supply-chain floors (outbound.ts), with DNS and the run's earlier answers.
     * Absent: one with no DNS (a name is judged by its spelling), as in tests.
     */
    outbound?: OutboundGuard;
    /**
     * SC3b: what each run and thread has read from outside (taint.ts). A tainted run's outward-capable calls
     * are critical (Cedar's context.tainted). Absent: no taint is kept (tests that predate it).
     */
    taint?: TaintLedger;
    /** SC3b: harm_intent on an outward send to many recipients (stricter only). Absent: not asked. */
    harmIntent?: HarmIntent;
    /** SC4: the need-to-know check on a message leaving a Sensitive notebook. Absent: not checked. */
    needToKnow?: NeedToKnow;
    /** R1: the tier per call (Manual, Balanced, Auto) and its policy. Absent: the global preset, as before. */
    autonomy?: GateAutonomy;
    /**
     * QF15e: a notebook's project folder. A shell command is read against it, and a file inside its allowed parts
     * counts as the workspace (project.ts). Absent: the shared workspace only, as before.
     */
    projectFolder?: ProjectFolderFinder;
    /** R1: your own rules (Settings, Auto review): they can only make a call ask or be refused. */
    userRules?: () => readonly AutoRule[];
    /** R1: every outcome with a run, for the run's tally of decisions (the run ledger). */
    onDecided?: (o: { runId: string; rung: DecisionRung; capped: boolean }) => void;
  },
): Gate {
  /** R1: the call's tier, Auto mode on or off for it, and the policy it runs under. */
  const tierFor = (req: GateRequest, scope: EffectiveScope | null): TierView => {
    if (!deps.autonomy) return { res: null, autoOn: deps.auto?.enabled() ?? false, policy: deps.policy };
    const res = deps.autonomy.for({
      notebookId: req.scope.notebookId ?? null,
      threadId: req.scope.threadId ?? null,
      private: scope?.private ?? false,
    });
    return { res, autoOn: !!deps.auto && res.tier === 'auto', policy: deps.autonomy.policyFor(res.tier) };
  };
  const decideDeps = (t: TierView) => ({ ...deps, policy: t.policy, grants: deps.store });
  /** QF15e: the notebook's project folder, read now (null: none), and the shell read against it (project.ts). */
  const projectOf = (req: GateRequest) => projectForRun(deps.projectFolder, req.scope.notebookId, req.runId);
  const shellCtx = (project: ProjectFolder | null, scope: EffectiveScope | null, req: GateRequest) => ({
    ...shellContext(deps.workspaceRoot, project, scope),
    shell: grammarOf(req),
  });
  const harm = deps.harm ?? new HarmGuard();
  const outbound = deps.outbound ?? new OutboundGuard();
  const outboundFor = (req: GateRequest, resource: string, scope: EffectiveScope | null) =>
    outbound.evaluate({
      action: req.action,
      resource,
      runId: req.runId,
      scope,
      root: deps.workspaceRoot,
      ...(req.tool && { tool: req.tool }),
      ...(req.args !== undefined && { args: req.args }),
    });
  /**
   * SC3b: is this call given the run's taint? Only when the run read outside content, and never for a shell
   * command that SC5 proves only reads inside the project (it cannot send anything anywhere).
   */
  const taintFor = async (req: GateRequest, scope: EffectiveScope | null) => {
    if (!deps.taint) return null;
    const t = await deps.taint.state({ runId: req.runId, threadId: req.scope.threadId ?? null });
    if (!t) return null;
    const command = shellCommand(req);
    if (command !== null && readOnlyShell(command, shellCtx(await projectOf(req), scope, req))) return null;
    return t;
  };
  /** SC3b: the call has run (or is about to): what it brings in taints the run and its thread (B12: files from outside too). */
  const noteTaint = async (req: GateRequest) => {
    const norm = await normalise(req);
    const call = { action: req.action, resource: norm.ok ? norm.resource : req.resource, args: req.args };
    const ref = { runId: req.runId, threadId: req.scope.threadId ?? null };
    const root = shellContext(deps.workspaceRoot, await projectOf(req), null).root;
    await deps.taint?.noteCall(ref, call, root).catch(() => undefined);
  };

  /** SC4: trims already asked of a message (one rewrite, then it asks), by run, action and destination. */
  const rewrites = new Map<string, number>();

  /**
   * SC3b and SC4: what goes out is read once every floor and policy has had its say, and can only make the answer
   * stricter: a bulk send that reads as harm asks or is refused, and a message from a Sensitive notebook is
   * allowed, trimmed (the agent is told which kinds of detail to remove) or asked about. Null: nothing to add.
   */
  const outgoing = async (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
  ): Promise<DecisionResult | null> => {
    const call = { action: req.action, resource: req.resource, args: req.args };
    // Only a message that leaves: mail, chat, a pull request or comment, a webhook, a tool server's write.
    if (
      !outward(call) ||
      req.action === 'shell.exec' ||
      /^git\./.test(req.action) ||
      /^shell:/.test(req.resource)
    )
      return null;
    const text = messageText(req.args);
    if (deps.harmIntent && isSend({ action: req.action, ...(req.tool && { tool: req.tool }) })) {
      const n = recipientsOf(req.args);
      if (n >= BULK_RECIPIENTS) {
        const h = await deps.harmIntent.check({
          text,
          kind: 'bulk_send',
          recipients: n,
          private: scope?.private ?? false,
          traceId: req.traceId,
        });
        // A clear case the fixed rules can see is refused; a model's "no" is never final: it asks.
        if (h.verdict === 'refuse' && h.by === 'rules')
          return {
            outcome: 'deny',
            via: 'floor',
            tier: req.toolTier,
            resource,
            reason: `${h.reason} Change the message or the list, or send it yourself.`,
            policyId: 'safety.harm_intent',
            code: 'safety.harm_intent',
            rung: 'rules',
          };
        if (h.verdict !== 'clear')
          return {
            outcome: 'ask',
            tier: 'critical',
            resource,
            suggestions: [],
            reason: h.reason,
            rule: 'safety.harm_intent',
            rung: h.by === 'model' ? 'model' : 'rules',
          };
      }
    }
    if (deps.needToKnow && text.trim()) {
      const destination = destinationOf(req);
      const key = `${req.runId ?? 'none'}|${req.action}|${destination}`;
      const r = await deps.needToKnow.crossing({
        boundary: 'outside',
        text,
        from: {
          runId: req.runId,
          threadId: req.scope.threadId ?? null,
          notebookId: req.scope.notebookId ?? null,
        },
        destination,
        authoredBy: principalKind(req.principal) === 'user' ? 'person' : 'agent',
        rewrites: rewrites.get(key) ?? 0,
        traceId: req.traceId,
      });
      if (r.verdict === 'trim') {
        rewrites.set(key, (rewrites.get(key) ?? 0) + 1);
        if (rewrites.size > 5_000) rewrites.delete(rewrites.keys().next().value as string);
        return {
          outcome: 'deny',
          via: 'floor',
          tier: req.toolTier,
          resource,
          reason: trimMessage(r.info),
          policyId: 'ntk.trim',
          code: 'ntk.trim',
          rung: r.info.rung === 'larger_model' ? 'larger_model' : r.info.rung === 'cache' ? 'cache' : 'model',
          ntk: r.info,
        };
      }
      if (r.verdict === 'ask')
        return {
          outcome: 'ask',
          tier: 'critical',
          resource,
          suggestions: [],
          reason: askReason(r.info),
          rule: 'ntk.ask',
          rung: r.info.rung === 'rules' ? 'rules' : r.info.rung === 'larger_model' ? 'larger_model' : 'model',
          ntk: r.info,
        };
    }
    return null;
  };

  const record = async (req: GateRequest, result: DecisionResult) => {
    if (result.outcome === 'ask') return;
    await deps.store.recordDecision({
      // SC7: the rung that decided, and the ladder's rungs that could not run.
      rung: result.rung ?? rungOfResult(result),
      ...(result.unjudged?.length && { unjudged: result.unjudged }),
      userId: req.userId,
      principal: req.principal,
      action: req.action,
      resource: result.resource,
      tier: result.tier,
      outcome:
        result.outcome === 'allow'
          ? result.via === 'grant'
            ? 'grant'
            : 'auto'
          : result.via === 'policy' ||
              result.via === 'scope' ||
              result.via === 'floor' ||
              result.via === 'mcp_changed'
            ? 'policy_deny'
            : 'denied',
      grantId: result.grantId ?? null,
      policyId: result.outcome === 'deny' ? (result.policyId ?? null) : null,
      runId: req.runId,
      traceId: req.traceId,
    });
    if (result.grantId) await deps.store.recordGrantUse(result.grantId);
  };

  const effective = (req: GateRequest): Promise<EffectiveScope | null> =>
    deps.scopes
      ? deps.scopes.effective({
          threadId: req.scope.threadId ?? null,
          notebookId: req.scope.notebookId ?? null,
        })
      : Promise.resolve(null);

  /** The fixed check for this call (compute, repositories), made on the real arguments. */
  const fixedFor = async (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
    fresh: boolean,
  ) => {
    if (!deps.fixed) return null;
    try {
      return await deps.fixed.evaluate({
        action: req.action,
        resource,
        ...(req.tool && { tool: req.tool }),
        ...(req.args !== undefined && { args: req.args }),
        scope: req.scope,
        effective: scope,
        runId: req.runId,
        fresh,
      });
    } catch {
      // A rule that cannot run is a refusal, never a silent pass.
      return {
        verdict: 'block' as const,
        rule: 'fixed.unavailable',
        reason:
          'NVX Ancile could not check this call against its safety rules, so it was not run. Try again.',
      };
    }
  };

  /** What the fixed checks know about the call, for Auto mode's decision model (data, never a decision). */
  const factsFor = async (req: GateRequest, resource: string, scope: EffectiveScope | null) => {
    if (!deps.fixed?.facts) return null;
    try {
      return await deps.fixed.facts({
        action: req.action,
        resource,
        ...(req.tool && { tool: req.tool }),
        ...(req.args !== undefined && { args: req.args }),
        scope: req.scope,
        effective: scope,
        runId: req.runId,
        fresh: true,
      });
    } catch {
      return null;
    }
  };

  const normalise = (req: GateRequest) =>
    normalizeResource(req.resource, {
      workspaceRoot: deps.workspaceRoot,
      ...(deps.fs && { fs: deps.fs }),
    });

  // eased and leaveOk are honoured for fact-check claim lookups only, whoever sets them:
  // the gate is the boundary, so a future caller can't widen its own access with a flag.
  const easeable = (req: GateRequest) => req.action === 'web.search' && req.tool === FACTCHECK_WEB_TOOL;
  const scopeOf = async (req: GateRequest) => {
    const found = await effective(req);
    return found && req.leaveOk && easeable(req) && found.private ? leavingAllowed(found) : found;
  };

  /**
   * What refuses a call in every preset, in this order: Core's own API and key (selfguard.ts), the
   * scope, and an MCP tool its server added or changed after you approved it. Null when none does.
   */
  const refusal = async (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
    resolved: boolean,
    harmHit: FloorHit | null,
    netBlock: FloorHit | null,
    autoOn: boolean,
  ): Promise<Denied | null> => {
    const own = selfFloor(
      { action: req.action, resource, args: req.args },
      deps.self ?? currentSelfTargets(),
    );
    if (own)
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: own.reason,
        policyId: own.rule,
        code: own.rule,
      };
    // The floors that only ever refuse hold in every preset. With Auto mode on, its own floors (the same
    // rules, plus the ones that ask) run below, with their record; with it off, they run here.
    if (!autoOn) {
      const hit = blockFloors({
        action: req.action,
        resource,
        ...(req.tool && { tool: req.tool }),
        ...(req.args !== undefined && { args: req.args }),
      });
      if (hit)
        return {
          outcome: 'deny',
          via: 'floor',
          tier: req.toolTier,
          resource,
          reason: hit.reason,
          policyId: hit.rule,
          code: hit.rule,
        };
    }
    // SC6: a cloud metadata address, by any spelling or after DNS, is never reached, in any preset.
    if (netBlock)
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: netBlock.reason,
        policyId: netBlock.rule,
        code: netBlock.rule,
      };
    // SC3a: a stored secret's value in a call that leaves this computer is never sent, in any preset.
    if (leavesComputer(req) && carriesKnownSecret({ resource: req.resource, args: req.args }))
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason:
          'It carries a key or token that NVX Ancile has stored, in a call to another place, so it was not sent. Use the connection in Settings that holds the key instead of putting it in a call',
        policyId: 'floor.known_secret',
        code: 'floor.known_secret',
      };
    // SC3a: the fixed harm floors that refuse (too many requests to one host, password guessing, too many recipients).
    if (harmHit?.verdict === 'block')
      return {
        outcome: 'deny',
        via: 'floor',
        tier: req.toolTier,
        resource,
        reason: harmHit.reason,
        policyId: harmHit.rule,
        code: harmHit.rule,
      };
    if (scope && resolved) {
      const s = checkToolCall(scope, { action: req.action, resource });
      if (!s.ok)
        return {
          outcome: 'deny',
          via: 'scope',
          tier: req.toolTier,
          resource,
          reason: s.reason,
          policyId: `scope.${s.field}`,
          code: s.code,
        };
    }
    // NW1: Off means off. NVX Ancile's own web tools in a thread follow the person's Web search setting for it
    // (its own value, its notebook's, else everywhere), the way the scope's limits do.
    const web = await webRefusal({ tool: req.tool, action: req.action, scope: req.scope });
    if (web)
      return {
        outcome: 'deny',
        via: 'scope',
        tier: req.toolTier,
        resource,
        reason: web.reason,
        policyId: 'scope.web_search',
        code: web.code,
      };
    // A private notebook sends nothing to a tool server away from this computer unless that server is allowed for it.
    if (deps.mcpPrivate && scope && keepsLocal(scope) && req.action.startsWith('mcp.')) {
      const server = req.action.split('.')[1] ?? '';
      const p = await deps.mcpPrivate.check(server, req.scope.notebookId).catch(
        () =>
          ({
            ok: false,
            code: 'privacy.mcp_remote',
            reason: 'NVX Ancile could not check this tool server against the private notebook’s settings',
          }) as const,
      );
      if (!p.ok)
        return {
          outcome: 'deny',
          via: 'scope',
          tier: req.toolTier,
          resource,
          reason: p.reason,
          policyId: 'privacy.mcp_remote',
          code: p.code,
        };
    }
    if (deps.mcpTools && req.action.startsWith('mcp.')) {
      const m = await deps.mcpTools.check(req.principal, req.action).catch(
        (): McpToolCheck => ({
          ok: false,
          code: 'mcp.tools_changed',
          reason: 'NVX Ancile could not check this MCP tool against the list you approved',
        }),
      );
      if (!m.ok)
        return {
          outcome: 'deny',
          via: 'mcp_changed',
          tier: req.toolTier,
          resource,
          reason: m.reason,
          policyId: m.code,
          code: m.code,
        };
    }
    return null;
  };

  return {
    observe(o) {
      harm.observe(o);
    },

    async recheck(req) {
      const norm = await normalise(req);
      const project = await projectOf(req);
      const resource = norm.ok ? norm.resource : req.resource;
      const scope = await scopeOf(req);
      const tier = tierFor(req, scope);
      const fixedHit = await fixedFor(req, resource, scope, false);
      // SC6: where it reaches is looked up again (a name that now points at a metadata address is refused).
      const net = await outboundFor(req, resource, scope);
      const refused = await refusal(
        req,
        resource,
        scope,
        norm.ok,
        fixedHit?.verdict === 'block' ? fixedHit : harm.evaluate(harmCall(req), false),
        net.block,
        tier.autoOn,
      );
      if (refused) {
        const r = withRung(refused);
        await record(req, r);
        return r;
      }
      // R1: your own rule that refuses still refuses (one that asks was answered by the person).
      const ruled = userRuleHit(deps.userRules?.() ?? [], { action: req.action, resource });
      if (ruled?.verdict === 'block') {
        const denied: Denied = {
          outcome: 'deny',
          via: 'policy',
          tier: req.toolTier,
          resource,
          reason: ruled.reason,
          policyId: ruled.rule,
          code: ruled.rule,
          rung: 'policy',
        };
        await record(req, denied);
        return denied;
      }
      // Auto mode's block floors still hold; the ones that only ask were answered by the person.
      const auto = tier.autoOn && deps.auto ? deps.auto.review : null;
      if (auto && norm.ok) {
        const hit = auto.floors({
          call: {
            principal: req.principal,
            action: req.action,
            resource,
            outsideRoot: norm.outsideRoot && !projectCounts(norm.resource, project, req.args),
            destructive: req.destructive,
            ...(req.tool && { tool: req.tool }),
            ...(req.args !== undefined && { args: req.args }),
          },
          scope,
        });
        if (hit?.verdict === 'block') {
          const denied: Denied = {
            outcome: 'deny',
            via: 'floor',
            tier: req.toolTier,
            resource,
            reason: hit.reason,
            policyId: hit.rule,
            code: hit.rule,
          };
          await record(req, denied);
          return denied;
        }
      }
      // A policy that now forbids it, or a grant that now says never: decide() on the same arguments.
      const again = await decide(
        {
          principal: req.principal,
          action: req.action,
          resource: req.resource,
          toolTier: req.toolTier,
          destructive: req.destructive,
          scope: req.scope,
          ...(project && { project }),
          ...(req.automation && { automation: true }),
          ...(req.args !== undefined && { args: req.args }),
        },
        decideDeps(tier),
      );
      if (again.outcome === 'deny') {
        const r = withRung(again);
        await record(req, r);
        return r;
      }
      // The person said yes: a private address or a file that runs later is not asked about again in this run.
      outbound.approved({ runId: req.runId, action: req.action, resource, args: req.args });
      // SC3b: what it reads (a page, mail, a tool server's output) taints the run from here on.
      await noteTaint(req);
      // GH1g B13: your yes to a call of a tool server's tool is what lets its own hint count, from now on.
      await deps.mcpTools?.trust?.(req.principal, req.action).catch(() => undefined);
      // SC7: and what it reads (a page, a tool server's output) is outside text the run now holds.
      if (auto)
        await auto.noteInput({
          runId: req.runId,
          call: { action: req.action, resource, ...(req.args !== undefined && { args: req.args }) },
        });
      return null;
    },

    async check(req) {
      const result = await checkCall(req);
      // SC3b: a call that runs and brings outside content in taints the run and its thread.
      if (result.outcome === 'allow') await noteTaint(req);
      // R1: the run's tally of decisions (the run ledger), with what settled each.
      if (req.runId && deps.onDecided)
        try {
          deps.onDecided({
            runId: req.runId,
            rung: withRung(result).rung ?? 'policy',
            capped: result.unjudged?.some((u) => u.reason === 'cap') ?? false,
          });
        } catch {
          // A tally that cannot be kept never changes a decision.
        }
      return result;
    },
  };

  async function checkCall(req: GateRequest): Promise<DecisionResult> {
    {
      const norm = await normalise(req);
      const project = await projectOf(req);
      const resource = norm.ok ? norm.resource : req.resource;

      // ---- Core's own API and key, the scope, the MCP rug-pull guard: floors in every preset ----
      const scope = await scopeOf(req);
      // R1: the call's tier (the narrowest setting wins) decides the policy and whether Auto mode runs.
      const tier = tierFor(req, scope);
      // SC3b: has this run read outside content? (Read once, before any policy is asked.)
      const taint = await taintFor(req, scope);
      const tainted = taint !== null;
      const harmHit = harm.evaluate(harmCall(req));
      const fixedHit = await fixedFor(req, resource, scope, true);
      // SC6: where the call reaches (after DNS) and what it leaves behind to run later.
      const net = await outboundFor(req, resource, scope);
      const refused = await refusal(
        req,
        resource,
        scope,
        norm.ok,
        fixedHit?.verdict === 'block' ? fixedHit : harmHit,
        net.block,
        tier.autoOn,
      );
      if (refused) {
        const r = withRung(refused);
        await record(req, r);
        return r;
      }

      // ---- R1: your own rules: a block refuses, an ask asks every time (no grant satisfies it) ----
      const ruled = norm.ok ? userRuleHit(deps.userRules?.() ?? [], { action: req.action, resource }) : null;
      if (ruled?.verdict === 'block') {
        const denied: DecisionResult = {
          outcome: 'deny',
          via: 'policy',
          tier: req.toolTier,
          resource,
          reason: ruled.reason,
          policyId: ruled.rule,
          code: ruled.rule,
          rung: 'policy',
        };
        await record(req, denied);
        return denied;
      }

      // ---- SC3a: floors that ask every time, in every preset, and that no grant can satisfy ----
      // Checked before any grant is consulted, and a critical ask is never remembered. Auto mode runs the
      // data-out rules in its own floors (where a key written out in full is a block, as before).
      // SC6's asks join here with Auto mode off; with it on they join Auto mode's own floors below, so a
      // block-class Auto floor still refuses first and the ask joins the run's group.
      const autoOn = tier.autoOn;
      // QF15e: a limited-reach folder's excluded parts are never reached, whatever a reviewer or a grant says.
      const reachHit = norm.ok
        ? reachFloor(
            { action: req.action, resource },
            project,
            project ? shellStart(deps.workspaceRoot, project) : undefined,
          )
        : null;
      const askHit =
        reachHit ??
        (harmHit?.verdict === 'ask'
          ? harmHit
          : fixedHit?.verdict === 'ask'
            ? fixedHit
            : ruled
              ? ruled
              : autoOn
                ? null
                : (net.ask ??
                  (!norm.ok
                    ? null
                    : askFloors({
                        action: req.action,
                        resource,
                        ...(req.tool && { tool: req.tool }),
                        ...(req.args !== undefined && { args: req.args }),
                      }))));
      if (askHit) {
        // A policy that forbids the call, or a grant that says never, still says no first (Careful: an agent may
        // not create a node); only the reach and harm asks speak before it. An allowing grant is never asked.
        if (askHit !== reachHit && askHit !== harmHit) {
          const policy = await decide(
            {
              principal: req.principal,
              action: req.action,
              resource: req.resource,
              toolTier: req.toolTier,
              destructive: req.destructive,
              scope: req.scope,
              ...(project && { project }),
              ...(req.automation && { automation: true }),
              ...(tainted && { tainted: true }),
              ...(req.args !== undefined && { args: req.args }),
            },
            decideDeps(tier),
          );
          if (policy.outcome === 'deny') {
            const r = withRung(policy);
            await record(req, r);
            return r;
          }
        }
        return {
          outcome: 'ask',
          tier: 'critical',
          resource,
          suggestions: [],
          reason: askHit.reason,
          rule: askHit.rule,
          rung: askHit === ruled ? 'policy' : 'floor',
        };
      }

      // ---- Auto mode: floors before anything else ----
      const auto = tier.autoOn && deps.auto ? deps.auto.review : null;
      const facts = auto ? await factsFor(req, resource, scope) : null;
      const runId = req.runId;
      const ctx: AutoContext | null = auto
        ? {
            call: {
              principal: req.principal,
              action: req.action,
              resource,
              outsideRoot: norm.ok
                ? norm.outsideRoot && !projectCounts(norm.resource, project, req.args)
                : true,
              destructive: req.destructive,
              ...(req.tool && { tool: req.tool }),
              ...(req.args !== undefined && { args: req.args }),
              ...(facts !== null && facts !== undefined && { facts }),
            },
            scope,
            threadId: req.scope.threadId ?? null,
            notebookId: req.scope.notebookId ?? null,
            runId,
            traceId: req.traceId,
            root: deps.workspaceRoot,
            ...(isLimited(project) && { limitedReach: true }),
            shell: grammarOf(req),
            ...(req.callId && { callId: req.callId }),
            // SC7: a verdict cached under other grants no longer holds (verdicts.ts). Read once, when needed.
            grantsFp: once(async () =>
              grantsFingerprint(await deps.store.forPrincipal(req.principal), deps.now?.() ?? Date.now()),
            ),
            // SC7: the negative cache. A call the person declined in this run is not asked about again.
            ...(runId && {
              declined: async () =>
                (await deps.store.approvalsForRun(runId))
                  .filter((a) => a.status === 'denied')
                  .map((a) => ({
                    tool: a.tool ?? null,
                    action: a.action,
                    resource: a.resource,
                    args: a.args,
                  })),
            }),
          }
        : null;
      /** A call is about to run: SC7 notes the outside text it brings into the run. */
      const ran = async () => {
        if (auto && ctx) await auto.noteInput(ctx);
      };
      if (auto && ctx && norm.ok) {
        // An Auto floor that refuses wins over SC6's ask; otherwise the first to speak gives the reason.
        const own = auto.floors(ctx);
        const hit = own?.verdict === 'block' ? own : (own ?? net.ask);
        if (hit) {
          const out = await auto.floored(ctx, hit);
          if (out.verdict === 'block') {
            const result: DecisionResult = {
              outcome: 'deny',
              via: 'floor',
              tier: req.toolTier,
              resource,
              reason: out.reason,
              policyId: out.rule ?? hit.rule,
              code: out.rule ?? hit.rule,
              rung: out.rung,
            };
            await record(req, result);
            return result;
          }
          // A floor that asks: never remembered as a yes, never eased.
          return {
            outcome: 'ask',
            tier: 'critical',
            resource,
            suggestions: [],
            reason: hit.reason,
            rule: hit.rule,
            rung: out.rung,
            ...(out.batch_id && { batchId: out.batch_id }),
          };
        }
      }

      const decided = withRung(
        await decide(
          {
            principal: req.principal,
            action: req.action,
            resource: req.resource,
            toolTier: req.toolTier,
            destructive: req.destructive,
            scope: req.scope,
            ...(project && { project }),
            ...(req.automation && { automation: true }),
            // SC3b: Cedar's context.tainted (base.escalate-tainted-outward).
            ...(tainted && { tainted: true }),
            // QF15a: Auto's reviewer judges this call (a notification is not critical for its verb).
            ...(tier.autoOn && deps.auto && { autoReviewed: true }),
            // The real arguments: an MCP or plugin tool's resource names only the tool (decide.ts).
            ...(req.args !== undefined && { args: req.args }),
          },
          decideDeps(tier),
        ),
      );
      // SC3b: a tainted run's outward call asks every time; the card says why.
      const taintAsk =
        taint !== null &&
        decided.outcome === 'ask' &&
        decided.tier === 'critical' &&
        outwardCapable({ action: req.action, resource: req.resource, args: req.args });
      const result: DecisionResult =
        taintAsk && taint && decided.outcome === 'ask'
          ? { ...decided, reason: taintReason(taint), rule: TAINT_RULE }
          : decided;

      // ---- SC3b and SC4: what goes out, after every floor and policy (stricter only, never past a refusal) ----
      if (result.outcome !== 'deny' && norm.ok) {
        const extra = await outgoing(req, resource, scope);
        if (extra) {
          if (extra.outcome === 'deny') await record(req, extra);
          return extra;
        }
      }

      // ---- an eased call: a gated ask needs nobody's yes (never a critical one) ----
      if (req.eased && easeable(req) && result.outcome === 'ask' && result.tier === 'gated') {
        const allowed: DecisionResult = {
          outcome: 'allow',
          via: 'auto',
          tier: 'gated',
          resource: result.resource,
          rung: 'policy',
        };
        await record(req, allowed);
        await ran();
        return allowed;
      }

      // ---- QF15e: an automation adding a line to a note in its own notebook (ownNote.ts) needs nobody's yes ----
      // After every floor, rule and deny above (they ask or refuse first); the ask that base.escalate-automations
      // raised is the only thing eased. Recorded like any decision, so the ledger shows it.
      if (result.outcome === 'ask' && isOwnNoteAppend(req)) {
        const allowed = ownNoteAllowed(result.resource);
        await record(req, allowed);
        return allowed;
      }

      // ---- SC5: a shell command that only reads, inside the workspace and the scope, needs nobody's yes ----
      // Every floor and the scope have had their say; only a GATED ask is eased (never a critical one, never
      // an automation), and only in a preset that allows it (Careful asks, as before).
      if (
        result.outcome === 'ask' &&
        result.tier === 'gated' &&
        !req.automation &&
        norm.ok &&
        tier.policy.readOnlyShell?.()
      ) {
        const command = shellCommand(req);
        const ro = command === null ? null : readOnlyShell(command, shellCtx(project, scope, req));
        if (ro) {
          const allowed: DecisionResult = {
            outcome: 'allow',
            via: 'auto',
            tier: 'gated',
            resource: result.resource,
            rule: ro.rule,
            // SC7: rung 2 of the ladder, in every preset that has it.
            rung: 'allowlist',
          };
          await record(req, allowed);
          if (auto && ctx) {
            await auto.allowed(
              ctx,
              'allowlist',
              ro.rule,
              'A shell command that only reads, inside the project',
            );
            await auto.noteStep(ctx);
            await ran();
          }
          return allowed;
        }
      }

      // ---- Auto mode: settle what decide() would ask about (GATED only; CRITICAL always asks) ----
      if (auto && ctx && result.outcome === 'ask' && result.tier === 'gated' && !req.automation) {
        const out = await auto.settle(ctx, () => effective(req));
        const unjudged = out.unjudged.length ? { unjudged: out.unjudged } : {};
        if (out.verdict === 'allow') {
          const allowed: DecisionResult = {
            outcome: 'allow',
            via: 'review',
            tier: 'gated',
            resource: result.resource,
            rung: out.rung,
            ...unjudged,
          };
          await record(req, allowed);
          await auto.noteStep(ctx);
          await ran();
          return allowed;
        }
        if (out.verdict === 'block') {
          const denied: DecisionResult = {
            outcome: 'deny',
            via: 'floor',
            tier: result.tier,
            resource: result.resource,
            reason: out.reason,
            policyId: out.rule ?? 'floor',
            code: out.rule ?? 'floor',
            rung: out.rung,
            ...unjudged,
          };
          await record(req, denied);
          return denied;
        }
        return {
          ...result,
          reason: out.reason,
          rung: out.rung,
          ...unjudged,
          ...(out.batch_id && { batchId: out.batch_id }),
        };
      }
      if (auto && ctx && result.outcome === 'ask') {
        // CRITICAL still asks in Auto mode; it joins the run's group like any other ask (a "no" holds for the run).
        const out = await auto.floored(
          ctx,
          taintAsk && taint
            ? { verdict: 'ask', rule: TAINT_RULE, reason: taintReason(taint) }
            : { verdict: 'ask', rule: 'tier.critical', reason: 'It is a critical action, which always asks' },
          'policy',
        );
        if (out.verdict === 'block') {
          const denied: DecisionResult = {
            outcome: 'deny',
            via: 'floor',
            tier: result.tier,
            resource: result.resource,
            reason: out.reason,
            policyId: out.rule ?? 'auto.declined',
            code: out.rule ?? 'auto.declined',
            rung: out.rung,
          };
          await record(req, denied);
          return denied;
        }
        return {
          ...result,
          reason: out.reason,
          rung: out.rung,
          ...(taintAsk && { rule: TAINT_RULE }),
          ...(out.batch_id && { batchId: out.batch_id }),
        };
      }
      await record(req, result);
      // Allowed by your scope or a grant: still a step of the plan done.
      if (auto && ctx && norm.ok && result.outcome === 'allow') {
        await auto.noteStep(ctx);
        await ran();
      }
      return result;
    }
  }
}
