/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the schedule and memory surfaces (DI3f)
 *  Ref      |  DI1, GU1 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the routes of the two kinds that make things that
 *           |  last (an automation, a line of memory), over the same
 *           |  surface service the rest of the surfaces use.
 *  How      |  wireDi3f() is called from wireDi3 (wiring/di3.ts), which
 *           |  main.ts already calls, so main.ts has no new line. It
 *           |  makes the effects store, a notebook lookup straight from
 *           |  the notebooks table, and the usage source for the cost;
 *           |  the automations and the memory module reach the routes
 *           |  through the hub, which automationRoutes() and
 *           |  memoryRoutes() fill as Core builds them.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { SurfaceService } from '../surfaces/ask';
import { lastingHub } from '../surfaces/lasting/ports';
import { lastingRoutes } from '../surfaces/lasting/routes';
import { PgEffectStore } from '../surfaces/lasting/store';
import { PgUsageSource } from '../usage/report';

export function wireDi3f(sql: Sql, service: SurfaceService) {
  return lastingRoutes({
    surfaces: service,
    effects: new PgEffectStore(sql),
    hub: lastingHub,
    usage: new PgUsageSource(sql),
    notebook: async (id) => {
      const rows = await sql<{ id: string; slug: string; title: string }[]>`
        select id, slug, title from core.notebooks where id = ${id} and workspace_id = ${service.deps.workspaceId}`;
      return rows[0] ?? null;
    },
  });
}
