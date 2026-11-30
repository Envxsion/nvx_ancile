/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram routes
 *  Ref      |  roadmap DI1 · docs/api.md (Diagrams)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Cockpit draw the diagram an answer's block
 *           |  refers to, and keep the nudges a person makes.
 *  How      |  GET /diagrams/:id answers the stored diagram (spec and
 *           |  nudges). PUT /diagrams/:id/nudges { nudges } replaces
 *           |  the offsets; the spec is never changed here. Both are
 *           |  the paired browser's, in the workspace the diagram was
 *           |  made in; an id from another workspace is not found.
 * ------------------------------------------------------------------
 */

import { AncileError, DiagramNudgesRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { DiagramStore } from './store';

const ID = /^dg_[a-z0-9]{16}$/;

const notFound = () =>
  new AncileError({
    code: 'diagram.not_found',
    title: "That diagram isn't there.",
    hint: 'It may have been deleted with its thread. Ask for the diagram again.',
    status: 404,
    errorClass: 'permanent',
  });

export function diagramRoutes(deps: { store: DiagramStore; workspaceId: string }) {
  const r = new Hono<AppEnv>();

  r.get('/diagrams/:id', async (c) => {
    const id = c.req.param('id');
    const d = ID.test(id) ? await deps.store.get(id, deps.workspaceId) : null;
    if (!d) throw notFound();
    return c.json(d);
  });

  r.put('/diagrams/:id/nudges', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, DiagramNudgesRequest);
    const now = ID.test(id) ? await deps.store.get(id, deps.workspaceId) : null;
    if (!now) throw notFound();
    // Only nodes the diagram has can be nudged: a stale id from an older look is dropped, not kept.
    const here = new Set(now.spec.nodes.map((n) => n.id));
    const kept = Object.fromEntries(Object.entries(req.nudges).filter(([k]) => here.has(k)));
    const d = await deps.store.setNudges(id, deps.workspaceId, kept);
    if (!d) throw notFound();
    return c.json(d);
  });

  return r;
}
