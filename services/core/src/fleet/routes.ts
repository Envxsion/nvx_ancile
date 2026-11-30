/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: routes
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts · docs/api.md (Fleet)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /fleet/board: the four columns for the viewer.
 *           |  POST /fleet/dismiss and /fleet/restore: Ended for the
 *           |  viewer alone, and its undo.
 *  How      |  The viewer is the request's principal. Answering an
 *           |  approval or a question from the board is not a route
 *           |  here: the board's cards call POST /approvals/:id and
 *           |  POST /surfaces/:id/answer, the routes the thread uses,
 *           |  so the same checks decide.
 * ------------------------------------------------------------------
 */

import { FleetBoard, FleetDismiss, FleetDismissResult, FleetQuery } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { FleetService } from './service';

export interface FleetRouteDeps {
  service: Pick<FleetService, 'board' | 'dismiss' | 'restore'>;
}

/** Who is asking: the principal's user id (the one owner in the free build). */
const viewerOf = (c: { get(k: 'principal'): { userId: string } | undefined }): string =>
  c.get('principal')?.userId ?? 'owner';

export function fleetRoutes(deps: FleetRouteDeps) {
  const r = new Hono<AppEnv>();
  const { service } = deps;

  r.get('/fleet/board', async (c) => {
    const q = FleetQuery.safeParse(c.req.query());
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'The query is not valid');
    return c.json(FleetBoard.parse(await service.board(viewerOf(c), q.data)));
  });

  r.post('/fleet/dismiss', async (c) => {
    const { run_ids } = await body(c, FleetDismiss);
    return c.json(FleetDismissResult.parse(await service.dismiss(viewerOf(c), run_ids)));
  });

  r.post('/fleet/restore', async (c) => {
    const { run_ids } = await body(c, FleetDismiss);
    await service.restore(viewerOf(c), run_ids);
    return c.json({ restored: run_ids });
  });

  return r;
}
