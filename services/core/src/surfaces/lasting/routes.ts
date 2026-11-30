/**
 * ------------------------------------------------------------------
 *  Title    |  Routes of the schedule and memory cards
 *  Ref      |  roadmap DI1, GU1 · docs/fragments/api/di3f-lasting.md · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Cockpit read what a schedule or memory card
 *           |  shows (worked out here, never in the browser) and send
 *           |  the person's presses: Create, Try it once, Keep, choose
 *           |  which line stays, Undo and Not now.
 *  How      |  GET /surfaces/:id/lasting answers the card. Each press
 *           |  is a POST under /surfaces/:id/ and answers the card as
 *           |  it now stands. A press is the paired browser's alone (a
 *           |  script with the key cannot make a standing rule or write
 *           |  memory for the person): localAuth.ts lists them. The
 *           |  automation is made and removed as that person's own act
 *           |  (ownerOf), as POST and DELETE /automations do.
 *  Note     |  Nothing on a model's path reaches these routes: the
 *           |  model's only call is surface_emit, which stores text.
 * ------------------------------------------------------------------
 */

import { type LastingCard, MemoryChooseRequest, MemoryKeepRequest, ScheduleEdits } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../app';
import { AUTOMATION_OWNER } from '../../automations/runner';
import { body } from '../../http/body';
import { ownerOf } from '../../http/owner';
import { LastingBase, type LastingDeps } from './base';
import { MemoryOps } from './memory';
import { ScheduleOps } from './schedule';

export function lastingRoutes(deps: LastingDeps) {
  const r = new Hono<AppEnv>();
  const base = new LastingBase(deps);
  const sched = new ScheduleOps(base);
  const mem = new MemoryOps(base);

  const cardOf = async (id: string): Promise<LastingCard> => {
    const s = await deps.surfaces.read(id);
    const e = s ? await deps.effects.get(id) : null;
    // A schedule or a memory card; load() says "not found" or "wrong kind" for anything else.
    return s?.kind === 'memory' ? mem.card(id, e) : sched.card(id, e);
  };

  r.get('/surfaces/:id/lasting', async (c) => c.json(await cardOf(c.req.param('id'))));

  // ---- schedule ----
  // The card as the person's edits would make it (the next three runs, the cost): nothing is saved or made.
  r.post('/surfaces/:id/schedule/preview', async (c) => {
    const id = c.req.param('id');
    const edits = await body(c, ScheduleEdits);
    return c.json(await sched.card(id, await deps.effects.get(id), edits));
  });
  r.post('/surfaces/:id/schedule/try', async (c) =>
    c.json(await sched.tryOnce(c.req.param('id'), await body(c, ScheduleEdits))),
  );
  r.post('/surfaces/:id/schedule/create', async (c) =>
    c.json(await sched.create(c.req.param('id'), await body(c, ScheduleEdits), ownerOf(c, AUTOMATION_OWNER))),
  );
  r.post('/surfaces/:id/schedule/undo', async (c) =>
    c.json(await sched.undo(c.req.param('id'), ownerOf(c, AUTOMATION_OWNER))),
  );

  // ---- memory ----
  r.post('/surfaces/:id/memory/keep', async (c) =>
    c.json(await mem.keep(c.req.param('id'), await body(c, MemoryKeepRequest))),
  );
  r.post('/surfaces/:id/memory/choose', async (c) => {
    const req = await body(c, MemoryChooseRequest);
    return c.json(await mem.choose(c.req.param('id'), req.keep === 'new'));
  });
  r.post('/surfaces/:id/memory/undo', async (c) => c.json(await mem.undo(c.req.param('id'))));

  // ---- both ----
  r.post('/surfaces/:id/decline', async (c) => {
    const id = c.req.param('id');
    const s = await deps.surfaces.read(id);
    return c.json(s?.kind === 'memory' ? await mem.decline(id) : await sched.decline(id));
  });

  return r;
}
