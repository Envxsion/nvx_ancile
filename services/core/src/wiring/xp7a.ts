/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: A2UI from outside (XP7a)
 *  Ref      |  XP7 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold what surfaces need so that A2UI from outside is
 *           |  reached from the real app: the service that keeps and
 *           |  places it, and the step the tool registry runs after an
 *           |  MCP tool so a result that is A2UI is drawn in the
 *           |  thread in place of its raw JSON.
 *  How      |  wireXp7a() is called from wireDi3's build(), the one
 *           |  place main.ts already reaches for surfaces, so main.ts
 *           |  does not change. It makes the OutsideSurfaces service
 *           |  over the surface service and the thread repository,
 *           |  registers its after-tool step, and hands the service
 *           |  back for the routes.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { OutsideSurfaces } from '../surfaces/a2ui/inbound';
import type { SurfaceService } from '../surfaces/ask';
import { PgThreadRepo } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';

export function wireXp7a(d: { sql: Sql; tools: ToolRegistry; service: SurfaceService }): OutsideSurfaces {
  const outside = new OutsideSurfaces({
    service: d.service,
    threads: new PgThreadRepo(d.sql),
    tools: d.tools,
  });
  d.tools.addAfter(outside.afterToolResult);
  return outside;
}
