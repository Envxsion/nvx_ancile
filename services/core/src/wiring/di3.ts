/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: surfaces (DI3 part A)
 *  Ref      |  DI1, GU1 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one call main.ts makes for surfaces: the store,
 *           |  the service, the surface_emit tool and the routes.
 *  How      |  wireDi3() builds the service over the database with the
 *           |  things it needs from the rest of Core (the autonomy
 *           |  tier, the scope's privacy, the run's taint, open
 *           |  approvals, waking a run), registers surface_emit behind
 *           |  the same override config/tools.yaml gives every tool
 *           |  (`tools.surface.emit`), binds the runs the approvals'
 *           |  reconcile pass must leave alone while they wait on a
 *           |  question, puts the clock back on questions that were
 *           |  waiting when Core stopped, and returns the routes.
 *           |  newHeldRuns() and unlessHeld() are the two small pieces
 *           |  main.ts needs earlier, where the reconcile pass is made.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { keepsLocal, type ScopeResolver } from '../scopes';
import { HeldRuns, type SurfaceDeps, SurfaceService } from '../surfaces/ask';
import { surfaceRoutes } from '../surfaces/routes';
import { PgSurfaceStore } from '../surfaces/store';
import { surfaceTool } from '../surfaces/tool';
import { overrideFor, type ToolOverride, type ToolRegistry } from '../tools/registry';
import { wireCards } from './cmp1';
import { wireViews } from './di3b';
import { bindKeystoneSurfaces, bindKeystoneViews, viewHostFrom } from './di3c';
import { wireDi3e } from './di3e';
import { wireDi3f } from './di3f';
import { lookupHost, registerLookups } from './k5';
import { wireXp7a } from './xp7a';

export const newHeldRuns = (approvalTtlMs?: number, gate?: NonNullable<SurfaceDeps['gate']>) =>
  new HeldRuns(approvalTtlMs, gate);

/** A worker whose resume is skipped for a run that is waiting on an open question. */
export function unlessHeld<W extends { resume(id: string, cp?: unknown): Promise<boolean> }>(
  worker: W,
  held: HeldRuns,
): Pick<W, 'resume'> {
  return { resume: async (id, cp) => ((await held.has(id)) ? false : worker.resume(id, cp)) };
}

interface Di3Deps {
  sql: Sql;
  tools: ToolRegistry;
  scopes: ScopeResolver;
  owner: { workspaceId: string };
  autonomy: {
    for(i: { threadId: string | null; notebookId: string | null; private: boolean }): {
      tier: 'manual' | 'balanced' | 'auto';
    };
  };
  permissions: { pendingApprovals(): Promise<{ thread_id: string | null }[]> };
  worker: { resume(id: string): Promise<boolean>; cancel?(id: string): Promise<unknown> };
  taintLedger: { state(ref: { runId: string | null; threadId?: string | null }): Promise<unknown> };
  heldRuns: HeldRuns;
  config: { tools?: { tools?: Record<string, Record<string, ToolOverride>> } | null } | null;
}

/** What main.ts calls, in this order (one line there, so main.ts stays small). */
export const wireDi3 = (
  sql: Di3Deps['sql'],
  tools: Di3Deps['tools'],
  scopes: Di3Deps['scopes'],
  owner: Di3Deps['owner'],
  autonomy: Di3Deps['autonomy'],
  permissions: Di3Deps['permissions'],
  worker: Di3Deps['worker'],
  taintLedger: Di3Deps['taintLedger'],
  heldRuns: Di3Deps['heldRuns'],
  config: Di3Deps['config'],
) => build({ sql, tools, scopes, owner, autonomy, permissions, worker, taintLedger, heldRuns, config });

function build(d: Di3Deps) {
  const priv = async (s: { threadId: string | null; notebookId: string | null }) =>
    keepsLocal(await d.scopes.effective(s));
  const kit = wireViews({ sql: d.sql, workspaceId: d.owner.workspaceId, keepsLocal: priv }); // DI3b: the views
  const store = new PgSurfaceStore(d.sql);
  const live = wireDi3e({
    sql: d.sql,
    owner: d.owner,
    surfaces: store,
    ...(d.worker.cancel && { cancel: (id: string) => d.worker.cancel?.(id) as Promise<unknown> }),
  }); // DI3e: plan and changes
  const service = new SurfaceService({
    views: kit.views,
    store,
    workspaceId: d.owner.workspaceId,
    keepsLocal: priv,
    tier: async (s) => d.autonomy.for({ ...s, private: await priv(s).catch(() => true) }).tier,
    tainted: async (r) => (await d.taintLedger.state(r)) !== null,
    openApproval: async (threadId) =>
      (await d.permissions.pendingApprovals()).some((a) => a.thread_id === threadId),
    resume: (runId) => d.worker.resume(runId),
    ...(d.heldRuns.approvalTtlMs !== undefined && { approvalTtlMs: d.heldRuns.approvalTtlMs }),
  });
  // CMP1: the tool is built for the person's choice of cards and built again when it changes (wiring/cmp1.ts).
  wireCards({
    sql: d.sql,
    tools: d.tools,
    make: (mode, canvas) => surfaceTool(service, live.hooks, mode, canvas),
    override: overrideFor(d.config?.tools?.tools ?? undefined, 'surface.emit'),
  });
  d.heldRuns.bind(service);
  if (d.heldRuns.gate) service.bindGate(d.heldRuns.gate); // a press on an action card is decided at the real gate
  void service.start().catch(() => undefined);
  bindKeystoneSurfaces(service); // DI3c: the bar may add a surface to its words (wiring/di3c.ts)
  registerLookups(kit.registry); // K5: the weather is a view too
  bindKeystoneViews(lookupHost(viewHostFrom(kit.registry, service), kit.registry, service)); // DI3c + K5: the bar draws a view with no model
  return [
    // XP7a: A2UI from outside (a file, an MCP result), kept and drawn in the thread.
    surfaceRoutes({ service, outside: wireXp7a({ sql: d.sql, tools: d.tools, service }) }),
    live.routes, // DI3e: the plan and changes
    wireDi3f(d.sql, service), // DI3f (wiring/di3f.ts): the schedule and memory cards
    kit.routes(service), // DI3b: the views
  ];
}
