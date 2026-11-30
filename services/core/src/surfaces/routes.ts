/**
 * ------------------------------------------------------------------
 *  Title    |  Surface routes
 *  Ref      |  roadmap DI1, GU1 · docs/api.md (Surfaces)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Cockpit draw the surface an answer's block
 *           |  refers to, take the person's answer to a question that
 *           |  waits, and hand a client that speaks A2UI the same
 *           |  surface as A2UI 1.0 messages.
 *  How      |  GET /surfaces/:id answers the stored surface (with
 *           |  whether an approval is open ahead of it). POST
 *           |  /surfaces/:id/answer { answer } or { dismissed: true }
 *           |  settles a waiting question and wakes the run: the
 *           |  paired browser's alone (a script with the key cannot
 *           |  answer for the person). GET /surfaces/:id/a2ui answers
 *           |  the A2UI 1.0 messages for a stored surface. All are in
 *           |  the workspace the surface was made in; an id from
 *           |  another workspace is not found.
 * ------------------------------------------------------------------
 */

import {
  A2uiActionRequest,
  A2uiOpenRequest,
  SURFACE_ID,
  type Surface,
  SurfaceAnswerRequest,
  SurfacePressRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { OutsideSurfaces } from './a2ui/inbound';
import { surfaceToA2ui } from './a2ui/v1_0';
import type { SurfaceService } from './ask';
import { surfaceBadCatalog, surfaceNotFound } from './errors';

export function surfaceRoutes(deps: { service: SurfaceService; outside?: OutsideSurfaces }) {
  const r = new Hono<AppEnv>();
  const find = async (id: string): Promise<Surface> => {
    const s = SURFACE_ID.test(id) ? await deps.service.read(id) : null;
    if (!s) throw surfaceNotFound();
    return s;
  };

  r.get('/surfaces/:id', async (c) => c.json(await find(c.req.param('id'))));

  r.post('/surfaces/:id/answer', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, SurfaceAnswerRequest);
    await find(id);
    return c.json(await deps.service.answer(id, req));
  });

  // A press on an action card is decided at the permission gate with the run's taint; it runs nothing itself.
  r.post('/surfaces/:id/press', async (c) => {
    const id = c.req.param('id');
    const req = await body(c, SurfacePressRequest);
    await find(id);
    return c.json(await deps.service.press(id, req.action_id));
  });

  // XP7a: `?catalog=basic` lowers the surface to A2UI's basic catalogue, so any A2UI client can draw it.
  r.get('/surfaces/:id/a2ui', async (c) => {
    const catalog = c.req.query('catalog') ?? 'ours';
    if (catalog !== 'ours' && catalog !== 'basic') throw surfaceBadCatalog();
    return c.json({ messages: surfaceToA2ui(await find(c.req.param('id')), catalog) });
  });

  // XP7a: A2UI from outside. Both routes are the paired browser's alone (a script cannot open or press for the person).
  const outside = deps.outside;
  if (outside) {
    r.post('/surfaces/a2ui/open', async (c) => {
      const req = await body(c, A2uiOpenRequest);
      return c.json(await outside.openFile(req.thread_id, req.name, req.text));
    });
    r.post('/surfaces/:id/a2ui/action', async (c) => {
      const req = await body(c, A2uiActionRequest);
      return c.json(await outside.act(c.req.param('id'), req));
    });
  }

  return r;
}
