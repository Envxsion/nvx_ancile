/**
 * ------------------------------------------------------------------
 *  Title    |  The permission gate: its request, its answer and what it
 *           |  is built from
 *  Ref      |  LF1 · moved out of gate.ts unchanged · DESIGN.md §5.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name what every tool call asks the gate (GateRequest),
 *           |  what the gate is (Gate), what it is built from
 *           |  (GateDeps), and the small helpers that name the rung a
 *           |  decision came from.
 *  How      |  Types and four small functions, nothing that decides.
 *           |  gate.ts re-exports Gate, GateRequest, GateAuto,
 *           |  GateAutonomy and FACTCHECK_WEB_TOOL, so importers did
 *           |  not change.
 *  Note     |  Every dependency except the store is optional: a gate
 *           |  without one of them skips that check, as the tests that
 *           |  predate it expect.
 * ------------------------------------------------------------------
 */

import type {
  AutonomyInput,
  AutonomyResolution,
  AutonomyTier,
  AutoRule,
  DecisionRung,
  Tier,
} from '@nvx/contracts';
import type { McpToolGate } from '../mcp/guard';
import type { HarmIntent } from '../safety/harmIntent';
import type { NeedToKnow } from '../safety/needToKnow';
import type { ScopeResolver } from '../scopes';
import type { AutoReview } from './auto';
import type { ShellGrammar } from './auto/grammar';
import type { DecideDeps, DecisionResult, PolicyEvaluator } from './decide';
import type { FixedCheck } from './fixed';
import type { HarmGuard } from './harm';
import type { OutboundGuard } from './outbound';
import type { ProjectFolderFinder } from './project';
import { rungOfDeny } from './rung';
import type { SelfTargets } from './selfguard';
import type { PermissionStore } from './store';
import type { TaintLedger } from './taint';
import type { ZeroTouchHost } from './zeroTouchGate';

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

export type Denied = Extract<DecisionResult, { outcome: 'deny' }>;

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
export function rungOfResult(r: Exclude<DecisionResult, { outcome: 'ask' }>): DecisionRung {
  if (r.outcome === 'deny') return rungOfDeny(r.via, r.policyId);
  if (r.via === 'grant') return 'grant';
  if (r.via === 'review') return 'model';
  return r.rule?.startsWith('readonly.') ? 'allowlist' : 'policy';
}

/** A lazy value, worked out at most once. */
export function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    p ??= f();
    return p;
  };
}

/** SC7: the result with its rung named, so the caller (and the Why view) can say what decided it. */
export function withRung<T extends DecisionResult>(r: T): T {
  if (r.rung) return r;
  return { ...r, rung: r.outcome === 'ask' ? 'policy' : rungOfResult(r) };
}

export const harmCall = (req: GateRequest) => ({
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
export interface TierView {
  res: AutonomyResolution | null;
  autoOn: boolean;
  policy: PolicyEvaluator;
}

export type GateDeps = Omit<DecideDeps, 'grants'> & {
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
  /**
   * AZ1: Undo, for the zero-touch road: can it put a file back, and can a checkpoint be taken (or confirmed) before a
   * step runs. Absent: no, so a delete in Auto is skipped and no unsure step is run on the strength of an Undo.
   */
  undo?: ZeroTouchHost['undo'];
  /** AZ1: the notebook a thread belongs to, for a call that names only its thread (the lab's). */
  notebookOf?: (threadId: string) => Promise<string | null>;
  /** Every notebook's own project folder: another notebook's is closed to an agent, as the data folder is (ownData.ts). */
  notebookFolders?: () => Promise<{ notebookId: string; path: string }[]>;
};
