/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: surface views (DI3 part B)
 *  Ref      |  DI1, GU3 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the view registry and service once, register the
 *           |  views DI3b ships, and hand the surface wiring (di3.ts)
 *           |  the service to give the tool and the routes to mount.
 *  How      |  wireViews() is called from di3.ts's build(): it makes the
 *           |  registry, registers every built-in view with its query
 *           |  (a def with no query throws at start-up), and returns the
 *           |  ViewService plus a function that makes the routes once
 *           |  the surface service exists. A feature that wants its own
 *           |  view adds one line to registerBuiltinViews (or, for an
 *           |  extension, calls registry.register).
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { SurfaceService } from '../surfaces/ask';
import { registerBuiltinViews } from '../surfaces/views';
import { ViewRegistry } from '../surfaces/views/registry';
import { viewRoutes } from '../surfaces/views/routes';
import { ViewService } from '../surfaces/views/service';

export function wireViews(d: {
  sql: Sql;
  workspaceId: string;
  keepsLocal(scope: { threadId: string | null; notebookId: string | null }): Promise<boolean>;
}) {
  const registry = new ViewRegistry();
  registerBuiltinViews(registry);
  const views = new ViewService({
    registry,
    sql: d.sql,
    workspaceId: d.workspaceId,
    keepsLocal: d.keepsLocal,
  });
  return { views, registry, routes: (service: SurfaceService) => viewRoutes({ views, service }) };
}
