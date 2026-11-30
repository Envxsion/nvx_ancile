/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything routes
 *  Ref      |  ROADMAP.md RL1 section 3.5 · docs/api.md (Runs)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /runs/stop-all: what a press would stop (counts).
 *           |  POST /runs/stop-all: stop it all. POST /automations/resume:
 *           |  your own automations run again.
 *  How      |  Stop is open to a script holding the install key: it only
 *           |  ever narrows what runs, and a panic button that works from
 *           |  the browser alone is worse. The call is logged with who made
 *           |  it. Resume lets unattended work start, so it is the paired
 *           |  browser's alone (/automations is a session path).
 *  Note     |  Mount before the routes that take /runs/:id.
 * ------------------------------------------------------------------
 */

import { StopAllPreview, StopAllResult } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import type { StopAll } from './stop-all';

export function stopAllRoutes(deps: { stopAll: Pick<StopAll, 'preview' | 'stopAll' | 'resume'> }) {
  const r = new Hono<AppEnv>();

  r.get('/runs/stop-all', async (c) => c.json(StopAllPreview.parse(await deps.stopAll.preview())));

  r.post('/runs/stop-all', async (c) => {
    const principal = c.get('principal');
    const result = await deps.stopAll.stopAll({
      ...(typeof principal === 'string' && { principal }),
      via: c.get('owner') ? 'browser' : 'key',
    });
    return c.json(StopAllResult.parse(result));
  });

  r.post('/automations/resume', async (c) => {
    await deps.stopAll.resume();
    return c.json({ automations_held: false });
  });

  return r;
}
