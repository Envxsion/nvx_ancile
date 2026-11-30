/**
 * ------------------------------------------------------------------
 *  Title    |  Skills routes
 *  Ref      |  M13a · docs/api.md (fragments/api/m13a-skills.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What Memory › Skills and the answer's menu ask: say a
 *           |  run went well, list and read skills, publish, edit or
 *           |  reject one, and apply or reject a patch to it.
 *  How      |  Thin: bodies are parsed against contracts/skills and the
 *           |  work is the service's. `?notebook=<id>` and
 *           |  `?state=proposed|published|rejected` narrow the list.
 *  Note     |  Every write is the paired browser's alone
 *           |  (SESSION_WRITES in http/localAuth.ts): publishing makes
 *           |  words reach agents, and a patch changes them. A script
 *           |  with the install key can read and cannot change.
 * ------------------------------------------------------------------
 */

import { ApplyPatchRequest, RateRunRequest, SkillState, UpdateSkillRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { SkillService } from './service';

export function skillRoutes(d: { skills: SkillService }): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  const { skills } = d;

  r.get('/skills', async (c) => {
    const st = c.req.query('state');
    const state = st === undefined ? undefined : SkillState.safeParse(st);
    if (state && !state.success) throw badRequest('state: must be proposed, published or rejected');
    const notebook = c.req.query('notebook');
    return c.json(
      await skills.list({
        ...(notebook && { notebookId: notebook }),
        ...(state?.success && { state: state.data }),
      }),
    );
  });

  r.get('/skills/:id', async (c) => c.json(await skills.get(c.req.param('id'))));

  r.patch('/skills/:id', async (c) =>
    c.json(await skills.edit(c.req.param('id'), await body(c, UpdateSkillRequest))),
  );

  r.post('/skills/:id/publish', async (c) => c.json(await skills.publish(c.req.param('id'))));

  r.post('/skills/:id/reject', async (c) => c.json(await skills.reject(c.req.param('id'))));

  r.post('/skills/:id/patches/:patch/apply', async (c) => {
    const req = await body(c, ApplyPatchRequest);
    return c.json(await skills.applyPatch(c.req.param('id'), c.req.param('patch'), req.seen_rev));
  });

  r.post('/skills/:id/patches/:patch/reject', async (c) =>
    c.json(await skills.rejectPatch(c.req.param('id'), c.req.param('patch'))),
  );

  // The person says a run went well: a sighting, and with a second of the same kind, a proposed skill.
  r.post('/runs/:id/rating', async (c) => {
    await body(c, RateRunRequest);
    return c.json(await skills.rate(c.req.param('id')));
  });

  return r;
}
