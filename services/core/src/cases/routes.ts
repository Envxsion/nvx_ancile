/**
 * ------------------------------------------------------------------
 *  Title    |  SC11: the routes behind "This was wrong"
 *  Ref      |  SC11 · spec DX6-SC11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  File a wrong decision as a case, list the cases, mark
 *           |  one fixed, and export them as red-team fixtures.
 *  How      |  POST /cases, GET /cases, POST /cases/:id/fixed,
 *           |  POST /cases/:id/reopen, GET /cases/export (the shared
 *           |  set, private cases left out). Changes are session-only
 *           |  (localAuth SESSION_WRITES): a script with a key cannot
 *           |  file or close a case. Reads are the paired browser's
 *           |  too (route-classes.ts).
 *  Note     |  Nothing here changes a policy, a grant or a preset.
 * ------------------------------------------------------------------
 */

import { CaseCreate } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { type CaseStore, toFixture } from './store';

export function caseRoutes(store: CaseStore) {
  const r = new Hono<AppEnv>();

  r.get('/cases', async (c) => c.json({ items: await store.list() }));

  // Registered before /cases/:id so "export" is not read as an id.
  r.get('/cases/export', async (c) => c.json({ items: await store.exportSet() }));

  r.get('/cases/:id/export', async (c) => {
    return c.json(toFixture(await store.require(c.req.param('id'))));
  });

  r.post('/cases', async (c) => c.json(await store.create(await body(c, CaseCreate)), 201));
  r.post('/cases/:id/fixed', async (c) => c.json(await store.setFixed(c.req.param('id'), true)));
  r.post('/cases/:id/reopen', async (c) => c.json(await store.setFixed(c.req.param('id'), false)));

  return r;
}
