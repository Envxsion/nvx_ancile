/**
 * ------------------------------------------------------------------
 *  Title    |  /models/jobs
 *  Ref      |  SK1 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read and change the model each background job uses,
 *           |  for Settings › Models › Background jobs.
 *  How      |  GET /models/jobs answers every job with its choice,
 *           |  what it uses now and why, and what can be picked.
 *           |  PUT /models/jobs/:id takes `{ value }` (auto,
 *           |  tier:<tier>, model:<id> or route:<id>).
 *  Note     |  Changes are recorded and can be undone, like any held
 *           |  setting (preferences/held.ts). No key is in an answer.
 * ------------------------------------------------------------------
 */

import { PutJobChoice } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { type JobsDeps, jobsStatus } from './status';

export function jobRoutes(deps: JobsDeps) {
  const r = new Hono<AppEnv>();
  r.get('/models/jobs', async (c) => c.json(await jobsStatus(deps)));
  r.put('/models/jobs/:id', async (c) => {
    const { value } = await body(c, PutJobChoice);
    await deps.store.set(c.req.param('id'), value);
    return c.json(await jobsStatus(deps));
  });
  return r;
}
