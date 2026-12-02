/**
 * ------------------------------------------------------------------
 *  Title    |  The permission gate: the decision for one call
 *  Ref      |  LF1 · moved out of gate.ts unchanged · DESIGN.md §5.3 ·
 *           |  docs/auto-mode.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide a call from its real arguments: the refusals, the
 *           |  rules you wrote, the floors that ask every time, Auto
 *           |  mode’s floors, the policy, what goes out, and then the
 *           |  ways a gated ask is settled without a person.
 *  How      |  createCheckCall is given the closures the gate builds
 *           |  once (scope, tier, taint, the fixed and outbound checks,
 *           |  the refusal set, the decision log) and returns the
 *           |  function that walks them in order. The order is the
 *           |  whole point: a refusal always comes before an ease.
 *  Note     |  Asking the person is the caller’s job; the zero-touch
 *           |  road (zeroTouchGate.ts) is given an ask and settles it.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import type { AutoContext } from './auto';
import { askFloors } from './auto/askFloors';
import type { FloorHit } from './auto/floors';
import { readOnlyShell } from './auto/readonly';
import { type DecideDeps, type DecisionResult, decide } from './decide';
import type { createOutgoing } from './gateOutgoing';
import type { createRefusal } from './gateRefusal';
import { shellCommand } from './gateShell';
import type { GateDeps, GateRequest, TierView } from './gateTypes';
import { harmCall, withRung } from './gateTypes';
import type { HarmGuard } from './harm';
import type { NormalizeResult } from './normalize';
import type { OutboundGuard } from './outbound';
import { azOfOwnData } from './ownData';
import { isOwnNoteAppend, ownNoteAllowed } from './ownNote';
import { type ProjectFolder, reachFloor, shellStart } from './project';
import { outwardCapable, TAINT_RULE, type TaintLedger, taintReason } from './taint';
import { userRuleHit } from './userRules';

/** What the gate builds once and the decision walks. */
export interface CheckHelpers {
  deps: GateDeps;
  harm: HarmGuard;
  normalise: (req: GateRequest) => Promise<NormalizeResult>;
  projectOf: (req: GateRequest) => Promise<ProjectFolder | null>;
  scopeOf: (req: GateRequest) => Promise<EffectiveScope | null>;
  tierFor: (req: GateRequest, scope: EffectiveScope | null) => TierView;
  taintFor: (req: GateRequest, scope: EffectiveScope | null) => ReturnType<TaintLedger['state']>;
  fixedFor: (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
    fresh: boolean,
  ) => Promise<FloorHit | null>;
  outboundFor: (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
  ) => ReturnType<OutboundGuard['evaluate']>;
  refusal: ReturnType<typeof createRefusal>;
  record: (
    req: GateRequest,
    result: DecisionResult,
    az?: { settled: 'acted' | 'declined' | 'refused'; note: string; undoable: boolean },
  ) => Promise<void>;
  decideDeps: (t: TierView) => DecideDeps;
  autoContext: (
    req: GateRequest,
    norm: NormalizeResult,
    project: ProjectFolder | null,
    scope: EffectiveScope | null,
    resource: string,
  ) => Promise<AutoContext>;
  outgoing: ReturnType<typeof createOutgoing>;
  effective: (req: GateRequest) => Promise<EffectiveScope | null>;
  easeable: (req: GateRequest) => boolean;
  shellCtx: (
    project: ProjectFolder | null,
    scope: EffectiveScope | null,
    req: GateRequest,
  ) => Parameters<typeof readOnlyShell>[1];
}

export function createCheckCall(h: CheckHelpers) {
  const {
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
  } = h;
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
        await record(req, r, azOfOwnData(r, tier.autoOn));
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
      const ctx: AutoContext | null = auto ? await autoContext(req, norm, project, scope, resource) : null;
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
          // AZ1: a model that suspects an injection says so (auto.injection), and a hard stop is not a question.
          ...(out.rule === 'auto.injection' && { rule: out.rule }),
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

  return checkCall;
}
