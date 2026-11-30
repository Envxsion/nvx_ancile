/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: routes
 *  Ref      |  ROADMAP.md CC5 · docs/fragments/api/cc5-handoff-packs.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The thread menu's "Write a handoff" and the panel's
 *           |  list, read, delete and load, over HTTP.
 *  How      |  GET and POST /threads/:id/handoff-packs list and write.
 *           |  GET and DELETE /handoff-packs/:id read and drop one.
 *           |  POST /handoff-packs/:id/load starts a new thread from
 *           |  it, or readies it for Claude Code's next turn.
 *  Note     |  All of it is the paired browser's alone
 *           |  (http/localAuth.ts): a pack holds words from a thread
 *           |  and loading one sends them to a model or engine. A
 *           |  pack loaded after the repository moved on is a 409
 *           |  that lists the commits.
 * ------------------------------------------------------------------
 */

import { LoadPackRequest, WritePackRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { HandoffService } from './service';

export interface HandoffRouteDeps {
  service: HandoffService;
  workspaceId: string;
}

export function handoffRoutes(deps: HandoffRouteDeps) {
  const r = new Hono<AppEnv>();
  const s = deps.service;

  r.get('/threads/:id/handoff-packs', async (c) => c.json(await s.list(c.req.param('id'))));

  r.post('/threads/:id/handoff-packs', async (c) => {
    const req = await body(c, WritePackRequest);
    return c.json(await s.write(c.req.param('id'), 'person', req, { model: true }), 201);
  });

  r.get('/handoff-packs/:id', async (c) => c.json(await s.get(c.req.param('id'))));

  r.delete('/handoff-packs/:id', async (c) => {
    await s.remove(c.req.param('id'));
    return c.body(null, 204);
  });

  r.post('/handoff-packs/:id/load', async (c) =>
    c.json(await s.load(c.req.param('id'), await body(c, LoadPackRequest))),
  );

  return r;
}
