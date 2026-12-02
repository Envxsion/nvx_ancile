/**
 * ------------------------------------------------------------------
 *  Title    |  The permission decision
 *  Ref      |  DESIGN.md §5.3 (this file is that pseudocode, exactly)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Allow, deny, or ask, for one tool call, on its real
 *           |  arguments, at the moment it is about to run.
 *  How      |  normalise → policy forbid → tier (tool default, floors,
 *           |  policy escalation) → AUTO allows, CRITICAL always asks,
 *           |  GATED consults grants (most specific wins, deny beats
 *           |  allow on a tie) → otherwise ask.
 *  Note     |  Pure apart from the injected evaluator and grant store
 *           |  (and, for a path rule that only a differently spelled
 *           |  path would match, the disk: pathmatch.ts). Recording the
 *           |  decision is the caller's job (decisions table + span),
 *           |  so this stays trivially testable.
 * ------------------------------------------------------------------
 */

import type { DecisionRung, NeedToKnowInfo, Tier, Unjudged } from '@nvx/contracts';
import { matchAction, specificity } from './glob';
import { type FsProbe, normalizeResource } from './normalize';
import { type DiskView, matchOnDisk } from './pathmatch';
import { type ProjectFolder, projectCounts } from './project';
import { suggestPatterns } from './suggest';

export const TIER_RANK: Record<Tier, number> = { auto: 0, gated: 1, critical: 2 };
export const maxTier = (a: Tier, b: Tier): Tier => (TIER_RANK[a] >= TIER_RANK[b] ? a : b);

export interface DecisionRequest {
  principal: string;
  action: string;
  resource: string;
  /** The tool's declared default tier for this action. */
  toolTier: Tier;
  destructive?: boolean;
  scope: { threadId?: string | null; notebookId?: string | null; workspaceId: string };
  /** Raised by an unattended automation: policies may escalate it (base.cedar). */
  automation?: boolean;
  /**
   * SC3b: the run has read outside content (permissions/taint.ts). Policies may escalate an outward-capable
   * call (base.escalate-tainted-outward); it never lowers anything.
   */
  tainted?: boolean;
  /**
   * QF15a: Auto mode's reviewer will judge this call, so a notification (it only shows on this computer) is not
   * critical on the strength of its verb. Never set for a call that leaves the machine.
   */
  autoReviewed?: boolean;
  /**
   * The call's real arguments. A file path, a command or an address is already in the resource; an MCP or
   * plugin tool's resource names only the tool, so policies read what it was asked to do here (Cedar's
   * context.args, as canonical JSON text).
   */
  args?: unknown;
  /**
   * QF15e: the notebook's project folder. A file inside its allowed parts counts as the workspace (a write there
   * follows the tier as a workspace write does), unless it is a protected file or the call holds a secret.
   */
  project?: ProjectFolder | null;
}

export interface PolicyEvaluator {
  /** Admin-authored forbid policies (Cedar). */
  forbids(req: {
    principal: string;
    action: string;
    resource: string;
    outsideRoot: boolean;
    args?: unknown;
    /** GH1g B17: Cedar's context.thread and context.notebook (absent: the empty string). */
    thread?: string;
    notebook?: string;
  }): Promise<{ forbidden: boolean; policyId?: string }>;
  /**
   * The permission preset's one easing (Hands-off): a GATED, non-destructive
   * action it names may run without asking. Applied before the destructive
   * floor and before escalation, so nothing critical is ever eased.
   */
  relax?(req: {
    principal: string;
    action: string;
    resource: string;
    outsideRoot: boolean;
    toolTier: Tier;
    destructive: boolean;
  }): Tier | null;
  /**
   * SC5: does the preset let a shell command that only reads (auto/readonly.ts) run without asking?
   * Balanced, Hands-off and Auto do; Careful does not. Asked by the gate for a GATED ask only.
   */
  readOnlyShell?(): boolean;
  /** Policies may raise a tier (e.g. writes outside the workspace → critical), never lower it. */
  escalation(req: {
    principal: string;
    action: string;
    resource: string;
    outsideRoot: boolean;
    automation?: boolean;
    /** SC3b: Cedar's context.tainted. */
    tainted?: boolean;
    /** QF15a: see DecisionRequest.autoReviewed. */
    autoReviewed?: boolean;
    args?: unknown;
    /** GH1g B17: Cedar's context.thread and context.notebook. */
    thread?: string;
    notebook?: string;
  }): Promise<Tier | null>;
}

export interface GrantLike {
  id: string;
  principal: string;
  actionPattern: string;
  resourcePattern: string;
  effect: 'allow' | 'deny';
  scope: 'thread' | 'notebook' | 'workspace' | 'always';
  scopeRef: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface GrantSource {
  /** Active grants for the principal; filtering is done here, so a superset is fine. */
  forPrincipal(principal: string): Promise<GrantLike[]>;
}

export type DecisionResult =
  | {
      outcome: 'allow';
      /** AZ1: settled by Auto's zero-touch road: a decision of its own, never the person's remembered answer. */
      autoSettled?: boolean;
      /** `review`: Auto mode let a call decide() would have asked about run (permissions/auto). */
      via: 'auto' | 'grant' | 'review';
      tier: Tier;
      resource: string;
      grantId?: string;
      /** SC5: the rule that let a GATED call run without asking (readonly.git: a shell command that only reads). */
      rule?: string;
      /** SC7: the rung that decided (the gate sets it; absent: read from `via`). */
      rung?: DecisionRung;
      /** SC7: Auto mode's rungs that could not run for it, and why. */
      unjudged?: Unjudged[];
    }
  | {
      outcome: 'deny';
      /** AZ1: settled by Auto's zero-touch road: a decision of its own, never the person's remembered answer. */
      autoSettled?: boolean;
      /**
       * `scope`: the notebook's or thread's scope (scopes/); `floor`: an Auto
       * mode floor; `mcp_changed`: an MCP tool added or changed after its
       * server was approved (mcp/guard.ts).
       */
      via: 'policy' | 'grant' | 'normalize' | 'scope' | 'floor' | 'mcp_changed';
      tier: Tier;
      resource: string;
      reason: string;
      grantId?: string;
      policyId?: string;
      /** The scope or floor rule that said no (scope.network_off, floor.fork_bomb, …). */
      code?: string;
      /** SC7: the rung that decided (the gate sets it; absent: read from `via`). */
      rung?: DecisionRung;
      unjudged?: Unjudged[];
      /** SC4: a trim (ntk.trim): the kinds of detail the agent is told to remove, never the text. */
      ntk?: NeedToKnowInfo;
    }
  | {
      outcome: 'ask';
      tier: Exclude<Tier, 'auto'>;
      resource: string;
      suggestions: string[];
      /** Auto mode: why it asks, and the group its approval joins. */
      reason?: string;
      batchId?: string;
      /** SC7: the rung that asks. */
      rung?: DecisionRung;
      unjudged?: Unjudged[];
      /** AZ1: the ladder's models looked and were unsure (not a clear no), and no stronger one settled it. */
      unsure?: boolean;
      /** SC34: the rule that made it ask, when one did (taint.outward, ntk.ask, safety.harm_intent, floor.…). */
      rule?: string;
      /** SC4: the need-to-know check that asked: kinds of detail, never the text. */
      ntk?: NeedToKnowInfo;
    };

/**
 * What a model or agent is told when a call is refused. A refusal by the
 * thread's tool preset or scope is a setting, not something to approve:
 * it says so plainly, and where the person changes it, so the model does
 * not ask them to "approve write access".
 */
export function refusalForModel(d: Extract<DecisionResult, { outcome: 'deny' }>): string {
  if (d.via === 'policy') return `A policy blocks this (${d.policyId ?? 'policy'}).`;
  if (d.via !== 'scope') return d.reason;
  // NW1: Off is the person's setting for web search, said in its own words (where to switch it on is in the reason).
  if (d.code === 'scope.web_search_off')
    return `${d.reason}. This is a setting, not something to approve, so asking for permission will not help. Carry on without the web, and tell the person what you could not look up.`;
  const what = d.policyId === 'scope.tool_preset' ? "this thread's tool preset" : "this thread's scope";
  return `${d.reason}. This is set by ${what}, so it cannot be approved here and asking for permission will not help. The person can change it in the scope editor (What this thread may use); otherwise carry on without it.`;
}

export interface DecideDeps extends DiskView {
  policy: PolicyEvaluator;
  grants: GrantSource;
  workspaceRoot: string;
  fs?: FsProbe;
  now?: () => number;
}

export function grantInScope(g: GrantLike, scope: DecisionRequest['scope']): boolean {
  switch (g.scope) {
    case 'always':
      return true;
    case 'workspace':
      return g.scopeRef === null || g.scopeRef === scope.workspaceId;
    case 'notebook':
      return !!scope.notebookId && g.scopeRef === scope.notebookId;
    case 'thread':
      return !!scope.threadId && g.scopeRef === scope.threadId;
  }
}

export function grantLive(g: GrantLike, now: number): boolean {
  return g.revokedAt === null && (g.expiresAt === null || Date.parse(g.expiresAt) > now);
}

/**
 * The grant that decides, or undefined. Most specific wins; deny beats allow on a tie. A path rule
 * covers a path the way the disk compares names (pathmatch.ts), so a deny cannot be walked past by
 * typing the folder in other capitals, and an allow reaches no further than the disk would.
 */
export async function pickGrant(
  grants: GrantLike[],
  req: { principal: string; action: string; resource: string; scope: DecisionRequest['scope'] },
  now: number,
  view?: DiskView,
): Promise<GrantLike | undefined> {
  const matching: GrantLike[] = [];
  for (const g of grants) {
    if (
      g.principal === req.principal &&
      grantLive(g, now) &&
      grantInScope(g, req.scope) &&
      matchAction(g.actionPattern, req.action) &&
      (await matchOnDisk(g.resourcePattern, req.resource, g.effect, view))
    )
      matching.push(g);
  }
  matching.sort((a, b) => {
    const s =
      specificity(b.actionPattern) +
      specificity(b.resourcePattern) -
      (specificity(a.actionPattern) + specificity(a.resourcePattern));
    if (s !== 0) return s;
    if (a.effect !== b.effect) return a.effect === 'deny' ? -1 : 1;
    return 0;
  });
  return matching[0];
}

export async function decide(req: DecisionRequest, deps: DecideDeps): Promise<DecisionResult> {
  const now = deps.now?.() ?? Date.now();
  const norm = await normalizeResource(req.resource, {
    workspaceRoot: deps.workspaceRoot,
    ...(deps.fs && { fs: deps.fs }),
  });
  if (!norm.ok) {
    return {
      outcome: 'deny',
      via: 'normalize',
      tier: 'critical',
      resource: req.resource,
      reason: norm.detail,
    };
  }
  const r = norm.resource;
  const pq = {
    principal: req.principal,
    action: req.action,
    resource: r,
    outsideRoot: norm.outsideRoot && !projectCounts(norm.resource, req.project, req.args),
    ...(req.args !== undefined && { args: req.args }),
    // GH1g B17: the call's own thread and notebook, so a policy on them can match.
    ...(req.scope.threadId && { thread: req.scope.threadId }),
    ...(req.scope.notebookId && { notebook: req.scope.notebookId }),
  };

  const forbid = await deps.policy.forbids(pq);
  if (forbid.forbidden) {
    return {
      outcome: 'deny',
      via: 'policy',
      tier: req.toolTier,
      resource: r,
      reason: 'A policy forbids this action',
      ...(!!forbid.policyId && { policyId: forbid.policyId }),
    };
  }

  let tier = req.toolTier;
  tier = deps.policy.relax?.({ ...pq, toolTier: tier, destructive: req.destructive === true }) ?? tier;
  if (req.destructive && tier === 'auto') tier = 'gated'; // floor: destructive is never AUTO
  const escalated = await deps.policy.escalation({
    ...pq,
    automation: req.automation === true,
    tainted: req.tainted === true,
    ...(req.autoReviewed && { autoReviewed: true }),
  });
  if (escalated) tier = maxTier(tier, escalated);

  if (tier === 'auto') return { outcome: 'allow', via: 'auto', tier, resource: r };
  if (tier === 'critical') return { outcome: 'ask', tier, resource: r, suggestions: [] };

  const view: DiskView = {
    ...(deps.platform && { platform: deps.platform }),
    ...(deps.caseProbe && { caseProbe: deps.caseProbe }),
  };
  const g = await pickGrant(
    await deps.grants.forPrincipal(req.principal),
    { ...req, resource: r },
    now,
    view,
  );
  if (g?.effect === 'deny') {
    return {
      outcome: 'deny',
      via: 'grant',
      tier,
      resource: r,
      reason: 'You chose to always deny this',
      grantId: g.id,
    };
  }
  if (g?.effect === 'allow') return { outcome: 'allow', via: 'grant', tier, resource: r, grantId: g.id };

  return {
    outcome: 'ask',
    tier,
    resource: r,
    suggestions: suggestPatterns(r, { workspaceRoot: deps.workspaceRoot }),
  };
}
