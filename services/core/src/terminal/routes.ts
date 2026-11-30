/**
 * ------------------------------------------------------------------
 *  Title    |  Terminal routes
 *  Ref      |  docs/api.md (Terminal) · docs/terminal.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /terminals, POST /terminals, GET /terminals/:id,
 *           |  DELETE /terminals/:id, GET /terminals/:id/stream (SSE,
 *           |  resumable), POST /terminals/:id/input, POST
 *           |  /terminals/:id/resize, POST /terminals/:id/asks/:ask.
 *  How      |  Every one is the paired browser's alone: http/localAuth.ts
 *           |  lists /terminals under SESSION_ALWAYS, so the guard asks
 *           |  for the cookie on every method (a script with the install
 *           |  key cannot read or type), refuses a cross-site request and
 *           |  an Origin that is not the Cockpit, and a change needs an
 *           |  Origin. What the browser prints is never read here.
 *  Note     |  TODO(phase-6): Pro seam. A session with no browser cookie,
 *           |  as a remote one would be, is already refused by the guard.
 * ------------------------------------------------------------------
 */

import {
  OpenTerminalBody,
  TerminalAskAnswer,
  type TerminalEvent,
  TerminalInputBody,
  TerminalList,
  TerminalResizeBody,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { lastEventId, sseStream } from '../http/sse';
import type { TerminalManager } from './manager';

export function terminalRoutes(deps: { terminals: TerminalManager }) {
  const r = new Hono<AppEnv>();
  const { terminals } = deps;

  r.get('/terminals', (c) =>
    c.json(TerminalList.parse({ items: terminals.list(), helper: terminals.helperState() })),
  );

  r.post('/terminals', async (c) => {
    const body = OpenTerminalBody.parse(await c.req.json().catch(() => ({})));
    const info = await terminals.openShell({
      notebookId: body.notebook_id ?? null,
      ...(body.cols && { cols: body.cols }),
      ...(body.rows && { rows: body.rows }),
    });
    return c.json(info, 201);
  });

  r.get('/terminals/:id', (c) => c.json(terminals.view(c.req.param('id'))));

  r.delete('/terminals/:id', (c) => {
    terminals.close(c.req.param('id'));
    return c.body(null, 204);
  });

  r.get('/terminals/:id/stream', (c) => {
    const id = c.req.param('id');
    terminals.view(id); // 404 before a stream is opened
    return sseStream<TerminalEvent>(c, (emit) => terminals.attach(id, lastEventId(c), emit));
  });

  r.post('/terminals/:id/input', async (c) => {
    const body = TerminalInputBody.parse(await c.req.json());
    terminals.input(c.req.param('id'), body.data);
    return c.body(null, 204);
  });

  r.post('/terminals/:id/resize', async (c) => {
    const body = TerminalResizeBody.parse(await c.req.json());
    terminals.resize(c.req.param('id'), body.cols, body.rows);
    return c.body(null, 204);
  });

  r.post('/terminals/:id/asks/:ask', async (c) => {
    const body = TerminalAskAnswer.parse(await c.req.json());
    terminals.answer(c.req.param('id'), c.req.param('ask'), body.answer);
    return c.body(null, 204);
  });

  return r;
}
