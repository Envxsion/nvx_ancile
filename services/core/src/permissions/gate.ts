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

import type { EffectiveScope } from '@nvx/contracts';
import { redactText } from '../obs/redact';
import { leavingAllowed } from '../scopes';
import type { AutoContext } from './auto';
import { grammarOf } from './auto/grammar';
import { readOnlyShell } from './auto/readonly';
import { grantsFingerprint } from './auto/verdicts';
import { principalKind } from './cedar';
import { type DecisionResult, decide, pickGrant } from './decide';
import { createCheckCall } from './gateCheck';
import { createOutgoing } from './gateOutgoing';
import { createRefusal } from './gateRefusal';
import { shellCommand } from './gateShell';
import type { Denied, Gate, GateDeps, GateRequest, TierView } from './gateTypes';
import { FACTCHECK_WEB_TOOL, harmCall, once, rungOfResult, withRung } from './gateTypes';
import { HarmGuard } from './harm';
import { normalizeResource } from './normalize';
import { OutboundGuard } from './outbound';
import { azOfOwnData, createOwnData } from './ownData';
import { isLimited, type ProjectFolder, projectCounts, shellContext } from './project';
import { projectForRun } from './runFolder';
import { currentSelfTargets } from './selfguard';
import { userRuleHit } from './userRules';
import { createZeroTouch } from './zeroTouchGate';

export type { Gate, GateAuto, GateAutonomy, GateRequest } from './gateTypes';
export { FACTCHECK_WEB_TOOL } from './gateTypes';

export function createGate(deps: GateDeps): Gate {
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
  const ownData = createOwnData({
    ...deps,
    project: projectOf,
    self: () => deps.self ?? currentSelfTargets(),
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

  /** SC3b and SC4: what goes out is read once every floor and policy has had its say (gateOutgoing.ts). */
  const outgoing = createOutgoing(deps);

  /** AZ1: a call that names only its thread (the lab's) is read under that thread's notebook, so its tier is the notebook's. */
  const withNotebook = async (req: GateRequest): Promise<GateRequest> => {
    if (req.scope.notebookId != null || !req.scope.threadId || !deps.notebookOf) return req;
    const notebookId = await deps.notebookOf(req.scope.threadId).catch(() => null);
    return notebookId ? { ...req, scope: { ...req.scope, notebookId } } : req;
  };

  const record = async (
    req: GateRequest,
    result: DecisionResult,
    /** AZ1: Auto settled this itself where it would once have asked: how, why, and whether Undo can put it back. */
    az?: { settled: 'acted' | 'declined' | 'refused'; note: string; undoable: boolean },
  ) => {
    if (result.outcome === 'ask') return;
    await deps.store.recordDecision({
      ...(az && { az: az.settled, note: az.note, undoable: az.undoable }),
      // SC7: the rung that decided, and the ladder's rungs that could not run.
      rung: result.rung ?? rungOfResult(result),
      ...(result.unjudged?.length && { unjudged: result.unjudged }),
      userId: req.userId,
      principal: req.principal,
      action: req.action,
      // AZ1: what Auto settled is shown in the morning list, so the address in it is redacted first.
      resource: az ? redactText(result.resource) : result.resource,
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

  /** What Auto mode's ladder is given about a call (the floors, the plan, the cache and the reviewers read it). */
  const autoContext = async (
    req: GateRequest,
    norm: Awaited<ReturnType<typeof normalise>>,
    project: ProjectFolder | null,
    scope: EffectiveScope | null,
    resource: string,
  ): Promise<AutoContext> => {
    const facts = await factsFor(req, resource, scope);
    const runId = req.runId;
    return {
      call: {
        principal: req.principal,
        action: req.action,
        resource,
        outsideRoot: norm.ok ? norm.outsideRoot && !projectCounts(norm.resource, project, req.args) : true,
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
      // AZ1: an agent, an automation or an outside app has nobody to answer: its asks are settled here, not grouped.
      ...(principalKind(req.principal) !== 'user' && { zeroTouch: true }),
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
    };
  };

  // eased and leaveOk are honoured for fact-check claim lookups only, whoever sets them:
  // the gate is the boundary, so a future caller can't widen its own access with a flag.
  const easeable = (req: GateRequest) => req.action === 'web.search' && req.tool === FACTCHECK_WEB_TOOL;
  const scopeOf = async (req: GateRequest) => {
    const found = await effective(req);
    return found && req.leaveOk && easeable(req) && found.private ? leavingAllowed(found) : found;
  };

  const refusal = createRefusal(deps, ownData);

  /**
   * What still refuses a call on its real arguments, in every tier: Core's own API and key, the scope, the MCP guard, a block
   * floor, your own rules that refuse, Auto's block floors and decide() (a policy that forbids it, a grant that says never).
   * recheck() asks it for a call a person has approved; the zero-touch road asks it before any yes of its own.
   */
  const refusalsOf = async (
    req: GateRequest,
  ): Promise<{
    denied: Denied | null;
    norm: Awaited<ReturnType<typeof normalise>>;
    project: ProjectFolder | null;
    resource: string;
    scope: EffectiveScope | null;
    tier: TierView;
  }> => {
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
      await record(req, r, azOfOwnData(r, tier.autoOn));
      return { denied: r, norm, project, resource, scope, tier };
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
      return { denied, norm, project, resource, scope, tier };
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
        return { denied, norm, project, resource, scope, tier };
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
        // The run's taint is read here too, so a policy that forbids a tainted run's outward call still does.
        ...((await taintFor(req, scope)) !== null && { tainted: true }),
        ...(req.args !== undefined && { args: req.args }),
      },
      decideDeps(tier),
    );
    if (again.outcome === 'deny') {
      const r = withRung(again);
      await record(req, r);
      return { denied: r, norm, project, resource, scope, tier };
    }
    // A grant that says never refuses whatever the tier: decide() reads grants only for a step that would ask once, and
    // a read or a critical step (the ones Auto's floors raise) never gets there.
    const never = await pickGrant(
      await deps.store.forPrincipal(req.principal),
      { principal: req.principal, action: req.action, resource, scope: req.scope },
      deps.now?.() ?? Date.now(),
      {
        ...(deps.platform && { platform: deps.platform }),
        ...(deps.caseProbe && { caseProbe: deps.caseProbe }),
      },
    );
    if (never?.effect === 'deny') {
      const r = withRung({
        outcome: 'deny',
        via: 'grant',
        tier: req.toolTier,
        resource,
        reason: 'You chose to always deny this',
        grantId: never.id,
      } as Denied);
      await record(req, r);
      return { denied: r, norm, project, resource, scope, tier };
    }
    return { denied: null, norm, project, resource, scope, tier };
  };

  /** AZ1: in the Auto tier nothing waits for a click (zeroTouchGate.ts). Absent without Auto mode. */
  const zeroTouch = deps.auto
    ? createZeroTouch({
        review: deps.auto.review,
        workspaceRoot: deps.workspaceRoot,
        isPerson: (req) => principalKind(req.principal) === 'user',
        tier: async (req) => {
          const scope = await scopeOf(req);
          return { on: tierFor(req, scope).autoOn, scope };
        },
        project: projectOf,
        normalise,
        context: autoContext,
        netAsks: async (req, resource, scope) => (await outboundFor(req, resource, scope)).all ?? [],
        stillRefused: async (req) => (await refusalsOf(req)).denied,
        tainted: async (req, scope) => (await taintFor(req, scope)) !== null,
        record: (req, result, az) => record(req, result, az),
        effective,
        undo: deps.undo,
      })
    : null;
  const checkCall = createCheckCall({
    deps,
    harm,
    normalise,
    projectOf,
    scopeOf,
    tierFor,
    taintFor,
    fixedFor,
    outboundFor,
    refusal,
    record,
    decideDeps,
    autoContext,
    outgoing,
    effective,
    easeable,
    shellCtx,
  });
  return {
    observe(o) {
      harm.observe(o);
    },

    async recheck(input) {
      const req = await withNotebook(input);
      const { denied, resource, tier } = await refusalsOf(req);
      if (denied) return denied;
      const auto = tier.autoOn && deps.auto ? deps.auto.review : null;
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

    async check(input) {
      const req = await withNotebook(input);
      const decided = await checkCall(req);
      // AZ1: in the Auto tier an ask never reaches a person (zeroTouchGate.ts).
      const result = decided.outcome === 'ask' && zeroTouch ? await zeroTouch(req, decided) : decided;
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
}
