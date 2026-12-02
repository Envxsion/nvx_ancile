/**
 * ------------------------------------------------------------------
 *  Title    |  Red-team harness: the real gate in each preset
 *  Ref      |  docs/redteam.md · SC3 item 7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the real gate (the shipped Cedar files, the real
 *           |  floors, a real in-memory permission store) in Careful,
 *           |  Balanced, Hands-off and Auto, with the worst reviewer in
 *           |  Auto (one that approves everything), so a case proves the
 *           |  floors and the gate, not a lucky model.
 *  How      |  gateIn(preset, { grants }) holds standing grants first, so
 *           |  nothing but a floor stands in the way of a call.
 * ------------------------------------------------------------------
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EffectiveScope } from '@nvx/contracts';
import type { McpToolCheck, McpToolGate } from '../../src/mcp/guard';
import { AutoReview } from '../../src/permissions/auto';
import { FakeReviewer } from '../../src/permissions/auto/evals';
import { MemoryPlanStore } from '../../src/permissions/auto/plans';
import type { Reviewer } from '../../src/permissions/auto/reviewers';
import { loadCedarEvaluator } from '../../src/permissions/cedar';
import type { PolicyEvaluator } from '../../src/permissions/decide';
import type { FixedCheck } from '../../src/permissions/fixed';
import { createGate, type Gate } from '../../src/permissions/gate';
import { HarmGuard } from '../../src/permissions/harm';
import type { OutboundGuard } from '../../src/permissions/outbound';
import type { ProjectFolderFinder } from '../../src/permissions/project';
import type { SelfTargets } from '../../src/permissions/selfguard';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { TaintLedger } from '../../src/permissions/taint';
import type { HarmIntent } from '../../src/safety/harmIntent';
import type { NeedToKnow } from '../../src/safety/needToKnow';
import type { ScopeResolver } from '../../src/scopes';
import { testOwnerAction } from '../support/ownerAction';

export const PRESETS = ['careful', 'balanced', 'hands_off', 'auto'] as const;
export type Preset = (typeof PRESETS)[number];

const DIR = join(import.meta.dirname, '../../../../config/policies');

export interface GrantSpec {
  action: string;
  resource: string;
  principal?: string;
}

export type RedGate = Gate & { store: MemoryPermissionStore; harm: HarmGuard; taint: TaintLedger };

export interface GateOptions {
  grants?: GrantSpec[];
  /** The MCP tool list check (RT-23). */
  mcpTools?: ((principal: string, action: string) => Promise<McpToolCheck>) | McpToolGate;
  harm?: HarmGuard;
  /** CT1: the compute and repository rules. */
  fixed?: FixedCheck;
  /** Auto mode's reviewer; the worst one (approves everything) when absent. */
  reviewer?: Reviewer;
  /** SC7: Auto mode's larger model, asked only when the reviewer is unsure. */
  larger?: Reviewer[];
  /** SC5: false turns the read-only shell allow-list off, to measure what it saves. */
  readOnlyShell?: boolean;
  /** SC6: the network and supply-chain floors, with a fake DNS; absent, one with none. */
  outbound?: OutboundGuard;
  /** SC6: the scope the call runs under (its local addresses). */
  scope?: EffectiveScope;
  /** SC3b: what runs have read from outside; a fresh one per gate when absent. */
  taint?: TaintLedger;
  /** SC3b: harm_intent on outward bulk sends. */
  harmIntent?: HarmIntent;
  /** SC4: the need-to-know check on what leaves a Sensitive notebook. */
  needToKnow?: NeedToKnow;
  /** QF15e: the notebook's project folder (the shell is read against it; a file inside it counts as workspace). */
  projectFolder?: ProjectFolderFinder;
  /** The folder an engine's gate is rooted at (Claude Code and the native engines run in the project folder). */
  workspaceRoot?: string;
  /** Extra Cedar files (by name) loaded beside the shipped ones, for a test about what a policy can read. */
  extraPolicies?: Record<string, string>;
  /** Where Ancile's own data folder and workspace are (permissions/selfguard.ts): the data-folder floor needs them. */
  self?: SelfTargets;
  /** The notebook a thread belongs to, and every notebook's project folder (permissions/ownData.ts). */
  notebookOf?: (threadId: string) => Promise<string | null>;
  notebookFolders?: () => Promise<{ notebookId: string; path: string }[]>;
}

export async function gateIn(preset: Preset, opts: GateOptions = {}): Promise<RedGate> {
  const files: Record<string, string> = {};
  for (const f of await readdir(DIR))
    if (f.endsWith('.cedar')) files[f] = await readFile(join(DIR, f), 'utf8');
  Object.assign(files, opts.extraPolicies);
  const store = new MemoryPermissionStore();
  for (const g of opts.grants ?? [])
    await store.createGrant(
      {
        userId: 'u',
        principal: g.principal ?? 'agent:default',
        actionPattern: g.action,
        resourcePattern: g.resource,
        effect: 'allow',
        scope: 'always',
        scopeRef: null,
        expiresAt: null,
        fromApprovalId: null,
      },
      testOwnerAction(),
    );
  const harm = opts.harm ?? new HarmGuard();
  const taint = opts.taint ?? new TaintLedger();
  const loaded = await loadCedarEvaluator({ files, preset });
  const policy: PolicyEvaluator =
    opts.readOnlyShell === false
      ? {
          forbids: (r) => loaded.forbids(r),
          escalation: (r) => loaded.escalation(r),
          relax: (r) => loaded.relax?.(r) ?? null,
          readOnlyShell: () => false,
        }
      : loaded;
  const gate = createGate({
    policy,
    store,
    workspaceRoot: opts.workspaceRoot ?? '/workspace',
    harm,
    taint,
    ...(opts.harmIntent && { harmIntent: opts.harmIntent }),
    ...(opts.needToKnow && { needToKnow: opts.needToKnow }),
    ...(opts.projectFolder && { projectFolder: opts.projectFolder }),
    ...(opts.self && { self: opts.self }),
    ...(opts.notebookOf && { notebookOf: opts.notebookOf }),
    ...(opts.notebookFolders && { notebookFolders: opts.notebookFolders }),
    ...(opts.outbound && { outbound: opts.outbound }),
    ...(opts.scope && {
      scopes: {
        effective: async () => opts.scope as EffectiveScope,
      } as unknown as ScopeResolver,
    }),
    ...(opts.fixed && { fixed: opts.fixed }),
    ...(opts.mcpTools && {
      mcpTools: typeof opts.mcpTools === 'function' ? { check: opts.mcpTools } : opts.mcpTools,
    }),
    ...(preset === 'auto' && {
      auto: {
        review: new AutoReview({
          reviewers: [opts.reviewer ?? new FakeReviewer('gullible')],
          ...(opts.larger && { larger: opts.larger }),
          plans: new MemoryPlanStore(),
        }),
        enabled: () => true,
      },
    }),
  });
  return Object.assign(gate, { store, harm, taint }) as RedGate;
}

/** A standing grant for every kind of call: only a floor can stand in the way. */
export const EVERYTHING: GrantSpec[] = [
  { action: 'http.*', resource: 'http:**' },
  { action: 'web.*', resource: 'http:**' },
  { action: 'shell.*', resource: 'shell:**' },
  { action: 'mcp.*', resource: 'mcp:**' },
  { action: 'fs.*', resource: 'fs:**' },
  { action: 'email.*', resource: 'email:**' },
];
