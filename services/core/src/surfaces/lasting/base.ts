/**
 * ------------------------------------------------------------------
 *  Title    |  What the schedule and memory cards share
 *  Ref      |  roadmap DI1, GU1 · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the surface a press is about, hold the press to
 *           |  the permission gate, and keep the record of what it
 *           |  made, in one place for both kinds.
 *  How      |  load() answers the stored surface of the right kind (or
 *           |  says why not). allow() asks the gate on the real
 *           |  arguments with the run's own taint. The press is the
 *           |  person's yes, so a plain ask goes through (the route is
 *           |  the paired browser's, as POST /automations is); a deny, a
 *           |  floor, or an ask a protective rule raised (taint, need to
 *           |  know, harm) stops it, with the gate's reason. Nothing
 *           |  here makes anything: the kinds' own code does, through the
 *           |  automations and the memory module.
 *  Note     |  A press is the paired browser's alone (localAuth.ts).
 * ------------------------------------------------------------------
 */

import type { Surface } from '@nvx/contracts';
import type { NotebookInfo } from '../../memory/service';
import type { SurfaceService } from '../ask';
import { surfaceNotFound } from '../errors';
import { lastingNotReady, lastingRefused, lastingWrongKind } from './errors';
import type { LastingHub } from './ports';
import type { EffectStore } from './store';

export interface LastingDeps {
  surfaces: SurfaceService;
  effects: EffectStore;
  hub: LastingHub;
  /** The notebook a surface was made in: its title and the slug of its memory file. */
  notebook(id: string): Promise<NotebookInfo | null>;
  /** Usage rows for the likely cost of one run. */
  usage?: { rows(q: UsageQueryLike): Promise<UsageRowLike[]> };
  now?: () => Date;
}

export interface UsageQueryLike {
  workspaceId: string;
  tz: string;
  bucket: 'hour' | 'day';
  from: Date;
  to: Date;
}
export interface UsageRowLike {
  model_id: string | null;
  cost_usd: number;
  answers: number;
}

export class LastingBase {
  constructor(readonly deps: LastingDeps) {}

  now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  /** The stored surface, if it is a surface of `kind`. */
  async load(id: string, kind: 'schedule' | 'memory'): Promise<Surface> {
    const s = await this.deps.surfaces.read(id);
    if (!s) throw surfaceNotFound();
    if (s.kind !== kind) throw lastingWrongKind(kind === 'schedule' ? 'schedule' : 'memory');
    return s;
  }

  /**
   * The gate's answer on this press, on its real arguments. The press is the person's yes, so a call the gate would only
   * ask about is allowed; a refusal, a floor or a critical ask stops it and says why.
   */
  async allow(
    s: Surface,
    what: 'schedule.create' | 'memory.keep',
    args: Record<string, unknown>,
  ): Promise<void> {
    const svc = this.deps.surfaces;
    const gate = svc.deps.gate;
    if (!gate) throw lastingNotReady('The permission gate');
    const who = svc.deps.principal ?? { userId: 'owner', principal: 'person:owner' };
    const d = await gate.check({
      ...who,
      action: 'surface.press.write',
      resource: `surface:thread/${s.thread_id ?? 'none'}/${what}`,
      toolTier: 'gated',
      destructive: false,
      scope: { threadId: s.thread_id, notebookId: s.notebook_id, workspaceId: svc.deps.workspaceId },
      runId: s.run_id,
      traceId: `lasting_${s.id}`,
      tool: 'surface_press',
      args,
    });
    if (d.outcome === 'deny') throw lastingRefused(d.reason);
    // A plain ask is what the press answers. An ask a protective rule raised (taint, need to know, harm) wants its own
    // prompt, which this button is not, so it stops here and says why.
    if (d.outcome === 'ask' && d.rule)
      throw lastingRefused(d.reason ?? 'NVX Ancile needs your approval in its permission prompt first.');
  }
}
