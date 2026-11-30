/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: routes
 *  Ref      |  packages/contracts/src/worktrees.ts · DESIGN.md §17
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the Cockpit's finished-run card reads and sends.
 *  How      |  GET /worktrees (a run's, or a project's), GET
 *           |  /worktrees/:id (the card), GET /worktrees/:id/
 *           |  merge-preview[?into=branch] (conflicts and the base
 *           |  check, before anything moves), and POST /worktrees/:id/actions
 *           |  (review, merge, keep, discard, setup), and POST
 *           |  /worktrees/continue-in-copy (a resumed Claude Code
 *           |  session carries on in a copy). The POSTs are the
 *           |  person's own action in the window (a session route, so
 *           |  a script with the install key cannot merge or discard).
 * ------------------------------------------------------------------
 */

import { WorktreeAction, WorktreeContinueRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { WorktreeService } from './service';

export interface WorktreeRouteDeps {
  service: Pick<
    WorktreeService,
    'list' | 'card' | 'act' | 'mergePreview' | 'sharedOffers' | 'continueInCopy'
  >;
}

export function worktreeRoutes(deps: WorktreeRouteDeps) {
  const r = new Hono<AppEnv>();
  const { service } = deps;

  r.get('/worktrees', async (c) => {
    const run = c.req.query('run_id');
    const project = c.req.query('project');
    return c.json({
      items: await service.list({ ...(run && { run }), ...(project && { project }) }),
      next_cursor: null,
      // RP2c: a resumed Claude Code session sharing its folder with a live run is offered a copy.
      shared: run ? await service.sharedOffers(run) : [],
    });
  });

  r.post('/worktrees/continue-in-copy', async (c) => {
    const { run_id } = await body(c, WorktreeContinueRequest);
    return c.json(await service.continueInCopy(run_id));
  });

  r.get('/worktrees/:id', async (c) => c.json(await service.card(c.req.param('id'))));

  r.get('/worktrees/:id/merge-preview', async (c) =>
    c.json(await service.mergePreview(c.req.param('id'), c.req.query('into') || undefined)),
  );

  r.post('/worktrees/:id/actions', async (c) => {
    const action = await body(c, WorktreeAction);
    return c.json(await service.act(c.req.param('id'), action));
  });

  return r;
}
