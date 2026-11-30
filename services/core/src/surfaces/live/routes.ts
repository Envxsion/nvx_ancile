/**
 * ------------------------------------------------------------------
 *  Title    |  Surface routes for plan and changes
 *  Ref      |  roadmap DI1, GU1 (DI3e) · docs/api.md (Surfaces)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Cockpit read a drawn plan or changes surface as
 *           |  it is now, open one file's diff, and take the person's
 *           |  own presses on a plan (skip a step, stop the run).
 *  How      |  GET /surfaces/:id/live answers `PlanLive` or
 *           |  `ChangesLive` with the same A2UI `updateDataModel`
 *           |  message the Cockpit's processor takes (`messages`), so
 *           |  the surface is kept live through the wire DI3a built.
 *           |  GET /surfaces/:id/diff?path= answers one file's diff.
 *           |  POST /surfaces/:id/plan/skip and /plan/stop take
 *           |  `{ step }` and are the paired browser's alone. Merge,
 *           |  Keep, Discard and Undo are not here: they are
 *           |  POST /worktrees/:id/actions and POST /runs/:id/undo,
 *           |  the systems' own routes.
 * ------------------------------------------------------------------
 */

import { AncileError, PlanPress, SURFACE_ID, type Surface, updateDataModel } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../app';
import { body } from '../../http/body';
import { surfaceNotFound } from '../errors';
import type { SurfaceStore } from '../store';
import type { ChangesService } from './changes';
import type { PlanService } from './plan';

const noLive = () =>
  new AncileError({
    code: 'surface.no_live',
    title: 'That surface has nothing live to read',
    hint: 'Only a plan and the changes of a run are kept up to date. Read the surface itself.',
    status: 404,
    errorClass: 'permanent',
  });

const noDiff = () =>
  new AncileError({
    code: 'surface.diff_not_found',
    title: 'That file is not in the list of changes',
    hint: 'The run may have changed it back, or the folder may be gone. Look at the list again.',
    status: 404,
    errorClass: 'permanent',
  });

export function liveRoutes(deps: {
  surfaces: SurfaceStore;
  workspaceId: string;
  plan: PlanService;
  changes: ChangesService;
}) {
  const r = new Hono<AppEnv>();
  const find = async (id: string): Promise<Surface> => {
    const s = SURFACE_ID.test(id) ? await deps.surfaces.get(id, deps.workspaceId) : null;
    if (!s) throw surfaceNotFound();
    return s;
  };

  r.get('/surfaces/:id/live', async (c) => {
    const s = await find(c.req.param('id'));
    if (s.kind === 'plan') {
      const live = await deps.plan.live(s);
      return c.json({ live, messages: [updateDataModel(s.id, '/live', live)] });
    }
    if (s.kind === 'changes') {
      const live = await deps.changes.live(s);
      return c.json({ live, messages: [updateDataModel(s.id, '/live', live)] });
    }
    throw noLive();
  });

  r.get('/surfaces/:id/diff', async (c) => {
    const s = await find(c.req.param('id'));
    if (s.kind !== 'changes') throw noLive();
    const path = c.req.query('path') ?? '';
    const d = path ? await deps.changes.diff(s, path) : null;
    if (!d) throw noDiff();
    return c.json(d);
  });

  r.post('/surfaces/:id/plan/skip', async (c) => {
    const { step } = await body(c, PlanPress);
    const live = await deps.plan.skip((await find(c.req.param('id'))).id, step);
    return c.json({ live, messages: [updateDataModel(c.req.param('id'), '/live', live)] });
  });

  r.post('/surfaces/:id/plan/stop', async (c) => {
    const { step } = await body(c, PlanPress);
    const live = await deps.plan.stop((await find(c.req.param('id'))).id, step);
    return c.json({ live, messages: [updateDataModel(c.req.param('id'), '/live', live)] });
  });

  return r;
}
