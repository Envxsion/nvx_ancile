/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the agents board (AB1)
 *  Ref      |  roadmap AB1 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one call main.ts makes for the agents board: the
 *           |  sources (the run ledger, the approvals, the questions
 *           |  that wait, the worktree runs that wait for a decision),
 *           |  the viewers' dismissals, the routes, and the watcher
 *           |  that tells the desktop when a run starts needing you,
 *           |  and the engine sessions that are open and waiting for
 *           |  the person's next message (AB1b).
 *  How      |  wireAb1() builds each part over what Core already has
 *           |  and returns the routes. Nothing here polls: the board is
 *           |  read when asked, and the watcher listens for the bus's
 *           |  `run.ledger.changed`.
 * ------------------------------------------------------------------
 */

import type { Approval } from '@nvx/contracts';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { MessageBus } from '../events/bus';
import { pendingMerges } from '../fleet/merges';
import { watchNeedsYou } from '../fleet/notify';
import { PgFleetSource } from '../fleet/pg';
import { fleetRoutes } from '../fleet/routes';
import { FleetService } from '../fleet/service';
import { forwardSessions, openSession } from '../fleet/sessions';
import { PgFleetStore } from '../fleet/store';
import { keepsLocal, type ScopeResolver } from '../scopes';
import { PgSurfaceStore } from '../surfaces/store';
import { worktrees } from './rp2a';

export interface Ab1Deps {
  sql: Sql;
  owner: { workspaceId: string };
  /** The approvals store: what waits for an answer, any run. */
  permissions: { pendingApprovals(): Promise<Approval[]> };
  scopes: ScopeResolver;
  events: Pick<MessageBus, 'listen' | 'publishMessage'>;
  desktop: { needsYou(n: { id: string; title: string; body: string | null; href: string }): Promise<void> };
}

/** What main.ts calls (one line there). Returns the board's routes. */
export function wireAb1(d: Ab1Deps): Hono<AppEnv> {
  const surfaces = new PgSurfaceStore(d.sql);
  const merges = pendingMerges({
    // The worktree service is bound after this is made; ask for it at each read.
    get store() {
      return worktrees.service.store;
    },
    get deps() {
      return worktrees.service.deps;
    },
    changesOf: (rec) => worktrees.service.changesOf(rec),
  });
  const service = new FleetService({
    sources: new PgFleetSource({
      sql: d.sql,
      workspaceId: d.owner.workspaceId,
      approvals: () => d.permissions.pendingApprovals(),
      questions: async () =>
        (await surfaces.waiting()).map((s) => ({
          id: s.id,
          run_id: s.run_id,
          thread_id: s.thread_id,
          ask: String((s.spec as { ask?: unknown }).ask ?? '').slice(0, 400),
          deadline: s.deadline,
        })),
      merges: () => merges().catch(() => []),
      sessions: () => openSession.list(),
      isPrivate: async (ref) => keepsLocal(await d.scopes.effective(ref)),
    }),
    store: new PgFleetStore(d.sql, d.owner.workspaceId),
  });
  watchNeedsYou({ bus: d.events, service, desktop: d.desktop });
  // An engine session going idle or closing tells the board to read again (the bus topic, not a timer).
  forwardSessions(d.events);
  return fleetRoutes({ service });
}
